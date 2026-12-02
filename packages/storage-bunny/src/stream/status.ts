import type { Payload, PayloadRequest } from 'payload'

import type { VideoState } from '../bunny/streamApi'
import type { Registry } from '../registry'

const MAX_ROWS = 100

/** Whether a status may replace the stored one: a late "processing" never undoes an outcome. */
export const shouldReplaceStatus = (stored: unknown, next: VideoState): boolean => {
	if (stored === next) {
		return false
	}
	return next !== 'processing' || (stored !== 'ready' && stored !== 'failed')
}

type WriteVideoStatusArgs = {
	payload: Payload
	registry: Registry | undefined
	libraryId: number
	videoId: string
	state: VideoState
	req?: Partial<PayloadRequest>
}

type WithBunny = {
	id: number | string
	updatedAt?: string
	bunny?: { status?: unknown } | null
}

/**
 * Writes a video's status to every document and version that records it, in each Stream collection
 * served by the library. It writes through the database adapter and passes `updatedAt` back
 * unchanged, so hooks, new versions and the edit time stay untouched: a status change is not an
 * edit. Answers how many rows record the video, changed or not.
 */
export const writeVideoStatus = async ({
	payload,
	registry,
	libraryId,
	videoId,
	state,
	req,
}: WriteVideoStatusArgs): Promise<number> => {
	const bunny = { videoId, status: state }
	let found = 0
	for (const instance of registry?.instances ?? []) {
		if (instance.library?.libraryId !== libraryId) {
			continue
		}
		for (const collection of instance.collections.values()) {
			if (!collection.stream) {
				continue
			}
			const slug = collection.slug
			const docs = await payload.db.find<WithBunny>({
				collection: slug,
				where: { 'bunny.videoId': { equals: videoId } },
				limit: MAX_ROWS,
				pagination: false,
				req,
			})
			found += docs.docs.length
			for (const doc of docs.docs) {
				if (shouldReplaceStatus(doc.bunny?.status, state)) {
					await payload.db.updateOne({
						collection: slug,
						id: doc.id,
						data: { bunny, ...(doc.updatedAt ? { updatedAt: doc.updatedAt } : {}) },
						req,
						returning: false,
					})
				}
			}
			if (!payload.collections[slug]?.config.versions) {
				continue
			}
			const versions = await payload.db.findVersions<WithBunny>({
				collection: slug,
				where: { 'version.bunny.videoId': { equals: videoId } },
				limit: MAX_ROWS,
				pagination: false,
				req,
			})
			found += versions.docs.length
			for (const row of versions.docs) {
				if (shouldReplaceStatus(row.version?.bunny?.status, state)) {
					await payload.db.updateVersion({
						collection: slug,
						id: row.id,
						versionData: { ...row, version: { ...row.version, bunny } },
						req,
						returning: false,
					})
				}
			}
		}
	}
	return found
}
