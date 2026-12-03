import { afterEach, describe, expect, it, vi } from 'vitest'

import { BunnyApiError } from './errors'
import { bunnyFetch } from './request'

/** A `fetch` that never answers and rejects when its signal aborts, as the real one does. */
const hangingFetch = () =>
	vi.fn(
		(_url: string | URL | Request, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
			})
	)

afterEach(() => {
	vi.unstubAllGlobals()
})

describe('bunnyFetch', () => {
	it('gives up with a 504 when Bunny does not answer in time', async () => {
		vi.stubGlobal('fetch', hangingFetch())
		const error = await bunnyFetch('https://storage.bunnycdn.com/zone/a.png', {}, 20).catch(
			(caught: unknown) => caught
		)
		expect(error).toBeInstanceOf(BunnyApiError)
		expect((error as BunnyApiError).status).toBe(504)
		expect((error as BunnyApiError).message).toBe(
			'[@10x-media/storage-bunny] storage.bunnycdn.com did not answer within 20 ms'
		)
	})

	it("passes the caller's abort through as it is", async () => {
		vi.stubGlobal('fetch', hangingFetch())
		const controller = new AbortController()
		const pending = bunnyFetch('https://storage.bunnycdn.com/zone/a.png', {
			signal: controller.signal,
		})
		controller.abort(new Error('reader left'))
		await expect(pending).rejects.toThrow('reader left')
	})

	it('stops timing once the response headers arrived', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response('body'))
		)
		const response = await bunnyFetch('https://storage.bunnycdn.com/zone/a.png', {}, 20)
		await new Promise((resolve) => setTimeout(resolve, 40))
		await expect(response.text()).resolves.toBe('body')
	})
})
