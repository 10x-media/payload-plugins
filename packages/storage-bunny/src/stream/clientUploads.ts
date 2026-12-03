import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import type { GenerateUploadInstructions, PayloadHandler } from 'payload'

import { resolveDocPrefix } from '../adapter/resolvePrefix'
import type { S3Api } from '../bunny/s3Api'
import type { StorageApi } from '../bunny/storageApi'
import { type StreamApi, tusUploadOf, videoStateOf } from '../bunny/streamApi'
import type { NormalizedCollection, NormalizedLibrary } from '../options/normalize'
import type { Pointers } from './pointers'
import { createRelayToken, verifyRelayToken } from './relayToken'
import { createResumeToken } from './resumeToken'
import { openSession } from './sessions'
import { sessionLifetimeMs } from './tasks'
import { RELAY_TOKEN_HEADER, UPLOAD_DISPATCH_NAME, type UploadDispatchData } from './uploadDispatch'
import { matchesMimeType } from './urls'

/** How long a browser has to finish a TUS upload: resumable uploads of large videos take a while. */
export const TUS_TTL_SECONDS = 24 * 60 * 60
/** How long a browser has to send a file through the relay endpoint. */
const RELAY_TTL_SECONDS = 60 * 60
/** How long a presigned S3 PUT can be started. */
const PUT_TTL_SECONDS = 60 * 60

type StreamTarget = {
	library: NormalizedLibrary
	streamApi: StreamApi
	pointers: Pointers
}

type ClientUploadsArgs = {
	collection: NormalizedCollection
	api: StorageApi
	/** The zone's S3 API, when it was created with S3. */
	s3?: S3Api
	/** The collection's Stream library, when it streams. */
	stream?: StreamTarget
	/** Clock in milliseconds, for tests. */
	now?: () => number
}

/**
 * Upload instructions for browser uploads. A video in a Stream collection gets a Stream video, a
 * TUS upload the browser sends it to, and a pointer at its key; the receipt signs the video's id.
 * Any other file gets a presigned S3 PUT when the zone has S3, or else a short-lived token for the
 * plugin's relay endpoint, which streams it to Storage. Payload checks access and the file's type
 * and size before calling this.
 */
export const createGenerateUploadInstructions =
	({ collection, s3, stream, now = Date.now }: ClientUploadsArgs): GenerateUploadInstructions =>
	async ({ collectionSlug, docPrefix: givenPrefix, filename, filesize, mimeType, req }) => {
		const nowSeconds = Math.floor(now() / 1000)
		const docPrefix = await resolveDocPrefix({ collection, docPrefix: givenPrefix, filename, req })
		const isVideo =
			stream && collection.stream && matchesMimeType(mimeType, collection.stream.mimeTypes)
		if (!isVideo) {
			const { sanitizedFilename, storageFilePath, uploadReference } = await resolveSignedURLKey({
				collectionPrefix: collection.prefix ?? '',
				collectionSlug,
				docPrefix,
				filename,
				req,
			})
			const file = { filename: sanitizedFilename, mimeType, size: filesize, uploadReference }
			if (s3) {
				const { url, headers } = s3.presignPut({
					key: storageFilePath,
					contentType: mimeType,
					contentLength: filesize,
					expiresIn: PUT_TTL_SECONDS,
				})
				return { type: 'http', file, request: { method: 'PUT', url, headers } }
			}
			const token = createRelayToken(req.payload.secret, {
				collection: collectionSlug,
				key: storageFilePath,
				size: filesize,
				mimeType,
				expiresAt: nowSeconds + RELAY_TTL_SECONDS,
			})
			const data: UploadDispatchData = { kind: 'relay', token }
			return { type: 'dispatch', name: UPLOAD_DISPATCH_NAME, data, file }
		}

		const { library, streamApi, pointers } = stream
		const videoId = await streamApi.createVideo(filename, {
			thumbnailTime: collection.stream ? collection.stream.thumbnailTime : undefined,
		})
		try {
			const { sanitizedFilename, storageFilePath, uploadReference } = await resolveSignedURLKey({
				adapterData: { libraryId: library.libraryId, videoId },
				collectionPrefix: collection.prefix ?? '',
				collectionSlug,
				docPrefix,
				filename,
				req,
			})
			await pointers.write(storageFilePath, { libraryId: library.libraryId, videoId })
			await openSession(req, { libraryId: library.libraryId, videoId, key: storageFilePath })
			const expiresAt = nowSeconds + TUS_TTL_SECONDS
			const uploadUrl = await streamApi.createTusUpload({
				videoId,
				size: filesize,
				filename: sanitizedFilename,
				filetype: mimeType,
				expiresAt,
			})
			const data: UploadDispatchData = {
				kind: 'tus',
				uploadUrl,
				headers: streamApi.tusHeaders(videoId, expiresAt),
				resumeToken: createResumeToken(req.payload.secret, {
					collection: collectionSlug,
					libraryId: library.libraryId,
					videoId,
					key: storageFilePath,
					size: filesize,
					filename,
					...(docPrefix ? { docPrefix } : {}),
					expiresAt,
				}),
				resumeUntil: now() + sessionLifetimeMs(req.payload),
			}
			return {
				type: 'dispatch',
				name: UPLOAD_DISPATCH_NAME,
				data,
				file: { filename: sanitizedFilename, mimeType, size: filesize, uploadReference },
			}
		} catch (error) {
			await streamApi.deleteVideo(videoId).catch(() => undefined)
			throw error
		}
	}

