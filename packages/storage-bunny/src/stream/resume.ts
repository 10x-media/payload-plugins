import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import type { PayloadHandler } from 'payload'

import { createStorageApi } from '../bunny/storageApi'
import { createStreamApi, uploadLengthOf, videoStateOf } from '../bunny/streamApi'
import { findInstanceForCollection, REGISTRY_KEY, type Registry } from '../registry'
import { TUS_TTL_SECONDS } from './clientUploads'
import { createPointers } from './pointers'
import { verifyResumeToken } from './resumeToken'
import { findSession, moveSession, ownerOf, SESSIONS_SLUG } from './sessions'
import { isVideoRecorded } from './status'
import { sessionLifetimeMs } from './tasks'
import type { ResumedUpload, ResumeRequest } from './uploadDispatch'

const refuse = (status: number, error: string) => Response.json({ error }, { status })

const readRequest = async (
	req: Parameters<PayloadHandler>[0]
): Promise<ResumeRequest | undefined> => {
	const body = (await req.json?.().catch(() => undefined)) as Partial<ResumeRequest> | undefined
	return typeof body?.token === 'string' &&
		typeof body.previousVideoId === 'string' &&
		body.previousVideoId
		? { token: body.token, previousVideoId: body.previousVideoId }
		: undefined
}

/**
 * Hands a browser back its earlier TUS upload of the same file, after a reload lost the page that
 * was sending it. The browser holds the instructions of a new upload; their resume token names the
 * new video and its key. When the earlier video belongs to an open session of the same user, in
 * the same library, cleanup has not reached it, no document records it, and Bunny expects a file of
 * the same size, the handler moves the new key's pointer to the earlier video, signs a receipt for
 * it, renews its TUS headers and its session's age, and deletes the new video. The browser then
 * carries on at the TUS upload URL it remembered, from the offset Bunny already has; when that
 * node no longer knows the upload, it starts a new upload of the same video.
 */
export const resumeHandler: PayloadHandler = async (req) => {
	const body = await readRequest(req)
	const grant = body && verifyResumeToken(req.payload.secret, body.token)
	const owner = ownerOf(req)
	if (!body || !grant || !owner) {
		return refuse(403, 'Invalid resume token')
	}
	const instance = findInstanceForCollection(req.payload.config, grant.collection)
	const collection = instance?.collections.get(grant.collection)
	const library = instance?.library
	if (!instance || !collection?.stream || library?.libraryId !== grant.libraryId) {
		return refuse(404, 'Not a Stream collection')
	}
	if (body.previousVideoId === grant.videoId) {
		return refuse(400, 'The upload cannot resume itself')
	}
	const [current, previous] = await Promise.all([
		findSession(req, { libraryId: library.libraryId, videoId: grant.videoId }),
		findSession(req, { libraryId: library.libraryId, videoId: body.previousVideoId }),
	])
	const registry = req.payload.config.custom?.[REGISTRY_KEY] as Registry | undefined
	const lifetime = sessionLifetimeMs(req.payload)
	if (
		current?.owner !== owner ||
		previous?.owner !== owner ||
		!(Date.parse(previous.createdAt ?? '') + lifetime > Date.now()) ||
		(await isVideoRecorded({
			payload: req.payload,
			registry,
			libraryId: library.libraryId,
			videoId: previous.videoId,
			req,
		}))
	) {
		return refuse(404, 'No earlier upload to resume')
	}
	const streamApi = createStreamApi(library)
	const video = await streamApi.getVideo(previous.videoId)
	const length = video ? uploadLengthOf(video) : undefined
	if (!video || !length || videoStateOf(video.status) === 'failed') {
		return refuse(404, 'No earlier upload to resume')
	}
	if (length !== grant.size) {
		return refuse(409, 'The earlier upload was of a file of another size')
	}

	const { sanitizedFilename, storageFilePath, uploadReference } = await resolveSignedURLKey({
		adapterData: { libraryId: library.libraryId, videoId: previous.videoId },
		collectionPrefix: collection.prefix ?? '',
		collectionSlug: grant.collection,
		docPrefix: grant.docPrefix,
		filename: grant.filename,
		req,
	})
	const pointers = createPointers(createStorageApi(instance.zone))
	const earlier = { libraryId: library.libraryId, videoId: previous.videoId }
	await pointers.write(storageFilePath, earlier)
	await moveSession(req, previous, storageFilePath)
	await pointers.release(previous.key, earlier)

	const discarded = { libraryId: library.libraryId, videoId: grant.videoId }
	if (await pointers.release(grant.key, discarded)) {
		await streamApi.deleteVideo(grant.videoId)
	}
	await req.payload.db.deleteOne({
		collection: SESSIONS_SLUG,
		where: { id: { equals: current.id } },
		req,
	})

	const expiresAt = Math.floor(Date.now() / 1000) + TUS_TTL_SECONDS
	const resumed: ResumedUpload = {
		headers: streamApi.tusHeaders(previous.videoId, expiresAt),
		filename: sanitizedFilename,
		uploadReference: uploadReference as Record<string, unknown>,
		resumeUntil: Date.now() + lifetime,
	}
	return Response.json(resumed)
}
