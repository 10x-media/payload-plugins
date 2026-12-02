import { APIError, type CollectionBeforeChangeHook } from 'payload'

import type { NormalizedLibrary } from '../options/normalize'
import { recordUploadedVideo } from './fields'
import { closeSessions } from './sessions'

type VerifiedReference = { adapterData?: { libraryId?: unknown; videoId?: unknown } }

/**
 * Records the video of a browser upload. Payload verified the upload's receipt before this runs,
 * and only a receipt carries `adapterData`, so the id cannot come from the client. A browser upload
 * that is not a video clears the group. Server uploads are left to the storage adapter.
 */
export const assignUploadedVideo =
	(library: NormalizedLibrary): CollectionBeforeChangeHook =>
	async ({ collection, data, originalDoc, req }) => {
		const reference = (req.file as { uploadReference?: VerifiedReference } | undefined)
			?.uploadReference
		if (!reference) {
			return data
		}
		const { libraryId, videoId } = reference.adapterData ?? {}
		const ownVideo =
			typeof videoId === 'string' && videoId && libraryId === library.libraryId ? videoId : null

		if (ownVideo) {
			const taken = await req.payload.find({
				collection: collection.slug,
				where: {
					and: [
						{ 'bunny.videoId': { equals: ownVideo } },
						...(originalDoc?.id !== undefined ? [{ id: { not_equals: originalDoc.id } }] : []),
					],
				},
				limit: 1,
				depth: 0,
				pagination: false,
				overrideAccess: true,
				req,
			})
			if (taken.docs.length) {
				throw new APIError('This video already belongs to another document.', 400, undefined, true)
			}
			await closeSessions(req, ownVideo)
		}

		const bunny = ownVideo
			? { videoId: ownVideo, status: 'processing' }
			: { videoId: null, status: null }
		recordUploadedVideo(req.context, collection.slug, bunny)
		return { ...data, bunny }
	}
