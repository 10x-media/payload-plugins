import {
	type BootedPayload,
	bootPayload,
	describeForDb,
	installTestClock,
	type TestClock,
} from '@10x-media/payload-test-harness'
import type { Payload, TaskConfig } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { jobs, wrapJobHandlers } from '../../src/index'

// biome-ignore lint/plugin/noProcessEnv: test env boundary (Payload dev-push cache across containers)
process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = 'true'

const executions = new Map<string, number>()

/** A task that finishes at once, on its own queue, so each case schedules and runs alone. */
const scheduledTask = (slug: string, cron: string): TaskConfig => ({
	slug,
	handler: () => {
		executions.set(slug, (executions.get(slug) ?? 0) + 1)
		return { output: {} }
	},
	schedule: [{ cron, queue: slug }],
})

const CASES = [
	{ slug: 'everyMinute', cron: '* * * * *' },
	{ slug: 'hourly', cron: '17 * * * *' },
	{ slug: 'daily', cron: '30 3 * * *' },
] as const

const tasks = CASES.map(({ slug, cron }) => scheduledTask(slug, cron))

/** Pretend the scheduler last ran at `at`, as Payload records it in its stats global. */
const seedLastScheduledRun = async (payload: Payload, slug: string, at: Date) => {
	await payload.updateGlobal({
		slug: 'payload-jobs-stats',
		data: {
			stats: {
				scheduledRuns: {
					queues: { [slug]: { tasks: { [slug]: { lastScheduledRun: at.toISOString() } } } },
				},
			},
		},
		overrideAccess: true,
	} as Parameters<Payload['updateGlobal']>[0])
}

type QueuedJob = { waitUntil?: null | string }

/** The task's jobs still waiting to run, oldest slot first. */
const pendingJobs = async (payload: Payload, slug: string): Promise<QueuedJob[]> =>
	(
		await payload.db.find({
			collection: 'payload-jobs',
			pagination: false,
			sort: 'waitUntil',
			where: {
				and: [{ taskSlug: { equals: slug } }, { completedAt: { exists: false } }],
			},
		})
	).docs as QueuedJob[]

/**
 * Replays the scheduler's ~10 s cycle around one cron slot for a job that runs in a
 * second: queued ahead of the slot, skipped while it waits, run at the slot, then two
 * more cycles. Returns how often the job ran, and what is left queued afterwards.
 */
const runAroundSlot = async (payload: Payload, clock: TestClock, slug: string) => {
	const before = new Date('2026-08-01T00:00:10.000Z')
	const schedule = () => payload.jobs.handleSchedules({ queue: slug })
	const run = () => payload.jobs.run({ overrideAccess: true, queue: slug, silent: true })

	await seedLastScheduledRun(payload, slug, before)
	clock.set(before)
	await schedule()
	const [queued] = await pendingJobs(payload, slug)
	if (!queued?.waitUntil) {
		throw new Error(`no job was scheduled for ${slug}`)
	}
	const slot = new Date(queued.waitUntil)
	const at = (offsetMs: number) => clock.set(new Date(slot.getTime() + offsetMs))
	at(-5_000)
	await schedule()
	at(1_000)
	await run()
	at(5_000)
	await schedule()
	at(6_000)
	await run()
	at(15_000)
	await schedule()

	return { pending: await pendingJobs(payload, slug), ran: executions.get(slug) ?? 0, slot }
}

describeForDb('scheduled jobs run once per cron slot', {}, (db) => {
	describe.each([
		{ deleteJobOnComplete: true },
		{ deleteJobOnComplete: false },
	])('deleteJobOnComplete: $deleteJobOnComplete', ({ deleteJobOnComplete }) => {
		let booted: BootedPayload
		let clock: TestClock

		beforeAll(async () => {
			booted = await bootPayload({
				plugin: jobs({}),
				db,
				configOverrides: { jobs: { deleteJobOnComplete, tasks } },
			})
			clock = installTestClock()
		})

		afterAll(async () => {
			clock.reset()
			await booted.stop()
		})

		afterEach(async () => {
			executions.clear()
		})

		it.each(CASES)('$slug runs once and the next slot still queues', async ({ slug }) => {
			const { pending, ran, slot } = await runAroundSlot(booted.payload, clock, slug)
			expect(ran).toBe(1)
			expect(pending).toHaveLength(1)
			expect(Date.parse(pending[0]?.waitUntil ?? '')).toBeGreaterThan(slot.getTime())
		})
	})

	describe('a worker, which boots without onInit', () => {
		let booted: BootedPayload
		let clock: TestClock

		beforeAll(async () => {
			booted = await bootPayload({
				plugin: jobs({}),
				db,
				configOverrides: { jobs: { tasks } },
				disableOnInit: true,
			})
			clock = installTestClock()
		})

		afterAll(async () => {
			clock.reset()
			await booted.stop()
		})

		afterEach(async () => {
			executions.clear()
		})

		it('is guarded once it wraps the jobs config, as the worker does before scheduling', async () => {
			wrapJobHandlers(booted.payload)
			const { ran } = await runAroundSlot(booted.payload, clock, 'hourly')
			expect(ran).toBe(1)
		})
	})

	describe('scheduleOncePerSlot: false', () => {
		let booted: BootedPayload
		let clock: TestClock

		beforeAll(async () => {
			booted = await bootPayload({
				plugin: jobs({ scheduleOncePerSlot: false }),
				db,
				configOverrides: { jobs: { tasks } },
			})
			clock = installTestClock()
		})

		afterAll(async () => {
			clock.reset()
			await booted.stop()
		})

		afterEach(async () => {
			executions.clear()
		})

		it("leaves Payload's scheduling as it is, which runs a short job twice", async () => {
			const { ran } = await runAroundSlot(booted.payload, clock, 'hourly')
			expect(ran).toBe(2)
		})
	})
})
