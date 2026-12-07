import type { Payload } from 'payload'
import { getCurrentDate } from 'payload'
import { evaluateRunGates, withGates } from '../interruption/gates'
import { applyJobInterruptions } from '../interruption/records'
import { wrapJobHandlers } from '../interruption/wrap'
import { createPauseStore, type PauseStore } from '../queueControl/pauseStore'
import { createLeaderController } from '../reliability/leaderController'
import { createLeaseStore } from '../reliability/leaseStore'
import type { LeaderRole } from '../reliability/locksCollection'
import { resolveNodeId } from '../reliability/nodeId'
import type { ResolvedReliabilityOptions } from '../reliability/options'
import { releaseClaims } from '../reliability/recovery'
import { type DrainResult, drainWorker } from './drain'
import { getOrCreateCounter, releaseCounter } from './inFlight'
import { loopTarget, type QueueLimits, resolveQueueLoops } from './queueLoops'
import { areHandlersInstalled, installSignalHandlers, type SignalCleanup } from './signals'
import { maintenanceCycle, runCycle } from './workerCycles'

export type CreateWorkerArgs = {
	payload: Payload
	reliability: ResolvedReliabilityOptions
	/**
	 * Queues to run, each in its own run loop so a long job in one never holds up
	 * another (Payload's `autoRun` does the same per entry). Omit (or empty) to run
	 * every queue in one loop. A list gives each queue a loop with `runLimit`; a
	 * record sets each queue's batch size, and `'*'` runs every queue not named in
	 * one shared loop. Without `'*'`, queues not named are not run by this worker.
	 */
	queues?: QueueLimits | string[]
	/** Where cluster-wide pause/resume is read from. Default: the KV-backed store. */
	pauseStore?: PauseStore
	/** How often this node claims and runs jobs. Default 2000. */
	runIntervalMs?: number
	/** How often leadership is advanced and scheduling runs (leader only). Default leaderLeaseTtlMs / 3. */
	maintenanceIntervalMs?: number
	/** Max jobs per batch of a queue loop without its own limit. Default 10. */
	runLimit?: number
	/** Wall-clock budget to await in-flight jobs on drain. Default 30000. */
	drainTimeoutMs?: number
	/** How often the drain re-counts in-flight jobs. Default 500. */
	pollIntervalMs?: number
	/**
	 * Register schedules and contend for the scheduler leadership lease. Set false
	 * for workers that must never create cron jobs (e.g. per-PR preview fleets);
	 * the run loop is unaffected.
	 */
	scheduling?: boolean
	/** Register SIGTERM/SIGINT handlers that drain then exit. Default true. */
	installSignals?: boolean
	/** Which signals to drain on. Default ['SIGTERM', 'SIGINT']. */
	signals?: NodeJS.Signals[]
	/** Injectable for tests: destroy (default payload.destroy), exit, wall clock. */
	destroy?: () => Promise<void>
	exit?: (code: number) => void
	now?: () => number
	sleep?: (ms: number) => Promise<void>
}

export type Worker = {
	/** Start the run and maintenance loops. */
	start: () => void
	/**
	 * Gracefully drain and shut down (removes signal handlers, stops loops, hands
	 * timed-out jobs back, releases leadership, destroys). Idempotent: repeated calls return the same in-flight drain.
	 */
	drain: () => Promise<DrainResult>
	/** Whether this node currently holds the given leadership role. */
	isLeader: (role: LeaderRole) => boolean
}

/**
 * A test-only handle for accessing `stop()`, which clears timers and signal handlers
 * without releasing leadership leases, then resolves once any in-flight tick and
 * queue batch has settled (so no worker write can race the test's subsequent DB
 * operations), and `settle()`, which resolves once every currently in-flight tick and
 * queue batch has completed while the loops keep running (deterministic barrier: any
 * tick that began before a state write the test just awaited has finished, and every
 * later tick reads that state).
 * Do not use in production; drain() is the correct shutdown path. Cast a `Worker` to
 * this type in tests.
 */
export type WorkerTestHandle = Worker & {
	stop: () => Promise<void>
	settle: () => Promise<void>
}

const realSleep = (ms: number): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, ms)
	})

