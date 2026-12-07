type Logger = { error?: (m: string) => void }

const guard = async (
	logger: Logger | undefined,
	label: string,
	fn: () => Promise<void>
): Promise<void> => {
	try {
		await fn()
	} catch (err) {
		logger?.error?.(`@10x-media/jobs: worker ${label} cycle error: ${String(err)}`)
	}
}

export type RunCycleDeps = {
	runJobs: () => Promise<void>
	logger?: Logger
	/** Names the cycle in the error line. Default `run`. */
	label?: string
}

/** One run cycle: claim and execute jobs on this node. Errors are logged, not thrown. */
export const runCycle = async (deps: RunCycleDeps): Promise<void> => {
	await guard(deps.logger, deps.label ?? 'run', deps.runJobs)
}

export type MaintenanceCycleDeps = {
	tickLeaders: (now: Date) => Promise<void>
	isSchedulerLeader: () => boolean
	handleSchedules: () => Promise<void>
	now: () => Date
	logger?: Logger
}

/** One maintenance cycle: advance leadership, then schedule only if scheduler-leader. */
export const maintenanceCycle = async (deps: MaintenanceCycleDeps): Promise<void> => {
	await guard(deps.logger, 'leadership', () => deps.tickLeaders(deps.now()))
	if (deps.isSchedulerLeader()) {
		await guard(deps.logger, 'schedule', deps.handleSchedules)
	}
}
