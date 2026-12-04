import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import type { TaskConfig, WorkflowConfig } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { jobs } from '../../src/index'

// biome-ignore lint/plugin/noProcessEnv: test env boundary (Payload dev-push cache across containers)
process.env.PAYLOAD_FORCE_DRIZZLE_PUSH = 'true'

const step: TaskConfig<'step'> = { slug: 'step', handler: () => ({ output: {} }) }

const twoSteps: WorkflowConfig<'twoSteps'> = {
	slug: 'twoSteps',
	handler: async ({ tasks }) => {
		const runStep = tasks.step
		if (!runStep) {
			throw new Error('step task is not registered')
		}
		await runStep('1', { input: {} })
		await runStep('2', { input: {} })
	},
}

const JOB_FINISHED = '@10x-media/jobs: job finished'

/** Boots the plugin with `options`, runs one task job and one two-step workflow job, and returns the job lines. */
const finishedLines = (
	options: Parameters<typeof jobs>[0],
	db: Parameters<typeof bootPayload>[0]['db']
) => {
	let booted: BootedPayload
	const lines: Array<Record<string, unknown>> = []

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: jobs(options),
			db,
			configOverrides: { jobs: { tasks: [step], workflows: [twoSteps] } },
		})
		const info = booted.payload.logger.info.bind(booted.payload.logger)
		vi.spyOn(booted.payload.logger, 'info').mockImplementation(((
			fields: unknown,
			message: unknown
		) => {
			if (message === JOB_FINISHED) {
				lines.push(fields as Record<string, unknown>)
				return
			}
			info(fields as object, message as string)
		}) as typeof booted.payload.logger.info)
		await booted.payload.jobs.queue({ input: {}, overrideAccess: true, task: 'step' })
		await booted.payload.jobs.queue({ input: {}, overrideAccess: true, workflow: 'twoSteps' })
		await booted.payload.jobs.run({ allQueues: true, overrideAccess: true, silent: true })
	})

	afterAll(async () => {
		vi.restoreAllMocks()
		await booted.stop()
	})

	return lines
}

describeForDb('job finished log', {}, (db) => {
	describe('logJobs: true', () => {
		const lines = finishedLines({ logJobs: true }, db)

		it('writes one line per job, the workflow job once', () => {
			expect(lines).toHaveLength(2)
			expect(lines).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						outcome: 'ok',
						queue: 'default',
						task: 'step',
						workflow: null,
					}),
					expect.objectContaining({ outcome: 'ok', task: null, workflow: 'twoSteps' }),
				])
			)
		})
	})

	describe('with reliability on', () => {
		const lines = finishedLines({ logJobs: true, reliability: { leaderId: 'log-node' } }, db)

		it('still writes one line per job', () => {
			expect(lines).toHaveLength(2)
		})
	})

	describe('by default', () => {
		const lines = finishedLines({}, db)

		it('writes nothing', () => {
			expect(lines).toHaveLength(0)
		})
	})
})