type LoopHandle = {
	timer: ReturnType<typeof setInterval>
	/** Resolves once the currently running tick (if any) has settled. */
	settle: () => Promise<void>
}

/** A self-skipping interval: a slow tick never overlaps the next (like Croner's `protect`). */
const guardedInterval = (fn: () => Promise<void>, ms: number): LoopHandle => {
	let current: Promise<void> | undefined
	const timer = setInterval(() => {
		if (current) {
			return
		}
		current = fn().finally(() => {
			current = undefined
		})
	}, ms)
	return { settle: () => current ?? Promise.resolve(), timer }
}

/**
 * A plugin-driven worker: runs jobs on every node, schedules only while holding the
 * scheduler leadership lease, and drains gracefully on SIGTERM/SIGINT. Crashed jobs
 * need no sweep: Payload 4 reclaims a job once its `processingUntil` lease lapses.
 * Each queue runs in its own loop, as each `autoRun` entry does, so a long job in
 * one queue never holds up another; within a queue, Payload still runs a batch to
 * its end before claiming the next. It owns its own timers (never Payload's autoRun
 * cron), because `shouldAutoRun` only gates running: `autoRun` schedules on every
 * tick regardless, so it cannot keep scheduling to one elected leader.
 * Leadership timestamps use Payload's swappable `getCurrentDate()`; the drain budget
 * uses the injected wall clock.
 */
