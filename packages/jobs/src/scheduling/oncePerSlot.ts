import type { TaskConfig } from 'payload'

/** One entry of a task's or workflow's `schedule` (Payload does not export the type). */
export type ScheduleConfig = NonNullable<TaskConfig['schedule']>[number]
type ScheduleHooks = NonNullable<ScheduleConfig['hooks']>
type BeforeScheduleFn = NonNullable<ScheduleHooks['beforeSchedule']>
type AfterScheduleFn = NonNullable<ScheduleHooks['afterSchedule']>

/** The task or workflow a schedule belongs to. */
export type ScheduleOwner = { kind: 'task' | 'workflow'; slug: string }

type LastSlot = { slot: string }

const GUARDED = Symbol.for('@10x-media/jobs:oncePerSlot')

/** The `payload.kv` key holding the last cron slot a job was queued for. */
export const lastSlotKey = (queue: string, owner: ScheduleOwner): string =>
	`@10x-media/jobs:last-slot:${queue}:${owner.kind}:${owner.slug}`

const messageOf = (error: unknown): string =>
	error instanceof Error ? error.message : String(error)

/**
 * Guard one schedule so it queues at most one job per cron slot.
 *
 * Payload records a skipped schedule (a job is already waiting or running) as
 * scheduled "now", and computes the next slot from that time. When the last skip
 * lands just before the slot and the job then runs and finishes between two
 * scheduler cycles, the next cycle computes the same slot again and queues a
 * second job for it, which runs at once. The guard remembers the last slot a job
 * was queued for in `payload.kv` and skips any slot at or before it. The skip is
 * recorded as usual, so the following cycle moves on to the next slot.
 *
 * The schedule's own hooks (or Payload's defaults) still run for every other
 * slot. A failing KV read or write is logged and never blocks scheduling.
 * Idempotent: an already guarded schedule is returned as is.
 */
export const guardSchedule = (schedule: ScheduleConfig, owner: ScheduleOwner): ScheduleConfig => {
	const ownBefore = schedule.hooks?.beforeSchedule
	if (ownBefore && GUARDED in ownBefore) {
		return schedule
	}
	const ownAfter = schedule.hooks?.afterSchedule
	const key = lastSlotKey(schedule.queue, owner)

	const beforeSchedule: BeforeScheduleFn = async (args) => {
		const slot = args.queueable.waitUntil
		if (slot) {
			const last = await args.req.payload.kv.get<LastSlot>(key).catch((error: unknown) => {
				args.req.payload.logger.warn(
					`@10x-media/jobs: could not read the last scheduled slot of ${owner.slug}: ${messageOf(error)}`
				)
				return null
			})
			if (last && slot.getTime() <= Date.parse(last.slot)) {
				return { shouldSchedule: false }
			}
		}
		return (ownBefore ?? args.defaultBeforeSchedule)(args)
	}

	const afterSchedule: AfterScheduleFn = async (args) => {
		const slot = args.queueable.waitUntil
		if (args.status === 'success' && slot) {
			await args.req.payload.kv
				.set(key, { slot: slot.toISOString() } satisfies LastSlot)
				.catch((error: unknown) => {
					args.req.payload.logger.warn(
						`@10x-media/jobs: could not record the scheduled slot of ${owner.slug}: ${messageOf(error)}`
					)
				})
		}
		return (ownAfter ?? args.defaultAfterSchedule)(args)
	}

	Object.defineProperty(beforeSchedule, GUARDED, { value: true })
	return { ...schedule, hooks: { ...schedule.hooks, afterSchedule, beforeSchedule } }
}

/** Guard every schedule of a task or workflow entry; entries without one are returned as is. */
export const guardSchedules = <T extends { slug: string; schedule?: ScheduleConfig[] }>(
	entry: T,
	kind: ScheduleOwner['kind']
): T =>
	Array.isArray(entry.schedule) && entry.schedule.length > 0
		? {
				...entry,
				schedule: entry.schedule.map((schedule) =>
					guardSchedule(schedule, { kind, slug: entry.slug })
				),
			}
		: entry
