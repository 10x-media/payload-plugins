import { createHash } from 'node:crypto'
import { HttpResponse, http } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import type { NormalizedLibrary } from '../options/normalize'
import { BunnyApiError } from './errors'
import { createStreamApi, videoStateOf, webhookVideoStateOf } from './streamApi'

const library: NormalizedLibrary = {
	libraryId: 42,
	apiKey: 'library-key',
	hostname: 'vz-abc.b-cdn.net',
	uploadTimeout: 1_800_000,
}

type Seen = { method: string; url: URL; headers: Headers; body: string }

const server = setupServer()
const seen: Seen[] = []

const record = (respond: (request: Request) => Response | Promise<Response>) =>
	server.use(
		http.all('https://video.bunnycdn.com/*', async ({ request }) => {
			const body = ['PUT', 'POST'].includes(request.method) ? await request.clone().text() : ''
			seen.push({
				method: request.method,
				url: new URL(request.url),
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

describe('createStreamApi', () => {
	it('creates a video in the library and returns its id', async () => {
		record(() => HttpResponse.json({ guid: 'video-1', status: 0 }))
		const api = createStreamApi(library)
		await expect(api.createVideo('clip.mp4')).resolves.toBe('video-1')
		expect(seen[0]?.method).toBe('POST')
		expect(seen[0]?.url.pathname).toBe('/library/42/videos')
		expect(seen[0]?.headers.get('AccessKey')).toBe('library-key')
		expect(JSON.parse(seen[0]?.body ?? '{}')).toEqual({ title: 'clip.mp4' })
	})

	it('asks for the poster frame at a given moment', async () => {
		record(() => HttpResponse.json({ guid: 'video-1', status: 0 }))
		await createStreamApi(library).createVideo('clip.mp4', { thumbnailTime: 4500 })
		expect(JSON.parse(seen[0]?.body ?? '{}')).toEqual({ title: 'clip.mp4', thumbnailTime: 4500 })
	})

	it('reads a video, and answers null for a missing one', async () => {
		record((request) =>
			new URL(request.url).pathname.endsWith('/missing')
				? new HttpResponse(null, { status: 404 })
				: HttpResponse.json({ guid: 'video-1', status: 4, length: 12, metaTags: [] })
		)
		const api = createStreamApi(library)
		await expect(api.getVideo('video-1')).resolves.toMatchObject({ guid: 'video-1', status: 4 })
		await expect(api.getVideo('missing')).resolves.toBeNull()
		expect(seen[0]?.url.pathname).toBe('/library/42/videos/video-1')
	})

	it('uploads the bytes of a video', async () => {
		record(() => HttpResponse.json({ success: true }))
		await createStreamApi(library).uploadVideo('video-1', Buffer.from('frames'), 6)
		expect(seen[0]?.method).toBe('PUT')
		expect(seen[0]?.url.pathname).toBe('/library/42/videos/video-1')
		expect(seen[0]?.body).toBe('frames')
		expect(seen[0]?.headers.get('Content-Length')).toBe('6')
	})

	it('deletes a video and ignores one that is already gone', async () => {
		record(() => new HttpResponse(null, { status: 404 }))
		await expect(createStreamApi(library).deleteVideo('video-1')).resolves.toBeUndefined()
		expect(seen[0]?.method).toBe('DELETE')
	})

	it('names the library and operation on failure, never the key', async () => {
		record(() => new HttpResponse(null, { status: 401 }))
		const error = await createStreamApi(library)
			.createVideo('clip.mp4')
			.catch((caught: unknown) => caught)
		expect(error).toBeInstanceOf(BunnyApiError)
		expect((error as BunnyApiError).status).toBe(401)
		expect((error as Error).message).toContain('library 42')
		expect((error as Error).message).toContain('create video')
		expect((error as Error).message).not.toContain('library-key')
	})

	it('signs TUS uploads the way Bunny expects', () => {
		const headers = createStreamApi(library).tusHeaders('video-1', 1_900_000_000)
		expect(headers).toEqual({
			AuthorizationSignature: createHash('sha256')
				.update('42library-key1900000000video-1')
				.digest('hex'),
			AuthorizationExpire: '1900000000',
			VideoId: 'video-1',
			LibraryId: '42',
		})
	})

	it('opens a TUS upload and records its URL and length on the video', async () => {
		record((request) =>
			new URL(request.url).pathname === '/tusupload'
				? new HttpResponse(null, { status: 201, headers: { Location: '/tusupload/abc' } })
				: HttpResponse.json({ success: true })
		)
		const url = await createStreamApi(library).createTusUpload({
			videoId: 'video-1',
			size: 1000,
			filename: 'clip.mp4',
			filetype: 'video/mp4',
			expiresAt: 1_900_000_000,
		})
		expect(url).toBe('https://video.bunnycdn.com/tusupload/abc')
		const tus = seen[0]
		expect(tus?.method).toBe('POST')
		expect(tus?.headers.get('Upload-Length')).toBe('1000')
		expect(tus?.headers.get('Tus-Resumable')).toBe('1.0.0')
		expect(tus?.headers.get('VideoId')).toBe('video-1')
		expect(tus?.headers.get('Upload-Metadata')).toContain(
			`filetype ${Buffer.from('video/mp4').toString('base64')}`
		)
		expect(JSON.parse(seen[1]?.body ?? '{}')).toEqual({
			metaTags: [
				{ property: 'storage-bunny:upload-url', value: url },
				{ property: 'storage-bunny:upload-length', value: '1000' },
			],
		})
	})

	it('reads the offset of a TUS upload', async () => {
		record(
			() =>
				new HttpResponse(null, {
					status: 200,
					headers: { 'Upload-Offset': '400', 'Upload-Length': '1000' },
				})
		)
		const api = createStreamApi(library)
		await expect(
			api.tusOffset('https://video.bunnycdn.com/tusupload/abc', 'video-1', 1_900_000_000)
		).resolves.toEqual({ offset: 400, length: 1000 })
		expect(seen[0]?.method).toBe('HEAD')
		expect(seen[0]?.headers.get('AuthorizationSignature')).toBeTruthy()
	})
})

describe('video states', () => {
	it('maps API statuses', () => {
		expect(videoStateOf(0)).toBe('processing')
		expect(videoStateOf(1)).toBe('processing')
		expect(videoStateOf(3)).toBe('processing')
		expect(videoStateOf(4)).toBe('ready')
		expect(videoStateOf(8)).toBe('ready')
		expect(videoStateOf(5)).toBe('failed')
		expect(videoStateOf(6)).toBe('failed')
	})

	it('maps webhook statuses, which use other codes', () => {
		expect(webhookVideoStateOf(3)).toBe('ready')
		expect(webhookVideoStateOf(4)).toBe('ready')
		expect(webhookVideoStateOf(5)).toBe('failed')
		expect(webhookVideoStateOf(8)).toBe('failed')
		expect(webhookVideoStateOf(1)).toBe('processing')
		expect(webhookVideoStateOf(99)).toBeUndefined()
	})
})
