import { createHash } from 'node:crypto'

import type { NormalizedLibrary } from '../options/normalize'
import { BunnyApiError } from './errors'
import { bunnyFetch } from './request'

const STREAM_API = 'https://video.bunnycdn.com'
const TUS_ENDPOINT = `${STREAM_API}/tusupload`
const TUS_VERSION = { 'Tus-Resumable': '1.0.0' }
const UPLOAD_URL_TAG = 'storage-bunny:upload-url'
const UPLOAD_LENGTH_TAG = 'storage-bunny:upload-length'

/** Where a Stream video stands, as the plugin records it on the document. */
export type VideoState = 'processing' | 'ready' | 'failed'

/** The fields of a Bunny Stream video the plugin reads. */
export type StreamVideo = {
	guid: string
	status: number
	length?: number
	storageSize?: number
	metaTags?: Array<{ property: string; value: string }> | null
}

export type TusHeaders = {
	AuthorizationSignature: string
	AuthorizationExpire: string
	VideoId: string
	LibraryId: string
}

/** Bunny Stream API for one library. */
export type StreamApi = {
	/** Creates a video, its poster frame taken at `thumbnailTime` milliseconds when given. */
	createVideo: (title: string, options?: { thumbnailTime?: number }) => Promise<string>
	/** The video, or `null` when the library has no such video. */
	getVideo: (videoId: string) => Promise<StreamVideo | null>
	uploadVideo: (
		videoId: string,
		body: Buffer | ReadableStream<Uint8Array>,
		contentLength?: number
	) => Promise<void>
	/** Deletes a video. A missing video is not an error. */
	deleteVideo: (videoId: string) => Promise<void>
	/** Headers that let a TUS client upload one video until `expiresAt` (Unix seconds). */
	tusHeaders: (videoId: string, expiresAt: number) => TusHeaders
	/** Opens a TUS upload for a video and records its URL and length on the video. */
	createTusUpload: (args: {
		videoId: string
		size: number
		filename: string
		filetype: string
		expiresAt: number
	}) => Promise<string>
	/** How far a TUS upload has got. */
	tusOffset: (
		uploadUrl: string,
		videoId: string,
		expiresAt: number
	) => Promise<{ offset: number; length: number }>
}

/** Releases a response body nobody reads, without waiting on the stream. */
const discard = (response: Response): void => {
	void response.body?.cancel().catch(() => undefined)
}

/** The TUS upload a video was opened with, read back from its meta tags. */
export const tusUploadOf = (video: StreamVideo): { url: string; length: number } | undefined => {
	const read = (name: string) => video.metaTags?.find((tag) => tag.property === name)?.value
	const url = read(UPLOAD_URL_TAG)
	const length = Number(read(UPLOAD_LENGTH_TAG))
	return url && length > 0 ? { url, length } : undefined
}

/** Bunny's API statuses: 4 (finished) and 8 (JIT playlists created) play; 5 and 6 failed. */
export const videoStateOf = (status: number): VideoState => {
	if (status === 5 || status === 6) {
		return 'failed'
	}
	return status === 4 || status === 8 ? 'ready' : 'processing'
}

const WEBHOOK_STATES: Partial<Record<number, VideoState>> = {
	0: 'processing',
	1: 'processing',
	2: 'processing',
	3: 'ready',
	4: 'ready',
	5: 'failed',
	6: 'processing',
	7: 'processing',
	8: 'failed',
}

/**
 * Bunny's webhook statuses, which number the steps differently from the API. 4 (a resolution
 * finished) first arrives when the video becomes playable; 8 is a failed presigned upload.
 */
export const webhookVideoStateOf = (status: number): VideoState | undefined =>
	WEBHOOK_STATES[status]

