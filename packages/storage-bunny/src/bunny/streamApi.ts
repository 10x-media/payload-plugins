import { createHash } from 'node:crypto'

import type { NormalizedLibrary } from '../options/normalize'
import { BunnyApiError } from './errors'
import { bunnyFetch } from './request'

const STREAM_API = 'https://video.bunnycdn.com'
/**
 * Where a browser creates its TUS upload. Bunny keeps an upload only on the API node that created
 * it, and DNS can send the server and the browser to different nodes, so only the browser that
 * sends the bytes may create the upload.
 */
export const TUS_ENDPOINT = `${STREAM_API}/tusupload`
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
	/** Records on a video the size of the file a browser will send it over TUS. */
	recordUploadLength: (videoId: string, length: number) => Promise<void>
}

/** Releases a response body nobody reads, without waiting on the stream. */
const discard = (response: Response): void => {
	void response.body?.cancel().catch(() => undefined)
}

/** The size of the file a browser upload was opened for, read back from the video's meta tags. */
export const uploadLengthOf = (video: StreamVideo): number | undefined => {
	const length = Number(video.metaTags?.find((tag) => tag.property === UPLOAD_LENGTH_TAG)?.value)
	return length > 0 ? length : undefined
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
		recordUploadLength: async (videoId, length) => {
			const response = await call(videoUrl(videoId), {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					metaTags: [{ property: UPLOAD_LENGTH_TAG, value: String(length) }],
				}),
			})
			discard(response)
			if (!response.ok) {
				throw failure(`tag video ${videoId}`, response.status)
			}
		},
	}
}