export const createWorker = (args: CreateWorkerArgs): Worker => {
	const { payload, reliability } = args
	if (!payload.collections['payload-jobs']) {
		throw new Error(
			'@10x-media/jobs: createWorker requires at least one configured job task. Payload only registers the payload-jobs collection when jobs.tasks or jobs.workflows is non-empty.'
		)
	}
	const nodeId = resolveNodeId(reliability.leaderId)
	const leaseStore = createLeaseStore(payload)
	const scheduler = createLeaderController({
		ownerId: nodeId,
		role: 'scheduler',
		store: leaseStore,
		ttlMs: reliability.leaderLeaseTtlMs,
	})

	const scheduling = args.scheduling !== false
	const runIntervalMs = args.runIntervalMs ?? 2000
	const maintenanceIntervalMs =
		args.maintenanceIntervalMs ?? Math.max(1000, Math.floor(reliability.leaderLeaseTtlMs / 3))
	const loops = resolveQueueLoops(args.queues, args.runLimit ?? 10)
	const drainTimeoutMs = args.drainTimeoutMs ?? 30_000
	const pollIntervalMs = args.pollIntervalMs ?? 500
	const destroy =
		args.destroy ??
		(async () => {
			releaseCounter(nodeId)
			return payload.destroy()
		})
	const now = args.now ?? (() => Date.now())
	const sleep = args.sleep ?? realSleep
	const logger = payload.logger

	let timers: LoopHandle[] = []
	let signalCleanup: SignalCleanup | undefined
	let draining: Promise<DrainResult> | undefined

	// Default to a KV-backed PauseStore so presets that enable queueControl automatically
	// get the correct pause behavior without requiring an explicit pauseStore argument.
	const pauseStore: PauseStore = args.pauseStore ?? createPauseStore(payload)

	// One batch per queue loop at a time. A tick reads the pause (widened by the run
	// gates) once and starts a batch for every idle loop without awaiting it, so a
	// long batch in one loop never holds up the others.
	const batches = new Map<string, Promise<void>>()
	// Loops finish batches concurrently; applying recorded interruptions twice at once
	// would write the same record twice, so applications queue up. A failed one is
	// reported to its own loop and does not block the next.
	let applying: Promise<unknown> = Promise.resolve()
	const applyInterruptions = (): Promise<unknown> => {
		const next = applying.then(() => applyJobInterruptions(payload))
		applying = next.catch(() => undefined)
		return next
	}
	const runJobs = async (): Promise<void> => {
		wrapJobHandlers(payload)
		const idle = loops.filter((loop) => !batches.has(loop.queue))
		if (idle.length === 0) {
			return
		}
		const state = withGates(await pauseStore.getState(), await evaluateRunGates(payload))
		for (const loop of idle) {
			const target = loopTarget(loop, loops, state)
			if (!target) {
				continue
			}
			const batch = runCycle({
				label: `run (${loop.queue})`,
				logger,
				runJobs: async () => {
					// The worker is the trusted runner; `jobs.access.run` gates HTTP callers.
					await payload.jobs.run({
						...target,
						limit: loop.limit,
						overrideAccess: true,
						silent: true,
					})
					// Before the loop claims again, so a deferred job is not picked up as is.
					await applyInterruptions()
				},
			}).finally(() => {
				batches.delete(loop.queue)
			})
			batches.set(loop.queue, batch)
		}
	}
	const settleBatches = async (): Promise<void> => {
		await Promise.all(batches.values())
	}
	const handleSchedules = async (): Promise<void> => {
		// A worker boots without `onInit`, and its first schedule cycle can come before
		// its first run cycle: guard the schedules here too.
		wrapJobHandlers(payload)
		await payload.jobs.handleSchedules({ allQueues: true })
	}
	const tickLeaders = async (at: Date): Promise<void> => {
		if (scheduling) {
			await scheduler.tick(at)
		}
	}

	/**
	 * Clears the interval timers synchronously, then awaits any tick and queue batch
	 * still running.
	 * Callers that touch the DB after stopping (drain destroys it; tests bulk-delete
	 * jobs) must await this, otherwise an in-flight `payload.jobs.run` write can land
	 * concurrently and abort their Mongo transaction (or hit a destroyed connection).
	 */
	const stopLoops = async (): Promise<void> => {
		const stopped = timers
		timers = []
		for (const loop of stopped) {
			clearInterval(loop.timer)
		}
		await Promise.all(stopped.map((loop) => loop.settle()))
		await settleBatches()
	}
	const removeSignals = (): void => {
		signalCleanup?.()
		signalCleanup = undefined
	}

	// Idempotent: a repeat call (or a second signal) returns the in-flight drain rather
	// than running the shutdown sequence twice.
	const drain = (): Promise<DrainResult> => {
		if (draining) {
			return draining
		}
		removeSignals()
		const counter = getOrCreateCounter(nodeId)
		draining = drainWorker(
			{
				countInFlight: () => Promise.resolve(counter.count()),
				destroy,
				logger,
				now,
				releaseLeadership: async () => {
					await scheduler.release()
				},
				requeueStragglers: () => releaseClaims(payload, counter.ids()),
				sleep,
				stopLoops,
			},
			{ drainTimeoutMs, pollIntervalMs }
		)
		return draining
	}

	const stopWorker = async (): Promise<void> => {
		removeSignals()
		await stopLoops()
	}

	const settleLoops = async (): Promise<void> => {
		await Promise.all(timers.map((loop) => loop.settle()))
		await settleBatches()
	}

	const worker: Worker = {
		drain,
		isLeader: (role) => role === 'scheduler' && scheduling && scheduler.isLeader(),
		start: () => {
			if (draining) {
				return
			}
			void stopLoops()
			timers = [
				guardedInterval(() => runCycle({ logger, runJobs }), runIntervalMs),
				guardedInterval(
					() =>
						maintenanceCycle({
							handleSchedules,
							isSchedulerLeader: scheduling ? scheduler.isLeader : () => false,
							logger,
							now: getCurrentDate,
							tickLeaders,
						}),
					maintenanceIntervalMs
				),
			]
		},
	}

	// Attach stop() and settle() as non-enumerable properties so tests can access them via
	// WorkerTestHandle without them appearing on the public Worker type.
	Object.defineProperty(worker, 'stop', { value: stopWorker, enumerable: false })
	Object.defineProperty(worker, 'settle', { value: settleLoops, enumerable: false })

	if (args.installSignals !== false) {
		if (areHandlersInstalled()) {
			throw new Error(
				'@10x-media/jobs: signal handlers are already installed in this process. ' +
					'Only one worker with installSignals:true may exist per process. ' +
					'Create subsequent workers with installSignals:false.'
			)
		}
		const exit = args.exit ?? ((code: number) => process.exit(code))
		signalCleanup = installSignalHandlers(args.signals ?? ['SIGTERM', 'SIGINT'], () => {
			void drain()
				.then(() => exit(0))
				.catch(() => exit(1))
		})
	}

	return worker
}
