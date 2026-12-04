import { describe, expect, it, vi } from 'vitest'

import { guardSchedule, guardSchedules, lastSlotKey, type ScheduleConfig } from './oncePerSlot'

type Hooks = NonNullable<ScheduleConfig['hooks']>
type BeforeArgs = Parameters<NonNullable<Hooks['beforeSchedule']>>[0]
type AfterArgs = Parameters<NonNullable<Hooks['afterSchedule']>>[0]

const SLOT = new Date('2026-08-01T09:17:00.000Z')
const owner = { kind: 'task', slug: 'hourly' } as const

const fakePayload = (store = new Map<string, unknown>()) => ({
	kv: {
		get: vi.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
		set: vi.fn((key: string, value: unknown) => {
			store.set(key, value)
			return Promise.resolve()
		}),
	},
	logger: { warn: vi.fn() },
})

type FakePayload = ReturnType<typeof fakePayload>

const beforeArgs = (payload: FakePayload, waitUntil: Date | undefined = SLOT) =>
	({
		defaultBeforeSchedule: vi.fn(() => ({ shouldSchedule: true, waitUntil })),
		jobStats: {},
		queueable: { scheduleConfig: { cron: '17 * * * *', queue: 'default' }, waitUntil },
		req: { payload },
	}) as unknown as BeforeArgs

const afterArgs = (payload: FakePayload, status: 'error' | 'skipped' | 'success') =>
	({
		defaultAfterSchedule: vi.fn(),
		jobStats: null,
		queueable: { scheduleConfig: { cron: '17 * * * *', queue: 'default' }, waitUntil: SLOT },
		req: { payload },
		status,
	}) as unknown as AfterArgs

const hooksOf = (schedule: ScheduleConfig) => {
	const { afterSchedule, beforeSchedule } = schedule.hooks ?? {}
	if (!afterSchedule || !beforeSchedule) {
		throw new Error('schedule is not guarded')
	}
	return { afterSchedule, beforeSchedule }
}

const KEY = lastSlotKey('default', owner)

describe('guardSchedule', () => {
	it("defers to Payload's default for a slot nothing was queued for", async () => {
		const { beforeSchedule } = hooksOf(
			guardSchedule({ cron: '17 * * * *', queue: 'default' }, owner)
		)
		const payload = fakePayload()
		const args = beforeArgs(payload)
		expect(await beforeSchedule(args)).toEqual({ shouldSchedule: true, waitUntil: SLOT })
		expect(args.defaultBeforeSchedule).toHaveBeenCalledOnce()
	})

	it('skips the slot it already queued a job for, without asking the hooks', async () => {
		const own = vi.fn(() => ({ shouldSchedule: true }))
		const { beforeSchedule } = hooksOf(
			guardSchedule({ cron: '17 * * * *', hooks: { beforeSchedule: own }, queue: 'default' }, owner)
		)
		const payload = fakePayload(new Map([[KEY, { slot: SLOT.toISOString() }]]))
		expect(await beforeSchedule(beforeArgs(payload))).toEqual({ shouldSchedule: false })
		expect(own).not.toHaveBeenCalled()
	})

	it('asks the own hook for a later slot', async () => {
		const own = vi.fn(() => ({ input: { a: 1 }, shouldSchedule: true }))
		const { beforeSchedule } = hooksOf(
			guardSchedule({ cron: '17 * * * *', hooks: { beforeSchedule: own }, queue: 'default' }, owner)
		)
		const payload = fakePayload(
			new Map([[KEY, { slot: new Date(SLOT.getTime() - 3_600_000).toISOString() }]])
		)
		expect(await beforeSchedule(beforeArgs(payload))).toEqual({
			input: { a: 1 },
			shouldSchedule: true,
		})
		expect(own).toHaveBeenCalledOnce()
	})

	it('records the slot only when a job was queued, then runs the own hook', async () => {
		const own = vi.fn()
		const { afterSchedule } = hooksOf(
			guardSchedule({ cron: '17 * * * *', hooks: { afterSchedule: own }, queue: 'default' }, owner)
		)
		const payload = fakePayload()
		await afterSchedule(afterArgs(payload, 'skipped'))
		await afterSchedule(afterArgs(payload, 'error'))
		expect(payload.kv.set).not.toHaveBeenCalled()
		await afterSchedule(afterArgs(payload, 'success'))
		expect(payload.kv.set).toHaveBeenCalledWith(KEY, { slot: SLOT.toISOString() })
		expect(own).toHaveBeenCalledTimes(3)
	})

	it('keeps scheduling when the KV store fails', async () => {
		const { afterSchedule, beforeSchedule } = hooksOf(
			guardSchedule({ cron: '17 * * * *', queue: 'default' }, owner)
		)
		const payload = fakePayload()
		payload.kv.get.mockRejectedValueOnce(new Error('down'))
		payload.kv.set.mockRejectedValueOnce(new Error('down'))
		const before = beforeArgs(payload)
		expect(await beforeSchedule(before)).toEqual({ shouldSchedule: true, waitUntil: SLOT })
		const after = afterArgs(payload, 'success')
		await afterSchedule(after)
		expect(after.defaultAfterSchedule).toHaveBeenCalledOnce()
		expect(payload.logger.warn).toHaveBeenCalledTimes(2)
	})

	it('guards a schedule once', () => {
		const guarded = guardSchedule({ cron: '17 * * * *', queue: 'default' }, owner)
		expect(guardSchedule(guarded, owner)).toBe(guarded)
	})
})

describe('guardSchedules', () => {
	it('leaves an entry without a schedule untouched', () => {
		const entry = { slug: 'once' }
		expect(guardSchedules(entry, 'task')).toBe(entry)
	})

	it('keys each schedule by its own queue', async () => {
		const entry = guardSchedules(
			{
				schedule: [
					{ cron: '17 * * * *', queue: 'a' },
					{ cron: '17 * * * *', queue: 'b' },
				],
				slug: 'hourly',
			},
			'workflow'
		)
		const payload = fakePayload()
		for (const schedule of entry.schedule) {
			await hooksOf(schedule).afterSchedule(afterArgs(payload, 'success'))
		}
		expect(payload.kv.set.mock.calls.map(([key]) => key)).toEqual([
			lastSlotKey('a', { kind: 'workflow', slug: 'hourly' }),
			lastSlotKey('b', { kind: 'workflow', slug: 'hourly' }),
		])
	})
})
