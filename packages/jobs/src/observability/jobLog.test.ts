import { installTestClock, type TestClock } from '@10x-media/payload-test-harness'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { type JobLogHandler, withJobLog } from './jobLog'

const START = new Date('2026-08-01T09:17:05.000Z')

const fakeLogger = () => ({ info: vi.fn() })

const job = (over: Record<string, unknown> = {}) => ({
	createdAt: '2026-08-01T09:16:00.000Z',
	id: 'job-1',
	queue: 'default',
	taskSlug: 'sendEmail',
	totalTried: 0,
	waitUntil: '2026-08-01T09:17:00.000Z',
	...over,
})

const argsFor = (logger: ReturnType<typeof fakeLogger>, over?: Record<string, unknown>) => ({
	job: job(over),
	req: { payload: { logger } },
})

const loggedLine = (logger: ReturnType<typeof fakeLogger>) => {
	expect(logger.info).toHaveBeenCalledOnce()
	const [fields, message] = logger.info.mock.calls[0] ?? []
	expect(message).toBe('@10x-media/jobs: job finished')
	return fields as Record<string, unknown>
}

describe('withJobLog', () => {
	let clock: TestClock

	beforeEach(() => {
		clock = installTestClock(START)
	})

	afterEach(() => {
		clock.reset()
	})

	it('logs one line for a run that returned, timed from the handler start', async () => {
		const logger = fakeLogger()
		const handler = withJobLog((() => {
			clock.advance(1_500)
			return { output: {} }
		}) as JobLogHandler)
		await handler(argsFor(logger))
		expect(loggedLine(logger)).toMatchObject({
			attempt: 0,
			durationMs: 1_500,
			jobId: 'job-1',
			outcome: 'ok',
			queue: 'default',
			task: 'sendEmail',
			waitedMs: 5_000,
			workflow: null,
		})
	})

	it('measures the wait from creation when the job had no waitUntil', async () => {
		const logger = fakeLogger()
		await withJobLog((() => ({ output: {} })) as JobLogHandler)(
			argsFor(logger, { waitUntil: null })
		)
		expect(loggedLine(logger).waitedMs).toBe(65_000)
	})

	it('logs an error outcome and rethrows', async () => {
		const logger = fakeLogger()
		const boom = new Error('boom')
		const handler = withJobLog((() => {
			throw boom
		}) as JobLogHandler)
		await expect(handler(argsFor(logger, { totalTried: 2 }))).rejects.toBe(boom)
		expect(loggedLine(logger)).toMatchObject({ attempt: 2, outcome: 'error' })
	})

	it("names a workflow job's workflow and no task", async () => {
		const logger = fakeLogger()
		await withJobLog((() => ({ output: {} })) as JobLogHandler)(
			argsFor(logger, { taskSlug: null, workflowSlug: 'publish' })
		)
		expect(loggedLine(logger)).toMatchObject({ task: null, workflow: 'publish' })
	})

	it('reports the resident memory in megabytes', async () => {
		const logger = fakeLogger()
		await withJobLog((() => ({ output: {} })) as JobLogHandler)(argsFor(logger))
		expect(loggedLine(logger).rssMb).toEqual(expect.any(Number))
	})

	it('leaves a task to the workflow that runs it', async () => {
		const logger = fakeLogger()
		await withJobLog((() => ({ output: {} })) as JobLogHandler, () => true)(argsFor(logger))
		expect(logger.info).not.toHaveBeenCalled()
	})
})
