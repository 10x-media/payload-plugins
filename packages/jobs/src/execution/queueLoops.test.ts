import { describe, expect, it } from 'vitest'

import { loopTarget, resolveQueueLoops } from './queueLoops'

const open = { global: false, queues: [] }

describe('resolveQueueLoops', () => {
	it('runs every queue in one loop when no queues are given', () => {
		expect(resolveQueueLoops(undefined, 10)).toEqual([{ limit: 10, queue: '*' }])
		expect(resolveQueueLoops([], 10)).toEqual([{ limit: 10, queue: '*' }])
		expect(resolveQueueLoops({}, 10)).toEqual([{ limit: 10, queue: '*' }])
	})

	it('gives each queue of a list its own loop with the default limit', () => {
		expect(resolveQueueLoops(['a', 'b', 'a'], 5)).toEqual([
			{ limit: 5, queue: 'a' },
			{ limit: 5, queue: 'b' },
		])
	})

	it('takes per-queue limits from a record, including the catch-all', () => {
		expect(resolveQueueLoops({ '*': 10, search: 1 }, 5)).toEqual([
			{ limit: 1, queue: 'search' },
			{ limit: 10, queue: '*' },
		])
	})

	it('rejects a limit that is not a positive integer', () => {
		expect(() => resolveQueueLoops({ a: 0 }, 10)).toThrow(/queue "a"/)
		expect(() => resolveQueueLoops({ a: 1.5 }, 10)).toThrow(/queue "a"/)
		expect(() => resolveQueueLoops(['a'], 0)).toThrow(/runLimit/)
		expect(() => resolveQueueLoops(undefined, Number.NaN)).toThrow(/runLimit/)
	})
})

describe('loopTarget', () => {
	const loops = resolveQueueLoops({ '*': 10, search: 1 }, 10)
	const [search, rest] = loops as [(typeof loops)[0], (typeof loops)[0]]

	it('runs a named queue by its name', () => {
		expect(loopTarget(search, loops, open)).toEqual({ queue: 'search' })
	})

	it('skips a named queue while it is paused', () => {
		expect(loopTarget(search, loops, { global: false, queues: ['search'] })).toBeNull()
	})

	it('runs every other queue in the catch-all, excluding the named ones', () => {
		expect(loopTarget(rest, loops, open)).toEqual({
			allQueues: true,
			where: { queue: { not_in: ['search'] } },
		})
	})

	it('excludes paused queues from the catch-all too', () => {
		expect(loopTarget(rest, loops, { global: false, queues: ['emails', 'search'] })).toEqual({
			allQueues: true,
			where: { queue: { not_in: ['search', 'emails'] } },
		})
	})

	it('runs the catch-all plainly when nothing is named or paused', () => {
		const only = resolveQueueLoops(undefined, 10)
		expect(only.map((loop) => loopTarget(loop, only, open))).toEqual([{ allQueues: true }])
	})

	it('runs nothing while globally paused', () => {
		const paused = { global: true, queues: [] }
		expect(loopTarget(search, loops, paused)).toBeNull()
		expect(loopTarget(rest, loops, paused)).toBeNull()
	})
})
