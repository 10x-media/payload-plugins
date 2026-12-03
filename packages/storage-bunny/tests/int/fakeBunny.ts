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
 * Stream libraries on `video.bunnycdn.com`, and the S3 endpoint of `de` zones. Every request is recorded in `seen`. `override` answers a request before the store does.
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
		if (request.method === 'DELETE' && url.pathname.endsWith('/')) {
			const inside = [...files.keys()].filter((key) => key.startsWith(url.pathname))
			for (const key of inside) {
				files.delete(key)
			}
			return new HttpResponse(null, { status: inside.length ? 200 : 404 })
		}
		if (request.method === 'DELETE') {
			return new HttpResponse(null, { status: files.delete(url.pathname) ? 200 : 404 })
		}
		if (url.pathname.endsWith('/')) {
			return HttpResponse.json(
				[...files.keys()]
					.filter((key) => key.startsWith(url.pathname))
					.map((key) => key.slice(url.pathname.length))
					.filter((name) => !name.includes('/'))
					.map((name) => ({ ObjectName: decodeURIComponent(name), IsDirectory: false }))
			)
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

	type Multipart = { key: string; contentType: string; parts: Map<number, Buffer> }
	const multiparts = new Map<string, Multipart>()
	let nextUploadId = 1

	const xml = (body: string, status = 200) =>
		new HttpResponse(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
			status,
			headers: { 'Content-Type': 'application/xml' },
		})

	/**
	 * Bunny's S3 endpoint for zones in `de`, over the same store as the Storage API. It checks that a
	 * request is signed for the zone it addresses, not the signature itself (sigv4.test.ts does that).
	 */
	const s3 = http.all('https://de-s3.storage.bunnycdn.com/*', async ({ request }) => {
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
		const zone = decodeURIComponent(url.pathname.split('/')[1] ?? '')
		const credential =
			url.searchParams.get('X-Amz-Credential') ??
			/Credential=([^,]+)/.exec(request.headers.get('Authorization') ?? '')?.[1] ??
			''
		const presigned = url.searchParams.has('X-Amz-Signature')
		if (
			!credential.startsWith(`${zone}/`) ||
			(!presigned && !request.headers.get('Authorization'))
		) {
			return xml('<Error><Code>AccessDenied</Code></Error>', 403)
		}
		const uploadId = url.searchParams.get('uploadId')
		if (request.method === 'POST' && url.searchParams.has('uploads')) {
			const id = `upload-${nextUploadId++}`
			multiparts.set(id, {
				key: url.pathname,
				contentType: request.headers.get('Content-Type') ?? 'application/octet-stream',
				parts: new Map(),
			})
			return xml(
				`<InitiateMultipartUploadResult><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`
			)
		}
		if (uploadId) {
			const upload = multiparts.get(uploadId)
			if (!upload || upload.key !== url.pathname) {
				return xml('<Error><Code>NoSuchUpload</Code></Error>', 404)
			}
			if (request.method === 'PUT') {
				upload.parts.set(Number(url.searchParams.get('partNumber')), body)
				return new HttpResponse(null, { headers: { ETag: `"etag-${body.length}"` } })
			}
			if (request.method === 'GET') {
				const parts = [...upload.parts.entries()]
					.sort(([a], [b]) => a - b)
					.map(
						([number, part]) =>
							`<Part><PartNumber>${number}</PartNumber><ETag>&quot;etag-${part.length}&quot;</ETag><Size>${part.length}</Size></Part>`
					)
					.join('')
				return xml(`<ListPartsResult><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`)
			}
			if (request.method === 'POST') {
				const ordered = [...upload.parts.entries()].sort(([a], [b]) => a - b)
				files.set(url.pathname, {
					body: Buffer.concat(ordered.map(([, part]) => part)),
					contentType: upload.contentType,
				})
				multiparts.delete(uploadId)
				return xml('<CompleteMultipartUploadResult></CompleteMultipartUploadResult>')
			}
			if (request.method === 'DELETE') {
				multiparts.delete(uploadId)
				return new HttpResponse(null, { status: 204 })
			}
		}
		if (request.method === 'PUT') {
			files.set(url.pathname, {
				body,
				contentType: request.headers.get('Content-Type') ?? 'application/octet-stream',
			})
			return new HttpResponse(null, { headers: { ETag: '"etag"' } })
		}
		const file = files.get(url.pathname)
		if (request.method === 'HEAD') {
			return file
				? new HttpResponse(null, { headers: { 'Content-Length': String(file.body.length) } })
				: new HttpResponse(null, { status: 404 })
		}
		return xml('<Error><Code>NotImplemented</Code></Error>', 501)
	})

	const server = setupServer(storage, purge, stream, s3)

	return {
		files,
		/** Unfinished S3 multipart uploads by upload id. */
		multiparts,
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
