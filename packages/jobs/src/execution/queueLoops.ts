import type { PauseState } from '../queueControl/pauseState'
import type { RunTarget } from '../queueControl/runTargets'

/** The catch-all queue key: one shared loop for every queue not named on its own. */
export const OTHER_QUEUES = '*'

/** Batch size per queue name; `'*'` runs every queue not named as a key. */
export type QueueLimits = Record<string, number>

/** One run loop of a worker: a queue name (or `'*'`) and its batch size. */
export type QueueLoop = { queue: string; limit: number }

const assertLimit = (value: number, what: string): void => {
	if (!Number.isInteger(value) || value < 1) {
		throw new Error(`@10x-media/jobs: ${what} must be a positive integer, got ${String(value)}.`)
	}
}

/**
 * Turn `createWorker`'s `queues` option into its run loops. Omitted or empty runs
 * every queue in one loop, as before; a list gives each queue its own loop with
 * `runLimit`; a record gives each key its own limit, and `'*'` a shared loop for
 * the rest. Named loops come first. Throws on a limit that is not a positive
 * integer: it is startup config, so it fails the deploy instead of running nothing.
 */
export const resolveQueueLoops = (
	queues: QueueLimits | string[] | undefined,
	runLimit: number
): QueueLoop[] => {
	assertLimit(runLimit, 'runLimit')
	const entries: Array<[string, number]> = Array.isArray(queues)
		? [...new Set(queues)].map((queue) => [queue, runLimit])
		: Object.entries(queues ?? {})
	if (entries.length === 0) {
		return [{ limit: runLimit, queue: OTHER_QUEUES }]
	}
	for (const [queue, limit] of entries) {
		assertLimit(limit, `the limit of queue "${queue}"`)
	}
	const named = entries.filter(([queue]) => queue !== OTHER_QUEUES)
	const rest = entries.filter(([queue]) => queue === OTHER_QUEUES)
	return [...named, ...rest].map(([queue, limit]) => ({ limit, queue }))
}

/**
 * The `payload.jobs.run` target of one loop for this tick, or `null` when its
 * queues are paused. A named loop runs its queue; the `'*'` loop runs every queue
 * except the named ones and the paused ones. `queue` always has a value in
 * `payload-jobs` (it defaults to `default`), so `not_in` never skips a job on SQL.
 */
export const loopTarget = (
	loop: QueueLoop,
	loops: readonly QueueLoop[],
	state: PauseState
): null | RunTarget => {
	if (state.global) {
		return null
	}
	if (loop.queue !== OTHER_QUEUES) {
		return state.queues.includes(loop.queue) ? null : { queue: loop.queue }
	}
	const excluded = [
		...new Set([
			...loops.filter((other) => other.queue !== OTHER_QUEUES).map((other) => other.queue),
			...state.queues,
		]),
	]
	return excluded.length > 0
		? { allQueues: true, where: { queue: { not_in: excluded } } }
		: { allQueues: true }
}
