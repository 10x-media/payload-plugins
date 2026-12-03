import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { BunnyApiError } from './errors'
import { purgeCdnUrl } from './purge'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe('purgeCdnUrl', () => {
	it('posts the encoded URL to the purge API with the account key', async () => {
		let request: Request | undefined
		server.use(
			http.post('https://api.bunny.net/purge', ({ request: incoming }) => {
				request = incoming
				return new HttpResponse(null, { status: 200 })
			})
		)
		await purgeCdnUrl({
			accountApiKey: 'account-key',
			url: 'https://cdn.example.com/media/a%20b.png*',
		})
		const url = new URL(request?.url ?? '')
		expect(url.search).toBe(
			`?url=${encodeURIComponent('https://cdn.example.com/media/a%20b.png*')}&async=true`
		)
		expect(url.searchParams.get('url')).toBe('https://cdn.example.com/media/a%20b.png*')
		expect(request?.headers.get('AccessKey')).toBe('account-key')
	})

	it('throws without the key in the message when Bunny refuses', async () => {
		server.use(
			http.post('https://api.bunny.net/purge', () => new HttpResponse(null, { status: 401 }))
		)
		const error = await purgeCdnUrl({ accountApiKey: 'account-key', url: 'https://cdn/x' }).catch(
			(err: unknown) => err
		)
		expect(error).toBeInstanceOf(BunnyApiError)
		expect((error as BunnyApiError).message).not.toContain('account-key')
	})
})
