import type { Payload, PayloadRequest, UploadCollectionSlug } from 'payload'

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

type VideoArgs = {
	payload: Payload
	registry: Registry | undefined
	libraryId: number
	videoId: string
	req?: Partial<PayloadRequest>
}

type WithBunny = {
	id: number | string
	updatedAt?: string
	bunny?: { status?: unknown } | null
}

type VideoRow =
	| { slug: UploadCollectionSlug; kind: 'doc'; row: WithBunny }
	| { slug: UploadCollectionSlug; kind: 'version'; row: WithBunny & { version: WithBunny } }

/** Every document and version that records a video, in the Stream collections of its library. */
const videoRows = async ({
	payload,
	registry,
	libraryId,
	videoId,
	req,
}: VideoArgs): Promise<VideoRow[]> => {
	const rows: VideoRow[] = []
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
			rows.push(...docs.docs.map((row) => ({ slug, kind: 'doc' as const, row })))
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
			rows.push(
				...versions.docs.map((row) => ({
					slug,
					kind: 'version' as const,
					row: row as WithBunny & { version: WithBunny },
				}))
			)
		}
	}
	return rows
}

/** Whether any document or version still records the video. */
export const isVideoRecorded = async (args: VideoArgs): Promise<boolean> =>
	(await videoRows(args)).length > 0

/**
 * Writes a video's status to every document and version that records it, in each Stream collection
 * served by the library. It writes through the database adapter and passes `updatedAt` back
 * unchanged, so hooks, new versions and the edit time stay untouched: a status change is not an
 * edit. Answers how many rows record the video, changed or not.
 */
export const writeVideoStatus = async ({
	state,
	...args
}: VideoArgs & { state: VideoState }): Promise<number> => {
	const { payload, videoId, req } = args
	const bunny = { videoId, status: state }
	const rows = await videoRows(args)
	for (const entry of rows) {
		if (entry.kind === 'doc') {
			if (shouldReplaceStatus(entry.row.bunny?.status, state)) {
				await payload.db.updateOne({
					collection: entry.slug,
					id: entry.row.id,
					data: { bunny, ...(entry.row.updatedAt ? { updatedAt: entry.row.updatedAt } : {}) },
					req,
					returning: false,
				})
			}
			continue
		}
		if (shouldReplaceStatus(entry.row.version?.bunny?.status, state)) {
			await payload.db.updateVersion({
				collection: entry.slug,
				id: entry.row.id,
				versionData: { ...entry.row, version: { ...entry.row.version, bunny } },
				req,
				returning: false,
			})
		}
	}
	return rows.length
}
