import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import type { TaskConfig } from 'payload'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'

import {
	type CreateWorkerArgs,
	createWorker,
	type WorkerTestHandle,
} from '../../src/execution/worker'
import { jobs } from '../../src/index'
import { createPauseStore } from '../../src/queueControl/pauseStore'
import { resolveReliabilityOptions } from '../../src/reliability/options'

// biome-ignore lint/plugin/noProcessEnv: test env boundary (Payload dev-push cache across containers)
process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = 'true'

const reliability = () => {
	const r = resolveReliabilityOptions({ leaderId: 'loops-node', leaderLeaseTtlMs: 30_000 })
	if (!r) {
		throw new Error('reliability options resolved to null')
	}
	return r
}

/** Queues whose `note` job finished, in order. */
let finished: string[] = []
const noteTask: TaskConfig<'note'> = {
	slug: 'note',
	handler: ({ job }) => {
		finished.push(job.queue ?? 'default')
		return { output: {} }
	},
}

/** A `hold` job runs until the test releases it. */
let release: () => void = () => {}
let held: Promise<void> = Promise.resolve()
let holding = 0
const holdTask: TaskConfig<'hold'> = {
	slug: 'hold',
	handler: async () => {
		holding += 1
		await held
		return { output: {} }
	},
}

const until = async (check: () => boolean, ms = 5000): Promise<void> => {
	const deadline = Date.now() + ms
	while (!check() && Date.now() < deadline) {
		await new Promise((r) => setTimeout(r, 20))
	}
}

describeForDb('worker queue loops', {}, (db) => {
	let booted: BootedPayload
	let worker: WorkerTestHandle | undefined

	const start = (over: Partial<CreateWorkerArgs> = {}): WorkerTestHandle => {
		worker = createWorker({
			installSignals: false,
			payload: booted.payload,
			reliability: reliability(),
			runIntervalMs: 50,
			scheduling: false,
			...over,
		}) as WorkerTestHandle
		worker.start()
		return worker
	}
	const queue = (task: 'hold' | 'note', queueName?: string) =>
		booted.payload.jobs.queue({
			input: {},
			overrideAccess: true,
			task,
			...(queueName ? { queue: queueName } : {}),
		})

	beforeAll(async () => {
		booted = await bootPayload({
			// Same node id as the worker: the drain counts the jobs the recovery layer tracks for it.
			plugin: jobs({ reliability: { leaderId: 'loops-node' } }),
			db,
			configOverrides: { jobs: { tasks: [noteTask, holdTask] } },
		})
	})

	afterAll(async () => {
		await booted.stop()
	})

	beforeEach(() => {
		finished = []
		holding = 0
		held = new Promise((resolve) => {
			release = resolve
		})
	})

	afterEach(async () => {
		release()
		await worker?.stop()
		worker = undefined
		await createPauseStore(booted.payload).resume({ all: true })
		await booted.payload.delete({ collection: 'payload-jobs', overrideAccess: true, where: {} })
	})

	it('runs other queues while a long job holds its own queue', async () => {
		await queue('hold', 'slow')
		start({ queues: { '*': 10, fast: 1, slow: 1 } })
		await until(() => holding === 1)

		await queue('note', 'fast')
		await queue('note')
		await until(() => finished.length === 2)

		expect(finished.sort()).toEqual(['default', 'fast'])
		expect(holding).toBe(1)
	})

	it('gives each queue of a list its own loop', async () => {
		await queue('hold', 'slow')
		start({ queues: ['slow', 'fast'] })
		await until(() => holding === 1)

		await queue('note', 'fast')
		await until(() => finished.length === 1)

		expect(finished).toEqual(['fast'])
	})

	it('leaves queues that are not named alone when there is no catch-all', async () => {
		start({ queues: { only: 1 } })
		await queue('note')
		await queue('note', 'only')
		await until(() => finished.length >= 1)
		// Give the loop a few more ticks to (wrongly) pick up the default job.
		await new Promise((r) => setTimeout(r, 300))

		expect(finished).toEqual(['only'])
	})

	it('skips a paused named queue and keeps the others running', async () => {
		await createPauseStore(booted.payload).pause('fast')
		start({ queues: { '*': 10, fast: 1 } })
		await queue('note', 'fast')
		await queue('note', 'emails')
		await until(() => finished.length >= 1)
		await new Promise((r) => setTimeout(r, 300))

		expect(finished).toEqual(['emails'])
	})

	it('excludes a paused queue from the catch-all', async () => {
		await createPauseStore(booted.payload).pause('emails')
		start({ queues: { '*': 10, fast: 1 } })
		await queue('note', 'emails')
		await queue('note')
		await until(() => finished.length >= 1)
		await new Promise((r) => setTimeout(r, 300))

		expect(finished).toEqual(['default'])
	})

	it('drains with jobs in several loops, handing back the one still running', async () => {
		await queue('hold', 'slow')
		const destroy = vi.fn(() => Promise.resolve())
		const w = start({ destroy, drainTimeoutMs: 300, pollIntervalMs: 50, queues: ['slow', 'fast'] })
		await until(() => holding === 1)
		await queue('note', 'fast')
		await until(() => finished.length === 1)

		const result = await w.drain()
		worker = undefined

		expect(finished).toEqual(['fast'])
		expect(result).toMatchObject({ requeued: 1, timedOut: true })
		expect(destroy).toHaveBeenCalledOnce()
	})
})
