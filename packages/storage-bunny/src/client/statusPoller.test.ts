import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createStatusPoller, type StreamStatus } from './statusPoller'

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('createStatusPoller', () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})
	afterEach(() => {
		vi.useRealTimers()
	})

	const answering = (answers: (StreamStatus | undefined)[]) => {
		const calls: string[] = []
		const fetchStatus = async (url: string) => {
			calls.push(url)
			return answers.shift() ?? 'processing'
		}
		return { calls, poller: createStatusPoller({ fetchStatus, every: 1000 }) }
	}

	it('shares one request per tick between listeners of the same URL', async () => {
		const { calls, poller } = answering([])
		poller.watch('/status?id=1', () => undefined)
		poller.watch('/status?id=1', () => undefined)
		poller.watch('/status?id=2', () => undefined)
		await settle()
		expect(calls).toEqual(['/status?id=1', '/status?id=2'])

		await vi.advanceTimersByTimeAsync(1000)
		expect(calls).toHaveLength(4)
	})

	it('tells every listener the final status, then stops asking', async () => {
		const { calls, poller } = answering(['processing', 'ready'])
		const heard: StreamStatus[] = []
		poller.watch('/status', (status) => heard.push(status))
		poller.watch('/status', (status) => heard.push(status))
		await settle()
		expect(heard).toEqual([])

		await vi.advanceTimersByTimeAsync(1000)
		expect(heard).toEqual(['ready', 'ready'])
		await vi.advanceTimersByTimeAsync(5000)
		expect(calls).toHaveLength(2)
	})

	it('stops asking once the last listener leaves', async () => {
		const { calls, poller } = answering([])
		const first = poller.watch('/status', () => undefined)
		const second = poller.watch('/status', () => undefined)
		await settle()
		first()
		await vi.advanceTimersByTimeAsync(1000)
		expect(calls).toHaveLength(2)

		second()
		await vi.advanceTimersByTimeAsync(5000)
		expect(calls).toHaveLength(2)
	})

	it('keeps asking after a failed request', async () => {
		const calls: string[] = []
		const poller = createStatusPoller({
			every: 1000,
			fetchStatus: async (url) => {
				calls.push(url)
				if (calls.length === 1) {
					throw new Error('offline')
				}
				return 'failed'
			},
		})
		const heard: StreamStatus[] = []
		poller.watch('/status', (status) => heard.push(status))
		await settle()
		await vi.advanceTimersByTimeAsync(1000)
		expect(heard).toEqual(['failed'])
	})
})
