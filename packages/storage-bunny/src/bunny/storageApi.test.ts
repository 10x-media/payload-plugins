import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import type { NormalizedZone } from '../options/normalize'
import { BunnyApiError } from './errors'
import { createStorageApi, storageBaseUrl } from './storageApi'

const API_KEY = 'zone-password'
const zone = (region: NormalizedZone['region'] = 'de'): NormalizedZone => ({
	zoneName: 'zone',
	apiKey: API_KEY,
	hostname: 'cdn.example.com',
	region,
	s3: false,
	uploadTimeout: 600_000,
})

type Seen = { method: string; pathname: string; headers: Headers; body: string }

const server = setupServer()
const seen: Seen[] = []

/** Records every request to the de storage host and answers with `respond`. */
const record = (respond: (request: Request) => Response | Promise<Response>) =>
	server.use(
		http.all('https://storage.bunnycdn.com/*', async ({ request }) => {
			const body = ['PUT', 'POST'].includes(request.method) ? await request.clone().text() : ''
			seen.push({
				method: request.method,
				pathname: new URL(request.url).pathname,
				headers: request.headers,
				body,
			})
			return respond(request)
		})
	)

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => {
	server.resetHandlers()
	seen.length = 0
})
afterAll(() => server.close())

describe('storageBaseUrl', () => {
	it('uses the bare host for de and a regional host elsewhere', () => {
		expect(storageBaseUrl('de')).toBe('https://storage.bunnycdn.com')
		expect(storageBaseUrl('ny')).toBe('https://ny.storage.bunnycdn.com')
	})
})

