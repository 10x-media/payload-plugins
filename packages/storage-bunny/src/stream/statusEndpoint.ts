import type { CollectionSlug, PayloadHandler } from 'payload'

import { BunnyApiError } from '../bunny/errors'
import { createStreamApi, type VideoState, videoStateOf } from '../bunny/streamApi'
import { findInstanceForCollection, REGISTRY_KEY, type Registry } from '../registry'
import { videoIdOf } from '../shared/videoId'
import { writeVideoStatus } from './status'
import { STATUS_PATH } from './statusPath'

export { STATUS_PATH }

const isVideoState = (value: unknown): value is VideoState =>
	value === 'processing' || value === 'ready' || value === 'failed'

/**
 * Answers a document's video status for the admin preview, asking Bunny while it is still
 * processing and recording the answer, so an open form learns the outcome without the webhook or
 * the sync job. The collection's read access decides who may ask. A rate limit or an unreachable
 * Bunny answers the stored status; the preview simply asks again.
 */
export const statusHandler: PayloadHandler = async (req) => {
	const params = new URL(req.url ?? '', 'http://localhost').searchParams
	const slug = params.get('collection') ?? ''
	const id = params.get('id') ?? ''
	const instance = findInstanceForCollection(req.payload.config, slug)
	const library = instance?.library
	if (!library || !instance?.collections.get(slug)?.stream || !id) {
		return Response.json({ error: 'Not a Stream collection' }, { status: 404 })
	}
	const doc = await req.payload.findByID({
		collection: slug as CollectionSlug,
		id,
		depth: 0,
		draft: true,
		overrideAccess: false,
		req,
	})
	const stored = (doc as { bunny?: { status?: unknown } | null }).bunny?.status
	const videoId = videoIdOf(doc)
	if (!videoId || !isVideoState(stored)) {
		return Response.json({ status: null })
	}
	if (stored !== 'processing') {
		return Response.json({ status: stored })
	}
	let state: VideoState
	try {
		const video = await createStreamApi(library).getVideo(videoId)
		state = video ? videoStateOf(video.status) : 'failed'
	} catch (error) {
		if (error instanceof BunnyApiError && error.status === 429) {
			return Response.json({ status: stored })
		}
		req.payload.logger.warn({ err: error, msg: '[@10x-media/storage-bunny] status check failed' })
		return Response.json({ status: stored })
	}
	if (state !== 'processing') {
		await writeVideoStatus({
			payload: req.payload,
			registry: req.payload.config.custom?.[REGISTRY_KEY] as Registry | undefined,
			libraryId: library.libraryId,
			videoId,
			state,
			req,
		})
	}
	return Response.json({ status: state })
}