export const createStreamApi = (library: NormalizedLibrary): StreamApi => {
	const videos = `${STREAM_API}/library/${library.libraryId}/videos`
	const videoUrl = (videoId: string) => `${videos}/${encodeURIComponent(videoId)}`

	const failure = (operation: string, status: number) =>
		new BunnyApiError(
			`${operation} in Stream library ${library.libraryId} failed: ${status}`,
			status
		)

	const call = (url: string, init: RequestInit = {}, timeoutMs?: number) => {
		const headers = new Headers(init.headers)
		headers.set('AccessKey', library.apiKey)
		headers.set('Accept', 'application/json')
		return bunnyFetch(url, { ...init, headers }, timeoutMs)
	}

	const tusHeaders: StreamApi['tusHeaders'] = (videoId, expiresAt) => ({
		AuthorizationSignature: createHash('sha256')
			.update(`${library.libraryId}${library.apiKey}${expiresAt}${videoId}`)
			.digest('hex'),
		AuthorizationExpire: String(expiresAt),
		VideoId: videoId,
		LibraryId: String(library.libraryId),
	})

	return {
		createVideo: async (title, options) => {
			const response = await call(videos, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					title,
					...(options?.thumbnailTime === undefined ? {} : { thumbnailTime: options.thumbnailTime }),
				}),
			})
			if (!response.ok) {
				discard(response)
				throw failure('create video', response.status)
			}
			return ((await response.json()) as StreamVideo).guid
		},
		getVideo: async (videoId) => {
			const response = await call(videoUrl(videoId))
			if (response.status === 404) {
				discard(response)
				return null
			}
			if (!response.ok) {
				discard(response)
				throw failure(`read video ${videoId}`, response.status)
			}
			return (await response.json()) as StreamVideo
		},
		uploadVideo: async (videoId, body, contentLength) => {
			const headers = new Headers({ 'Content-Type': 'application/octet-stream' })
			if (contentLength !== undefined) {
				headers.set('Content-Length', String(contentLength))
			}
			const response = await call(
				videoUrl(videoId),
				{
					method: 'PUT',
					headers,
					body,
					...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
				} as RequestInit,
				library.uploadTimeout
			)
			discard(response)
			if (!response.ok) {
				throw failure(`upload video ${videoId}`, response.status)
			}
		},
		deleteVideo: async (videoId) => {
			const response = await call(videoUrl(videoId), { method: 'DELETE' })
			discard(response)
			if (!response.ok && response.status !== 404) {
				throw failure(`delete video ${videoId}`, response.status)
			}
		},
		tusHeaders,
		createTusUpload: async ({ videoId, size, filename, filetype, expiresAt }) => {
			const metadata = { filetype, title: filename }
			const response = await bunnyFetch(TUS_ENDPOINT, {
				method: 'POST',
				headers: {
					...tusHeaders(videoId, expiresAt),
					...TUS_VERSION,
					'Upload-Length': String(size),
					'Upload-Metadata': Object.entries(metadata)
						.map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
						.join(','),
				},
			})
			discard(response)
			const location = response.headers.get('Location')
			if (!response.ok || !location) {
				throw failure(`open TUS upload for video ${videoId}`, response.status)
			}
			const uploadUrl = new URL(location, TUS_ENDPOINT).toString()
			const tagged = await call(videoUrl(videoId), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					metaTags: [
						{ property: UPLOAD_URL_TAG, value: uploadUrl },
						{ property: UPLOAD_LENGTH_TAG, value: String(size) },
					],
				}),
			})
			discard(tagged)
			if (!tagged.ok) {
				throw failure(`tag video ${videoId}`, tagged.status)
			}
			return uploadUrl
		},
		tusOffset: async (uploadUrl, videoId, expiresAt) => {
			const response = await bunnyFetch(uploadUrl, {
				method: 'HEAD',
				headers: { ...tusHeaders(videoId, expiresAt), ...TUS_VERSION },
			})
			discard(response)
			if (!response.ok) {
				throw failure(`read TUS upload of video ${videoId}`, response.status)
			}
			return {
				offset: Number(response.headers.get('Upload-Offset')),
				length: Number(response.headers.get('Upload-Length')),
			}
		},
	}
}