describe('createStorageApi', () => {
	it('puts into the regional host with the zone password and content type', async () => {
		let request: Request | undefined
		server.use(
			http.put('https://ny.storage.bunnycdn.com/zone/media/a.png', ({ request: incoming }) => {
				request = incoming
				return new HttpResponse(null, { status: 201 })
			})
		)
		await createStorageApi(zone('ny')).put('media/a.png', Buffer.from('png'), {
			contentType: 'image/png',
		})
		expect(request?.headers.get('AccessKey')).toBe(API_KEY)
		expect(request?.headers.get('Content-Type')).toBe('image/png')
		expect(await request?.text()).toBe('png')
	})

	it('encodes every path segment', async () => {
		record(() => new HttpResponse(null, { status: 201 }))
		await createStorageApi(zone()).put('media/a b/ü#?.jpg', Buffer.from('x'), {
			contentType: 'image/jpeg',
		})
		expect(seen[0]?.pathname).toBe('/zone/media/a%20b/%C3%BC%23%3F.jpg')
	})

	it('streams a ReadableStream body', async () => {
		record(() => new HttpResponse(null, { status: 201 }))
		const body = new Blob(['streamed bytes']).stream()
		await createStorageApi(zone()).put('media/big.bin', body, {
			contentType: 'application/octet-stream',
			contentLength: 14,
		})
		expect(seen[0]?.body).toBe('streamed bytes')
	})

	it('resolves a delete of a missing file', async () => {
		record(() => new HttpResponse(null, { status: 404 }))
		await expect(createStorageApi(zone()).remove('media/gone.png')).resolves.toBeUndefined()
		expect(seen[0]?.method).toBe('DELETE')
	})

	it('names the zone and operation but not the key when Bunny rejects it', async () => {
		record(() => new HttpResponse('Unauthorized', { status: 401 }))
		const error = await createStorageApi(zone())
			.put('media/a.png', Buffer.from('x'), { contentType: 'image/png' })
			.catch((err: unknown) => err)
		expect(error).toBeInstanceOf(BunnyApiError)
		expect((error as BunnyApiError).status).toBe(401)
		expect((error as BunnyApiError).message).toContain('zone "zone"')
		expect((error as BunnyApiError).message).not.toContain(API_KEY)
	})

	it('forwards Range and returns a partial response untouched', async () => {
		record(
			(request) =>
				new HttpResponse('0123456789', {
					status: 206,
					headers: {
						'Content-Range': `bytes 0-9/100 ${request.headers.get('Range')}`,
						'Content-Length': '10',
					},
				})
		)
		const response = await createStorageApi(zone()).get(
			'media/a.png',
			new Headers({ Range: 'bytes=0-9' })
		)
		expect(seen[0]?.headers.get('Range')).toBe('bytes=0-9')
		expect(response.status).toBe(206)
		expect(response.headers.get('Content-Range')).toBe('bytes 0-9/100 bytes=0-9')
	})

	it('reads with a signal, so Next does not tee the body for its fetch dedupe', async () => {
		record(() => new HttpResponse('0', { status: 206 }))
		const fetchSpy = vi.spyOn(globalThis, 'fetch')
		try {
			await createStorageApi(zone()).get('media/a.png')
			expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)

			const controller = new AbortController()
			await createStorageApi(zone()).get('media/a.png', undefined, controller.signal)
			const passed = fetchSpy.mock.calls[1]?.[1]?.signal
			expect(passed?.aborted).toBe(false)
			controller.abort()
			expect(passed?.aborted).toBe(true)
		} finally {
			fetchSpy.mockRestore()
		}
	})

	it.each([304, 404, 416])('returns a %i response instead of throwing', async (status) => {
		record(() => new HttpResponse(null, { status }))
		const response = await createStorageApi(zone()).get('media/a.png')
		expect(response.status).toBe(status)
	})

	it('refuses to copy onto an existing key without writing', async () => {
		record(() => new HttpResponse('x', { status: 206 }))
		await expect(createStorageApi(zone()).copy('media/a.png', 'media/b.png')).rejects.toThrow(
			'[@10x-media/storage-bunny] copy target already exists: media/b.png'
		)
		expect(seen.map((request) => request.method)).toEqual(['GET'])
	})

	it('copies the source bytes and content type to an absent target', async () => {
		record((request) => {
			const { pathname } = new URL(request.url)
			if (request.method === 'GET' && pathname.endsWith('/b.png')) {
				return new HttpResponse(null, { status: 404 })
			}
			if (request.method === 'GET') {
				return new HttpResponse('png', { headers: { 'Content-Type': 'image/png' } })
			}
			return new HttpResponse(null, { status: 201 })
		})
		await createStorageApi(zone()).copy('media/a.png', 'media/b.png')
		const put = seen.find((request) => request.method === 'PUT')
		expect(put?.pathname).toBe('/zone/media/b.png')
		expect(put?.body).toBe('png')
		expect(put?.headers.get('Content-Type')).toBe('image/png')
	})

	it('removes the partial target when the copy write fails', async () => {
		record((request) => {
			const { pathname } = new URL(request.url)
			if (request.method === 'GET' && pathname.endsWith('/b.png')) {
				return new HttpResponse(null, { status: 404 })
			}
			if (request.method === 'GET') {
				return new HttpResponse('png', { headers: { 'Content-Type': 'image/png' } })
			}
			if (request.method === 'PUT') {
				return new HttpResponse(null, { status: 500 })
			}
			return new HttpResponse(null, { status: 200 })
		})
		await expect(createStorageApi(zone()).copy('media/a.png', 'media/b.png')).rejects.toThrow(
			BunnyApiError
		)
		expect(seen.map((request) => `${request.method} ${request.pathname}`)).toEqual([
			'GET /zone/media/b.png',
			'GET /zone/media/a.png',
			'PUT /zone/media/b.png',
			'DELETE /zone/media/b.png',
		])
	})

	it('gives up on an upload the zone does not take within its upload timeout', async () => {
		record(() => new Promise<Response>(() => undefined))
		const error = await createStorageApi({ ...zone(), uploadTimeout: 20 })
			.put('media/a.png', Buffer.from('x'), { contentType: 'image/png' })
			.catch((caught: unknown) => caught)
		expect(error).toBeInstanceOf(BunnyApiError)
		expect((error as BunnyApiError).status).toBe(504)
	})

	it('lists the files of a directory, and none for a missing one', async () => {
		record((request) =>
			new URL(request.url).pathname === '/zone/_refs/video-1/'
				? HttpResponse.json([
						{ ObjectName: 'a.json', IsDirectory: false },
						{ ObjectName: 'nested', IsDirectory: true },
					])
				: HttpResponse.json([])
		)
		const api = createStorageApi(zone())
		await expect(api.list('_refs/video-1')).resolves.toEqual(['a.json'])
		await expect(api.list('_refs/missing')).resolves.toEqual([])
		expect(seen[0]?.headers.get('AccessKey')).toBe(API_KEY)
	})

	it('throws when a directory cannot be listed, so a count is never read as empty', async () => {
		record(() => new HttpResponse(null, { status: 500 }))
		await expect(createStorageApi(zone()).list('_refs/video-1')).rejects.toThrow(
			'[@10x-media/storage-bunny] list _refs/video-1 in zone "zone" failed: 500'
		)
	})
})
