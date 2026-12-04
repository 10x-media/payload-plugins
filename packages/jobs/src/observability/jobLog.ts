import { getCurrentDate } from 'payload'

/** The slice of a claimed job the log line reads. */
export type JobLogJob = {
	id: number | string
	createdAt?: null | string
	queue?: null | string
	taskSlug?: null | string
	totalTried?: null | number
	waitUntil?: null | string
	workflowSlug?: null | string
}

/** The slice of a handler's args the log needs. Real handlers pass a superset. */
export type JobLogArgs = {
	job: JobLogJob
	req: { payload: { logger: { info: (fields: object, message: string) => void } } }
}

export type JobLogHandler = (args: JobLogArgs) => unknown

/** One finished handler run, as `jobs({ logJobs: true })` logs it. */
export type JobLogLine = {
	jobId: number | string
	task: null | string
	workflow: null | string
	queue: null | string
	outcome: 'error' | 'ok'
	/** How long the handler ran. */
	durationMs: number
	/** How long the job had been due (created, or past its `waitUntil`) before the handler started. */
	waitedMs: number
	/** Payload's `totalTried` when the run started: 0 on the first run. */
	attempt: number
	/** Resident memory of the process when the run ended. */
	rssMb: number
}

const BYTES_PER_MB = 1024 * 1024

const dueAt = (job: JobLogJob): number => {
	const created = job.createdAt ? Date.parse(job.createdAt) : Number.NaN
	const waitUntil = job.waitUntil ? Date.parse(job.waitUntil) : Number.NaN
	const due = Math.max(...[created, waitUntil].filter(Number.isFinite))
	return Number.isFinite(due) ? due : Number.NaN
}

/**
 * Wrap a job handler so every run that ends writes one `info` line with the
 * job's slugs, queue, outcome, how long it ran and how long it waited to start,
 * for log-based dashboards. A task run by a workflow that is logged itself
 * (`loggedByWorkflow`) writes nothing, so a workflow job yields one line. Times
 * come from Payload's `getCurrentDate()`.
 */
export const withJobLog = (
	handler: JobLogHandler,
	loggedByWorkflow?: (job: JobLogJob) => boolean
): JobLogHandler => {
	return async (args) => {
		const { job } = args
		if (loggedByWorkflow?.(job)) {
			return handler(args)
		}
		const started = getCurrentDate().getTime()
		const due = dueAt(job)
		let outcome: JobLogLine['outcome'] = 'error'
		try {
			const result = await handler(args)
			outcome = 'ok'
			return result
		} finally {
			const line: JobLogLine = {
				attempt: job.totalTried ?? 0,
				durationMs: getCurrentDate().getTime() - started,
				jobId: job.id,
				outcome,
				queue: job.queue ?? null,
				rssMb: Math.round(process.memoryUsage.rss() / BYTES_PER_MB),
				task: job.taskSlug ?? null,
				waitedMs: Number.isFinite(due) ? Math.max(0, started - due) : 0,
				workflow: job.workflowSlug ?? null,
			}
			args.req.payload.logger.info(line, '@10x-media/jobs: job finished')
		}
	}
}
