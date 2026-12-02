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
 * A body already closed, so cancelling it after a partial read (Payload reads one byte of an upload
 * and awaits `reader.cancel()`) settles at once; msw's own body stream never settles that cancel.
 */
const closedBody = (bytes: Buffer): ReadableStream<Uint8Array> =>
	new ReadableStream({
		start(controller) {
			controller.enqueue(new Uint8Array(bytes))
			controller.close()
		},
	})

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
		const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '')
		if (range) {
			const start = Number(range[1])
			const end = Math.min(range[2] ? Number(range[2]) : file.body.length - 1, file.body.length - 1)
			if (start > end) {
				return new HttpResponse(null, {
					status: 416,
					headers: { 'Content-Range': `bytes */${file.body.length}` },
				})
			}
			return new HttpResponse(closedBody(file.body.subarray(start, end + 1)), {
				status: 206,
				headers: {
					'Content-Type': file.contentType,
					'Content-Length': String(end - start + 1),
					'Content-Range': `bytes ${start}-${end}/${file.body.length}`,
				},
			})
		}
		return new HttpResponse(closedBody(file.body), {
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
	const tusUploads = new Map<string, { video: string; length: number; offset: number }>()
	let tusCount = 0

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
		if (url.pathname.startsWith('/tusupload')) {
			const id = url.pathname.split('/')[2]
			if (request.method === 'POST' && !id) {
				tusCount += 1
				const created = `tus-${tusCount}`
				tusUploads.set(created, {
					video: `${request.headers.get('LibraryId')}/${request.headers.get('VideoId')}`,
					length: Number(request.headers.get('Upload-Length')),
					offset: 0,
				})
				return new HttpResponse(null, {
					status: 201,
					headers: { Location: `/tusupload/${created}` },
				})
			}
			const upload = id ? tusUploads.get(id) : undefined
			if (!upload) {
				return new HttpResponse(null, { status: 404 })
			}
			return new HttpResponse(null, {
				status: 200,
				headers: { 'Upload-Offset': String(upload.offset), 'Upload-Length': String(upload.length) },
			})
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
		/** Finishes the TUS upload of a video, as a browser sending every byte would. */
		finishTusUpload: (libraryId: number, videoId: string) => {
			for (const upload of tusUploads.values()) {
				if (upload.video === `${libraryId}/${videoId}`) {
					upload.offset = upload.length
					const video = videos.get(upload.video)
					if (video) {
						video.status = 1
						video.bytes = upload.length
					}
				}
			}
		},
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
