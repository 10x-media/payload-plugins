import type { Payload, TaskConfig } from 'payload'

import { BunnyApiError } from '../bunny/errors'
import { createStorageApi } from '../bunny/storageApi'
import { createStreamApi, videoStateOf } from '../bunny/streamApi'
import type { NormalizedTasks } from '../options/normalize'
import { REGISTRY_KEY, type Registry } from '../registry'
import { createPointers } from './pointers'
import { SESSIONS_SLUG, type UploadSession } from './sessions'
import { isVideoRecorded, writeVideoStatus } from './status'
import { videoIdOf } from './urls'

export const STATUS_SYNC_TASK = 'bunnyStorageStatusSync'
export const CLEANUP_TASK = 'bunnyStorageCleanup'

const BATCH = 50

const registryOf = (payload: Payload): Registry | undefined =>
	payload.config.custom?.[REGISTRY_KEY] as Registry | undefined

type SyncResult = { checked: number; stoppedByRateLimit: boolean }

/**
 * Asks Bunny about videos still processing, in collections with `stream.statusSync`, and records
 * the ones that finished or failed. It stops at the first 429 and picks up on the next run.
 */
export const syncStatuses = async (payload: Payload): Promise<SyncResult> => {
	const registry = registryOf(payload)
	let checked = 0
	for (const instance of registry?.instances ?? []) {
		const { library } = instance
		if (!library) {
			continue
		}
		const api = createStreamApi(library)
		const videoIds = new Set<string>()
		for (const collection of instance.collections.values()) {
			if (collection.stream === false || !collection.stream.statusSync) {
				continue
			}
			const where = { 'bunny.status': { equals: 'processing' } }
			const docs = await payload.db.find({
				collection: collection.slug,
				where,
				limit: BATCH,
				pagination: false,
			})
			for (const doc of docs.docs) {
				const id = videoIdOf(doc)
				if (id) {
					videoIds.add(id)
				}
			}
			if (payload.collections[collection.slug]?.config.versions) {
				const versions = await payload.db.findVersions({
					collection: collection.slug,
					where: { 'version.bunny.status': { equals: 'processing' } },
					limit: BATCH,
					pagination: false,
				})
				for (const row of versions.docs) {
					const id = videoIdOf(row.version)
					if (id) {
						videoIds.add(id)
					}
				}
			}
		}
		for (const videoId of videoIds) {
			let video: Awaited<ReturnType<typeof api.getVideo>>
			try {
				video = await api.getVideo(videoId)
			} catch (error) {
				if (error instanceof BunnyApiError && error.status === 429) {
					return { checked, stoppedByRateLimit: true }
				}
				payload.logger.error({ err: error, msg: '[@10x-media/storage-bunny] status sync failed' })
				continue
			}
			checked += 1
			const state = video ? videoStateOf(video.status) : 'failed'
			if (state !== 'processing') {
				await writeVideoStatus({
					payload,
					registry,
					libraryId: library.libraryId,
					videoId,
					state,
				})
			}
		}
	}
	return { checked, stoppedByRateLimit: false }
}

type CleanupResult = { removedVideos: number; closedSessions: number }

/**
 * Deletes the videos of browser uploads no document saved within `maxAge` seconds, and drops
 * sessions of libraries the config no longer has.
 */
export const cleanUpSessions = async (
	payload: Payload,
	{ maxAge, now = Date.now() }: { maxAge: number; now?: number }
): Promise<CleanupResult> => {
	const registry = registryOf(payload)
	const sessions = await payload.db.find<UploadSession>({
		collection: SESSIONS_SLUG,
		where: { createdAt: { less_than: new Date(now - maxAge * 1000).toISOString() } },
		limit: BATCH,
		pagination: false,
	})
	let removedVideos = 0
	for (const session of sessions.docs) {
		const instance = registry?.instances.find(
			(candidate) => candidate.library?.libraryId === session.libraryId
		)
		const library = instance?.library
		if (instance && library) {
			const args = { payload, registry, libraryId: library.libraryId, videoId: session.videoId }
			if (!(await isVideoRecorded(args))) {
				const pointers = createPointers(createStorageApi(instance.zone))
				const pointer = { libraryId: library.libraryId, videoId: session.videoId }
				const orphaned = (await pointers.read(session.key))
					? await pointers.release(session.key, pointer)
					: true
				if (orphaned) {
					await createStreamApi(library).deleteVideo(session.videoId)
					removedVideos += 1
				}
			}
		}
		await payload.db.deleteOne({ collection: SESSIONS_SLUG, where: { id: { equals: session.id } } })
	}
	return { removedVideos, closedSessions: sessions.docs.length }
}

/** The plugin's scheduled tasks, as the options set them. */
export const streamTasks = ({
	tasks,
	statusSync,
}: {
	tasks: NormalizedTasks
	statusSync: boolean
}): TaskConfig[] => [
	{
		slug: CLEANUP_TASK,
		label: 'Bunny Stream: clean up abandoned uploads',
		schedule: [{ cron: tasks.cleanup.schedule, queue: tasks.queue }],
		handler: async ({ req }) => ({
			output: await cleanUpSessions(req.payload, { maxAge: tasks.cleanup.maxAge }),
		}),
	},
	...(statusSync
		? [
				{
					slug: STATUS_SYNC_TASK,
					label: 'Bunny Stream: sync video status',
					schedule: [{ cron: tasks.statusSync.schedule, queue: tasks.queue }],
					handler: async ({ req }) => ({ output: await syncStatuses(req.payload) }),
				} satisfies TaskConfig,
			]
		: []),
]

/**
 * The task settings in force: the first instance with a Stream library registers the tasks, so
 * its settings are the ones they run with.
 */
export const tasksInForce = (registry: Registry | undefined): NormalizedTasks | undefined =>
	registry?.instances.find((instance) => instance.library)?.tasks

/** Milliseconds a browser upload has before cleanup may treat its video as abandoned. */
export const sessionLifetimeMs = (payload: Payload): number =>
	(tasksInForce(registryOf(payload))?.cleanup.maxAge ?? 48 * 60 * 60) * 1000
