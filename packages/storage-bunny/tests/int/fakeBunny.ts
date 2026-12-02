import { HttpResponse, http } from 'msw'

import { setupServer } from './msw'

export type SeenRequest = {
	method: string
	host: string
	/** Raw (still encoded) pathname. */
	pathname: string
	search: string
	headers: Headers
	body: Buffer
}

type Stored = { body: Buffer; contentType: string }

/**
 * An in-memory Bunny: storage zones on `storage.bunnycdn.com` keyed by raw path, the purge API
 * and Stream libraries on `video.bunnycdn.com`. Every request is recorded in `seen`. `override` answers a request before the store does.
 */
export const createFakeBunny = () => {
	const files = new Map<string, Stored>()
	const seen: SeenRequest[] = []
	let override: ((request: Request) => Response | undefined) | undefined

	const storage = http.all('https://storage.bunnycdn.com/*', async ({ request }) => {
		const url = new URL(request.url)
		const body = Buffer.from(await request.arrayBuffer())
		seen.push({
			method: request.method,
			host: url.host,
			pathname: url.pathname,
			search: url.search,
			headers: request.headers,
			body,
		})
		const answer = override?.(request)
		if (answer) {
			return answer
		}
		if (request.method === 'PUT') {
			files.set(url.pathname, {
				body,
				contentType: request.headers.get('Content-Type') ?? 'application/octet-stream',
			})
			return new HttpResponse(null, { status: 201 })
		}
		if (request.method === 'DELETE') {
			return new HttpResponse(null, { status: files.delete(url.pathname) ? 200 : 404 })
		}
		const file = files.get(url.pathname)
		if (!file) {
			return new HttpResponse(null, { status: 404 })
		}
		return new HttpResponse(new Uint8Array(file.body), {
			headers: {
				'Content-Type': file.contentType,
				'Content-Length': String(file.body.length),
			},
		})
	})

	const purge = http.post('https://api.bunny.net/purge', ({ request }) => {
		const url = new URL(request.url)
		seen.push({
			method: request.method,
			host: url.host,
			pathname: url.pathname,
			search: url.search,
			headers: request.headers,
			body: Buffer.alloc(0),
		})
		return new HttpResponse(null, { status: 200 })
	})

	type FakeVideo = { guid: string; status: number; bytes: number; metaTags: unknown[] }
	const videos = new Map<string, FakeVideo>()
	let videoCount = 0

	const stream = http.all('https://video.bunnycdn.com/*', async ({ request }) => {
		const url = new URL(request.url)
		const body = Buffer.from(await request.arrayBuffer())
		seen.push({
			method: request.method,
			host: url.host,
			pathname: url.pathname,
			search: url.search,
			headers: request.headers,
			body,
		})
		const answer = override?.(request)
		if (answer) {
			return answer
		}
		const [, , libraryId, , videoId] = url.pathname.split('/')
		const key = `${libraryId}/${videoId}`
		if (request.method === 'POST' && !videoId) {
			videoCount += 1
			const guid = `video-${videoCount}`
			videos.set(`${libraryId}/${guid}`, { guid, status: 0, bytes: 0, metaTags: [] })
			return HttpResponse.json({ guid, status: 0 })
		}
		const video = videos.get(key)
		if (!video) {
			return new HttpResponse(null, { status: 404 })
		}
		if (request.method === 'PUT') {
			video.bytes = body.length
			video.status = 1
			return HttpResponse.json({ success: true })
		}
		if (request.method === 'POST') {
			video.metaTags =
				(JSON.parse(body.toString('utf8')) as { metaTags?: unknown[] }).metaTags ?? []
			return HttpResponse.json({ success: true })
		}
		if (request.method === 'DELETE') {
			videos.delete(key)
			return HttpResponse.json({ success: true })
		}
		return HttpResponse.json({ ...video, storageSize: video.bytes })
	})

	const server = setupServer(storage, purge, stream)

	return {
		files,
		/** Stream videos by `<libraryId>/<videoId>`. */
		videos,
		seen,
		server,
		/** Answer matching requests yourself; return undefined to fall through to the store. */
		setOverride: (fn: typeof override) => {
			override = fn
		},
		reset: () => {
			seen.length = 0
			override = undefined
		},
	}
}