/**
 * The relay endpoint: streams one file to its Storage key, as the token in
 * {@link RELAY_TOKEN_HEADER} allows. The body passes through the server, so a platform's request
 * size limit applies to it.
 */
export const createRelayHandler =
	({
		collection,
		api,
		now = Date.now,
	}: Pick<ClientUploadsArgs, 'collection' | 'api' | 'now'>): PayloadHandler =>
	async (req) => {
		const token = req.headers.get(RELAY_TOKEN_HEADER) ?? ''
		const grant = verifyRelayToken(req.payload.secret, token, now())
		if (!grant || grant.collection !== collection.slug) {
			return Response.json(
				{ errors: [{ message: 'Invalid or expired upload token.' }] },
				{ status: 403 }
			)
		}
		const length = Number(req.headers.get('Content-Length'))
		if (!req.body || length !== grant.size) {
			return Response.json(
				{ errors: [{ message: 'The upload does not match the size it was granted for.' }] },
				{ status: 400 }
			)
		}
		const existing = await api.get(grant.key, new Headers({ Range: 'bytes=0-0' }))
		void existing.body?.cancel().catch(() => undefined)
		if (existing.status !== 404) {
			return Response.json(
				{ errors: [{ message: 'This upload was already sent.' }] },
				{ status: 409 }
			)
		}
		await api.put(grant.key, req.body, { contentType: grant.mimeType, contentLength: grant.size })
		return new Response(null, { status: 204 })
	}

/**
 * Answers Payload's check of a browser-uploaded video: the TUS upload must be complete. Payload
 * reads one byte and compares the total size with the one the browser declared, so a 206 that
 * names the uploaded length is enough; the video itself never passes through Payload.
 */
export const verifyUploadedVideo = async ({
	streamApi,
	videoId,
	now,
}: {
	streamApi: StreamApi
	videoId: string
	now: number
}): Promise<Response> => {
	const missing = () => new Response('Not Found', { status: 404 })
	const video = await streamApi.getVideo(videoId)
	const upload = video ? tusUploadOf(video) : undefined
	if (!video || !upload || videoStateOf(video.status) === 'failed') {
		return missing()
	}
	const expiresAt = Math.floor(now / 1000) + 60
	const progress = await streamApi.tusOffset(upload.url, videoId, expiresAt).catch(() => undefined)
	const complete = progress
		? progress.offset === progress.length && progress.length === upload.length
		: video.status !== 0
	if (!complete) {
		return new Response('The video upload has not finished.', { status: 409 })
	}
	return new Response(new Uint8Array([0]), {
		status: 206,
		headers: {
			'Content-Length': '1',
			'Content-Range': `bytes 0-0/${upload.length}`,
			'Content-Type': 'application/octet-stream',
		},
	})
}
