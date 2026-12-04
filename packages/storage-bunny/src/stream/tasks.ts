import type { Payload, TaskConfig, UploadCollectionSlug } from 'payload'

import { BunnyApiError } from '../bunny/errors'
import { createStorageApi } from '../bunny/storageApi'
import { createStreamApi, videoStateOf } from '../bunny/streamApi'
import type { NormalizedTasks } from '../options/normalize'
import { REGISTRY_KEY, type Registry } from '../registry'
import { videoIdOf } from '../shared/videoId'
import { createPointers } from './pointers'
import { SESSIONS_SLUG, type UploadSession } from './sessions'
import { isVideoRecorded, writeVideoStatus } from './status'

export const STATUS_SYNC_TASK = 'bunnyStorageStatusSync'
export const CLEANUP_TASK = 'bunnyStorageCleanup'

const BATCH = 50

const registryOf = (payload: Payload): Registry | undefined =>
	payload.config.custom?.[REGISTRY_KEY] as Registry | undefined

type SyncResult = { checked: number; stoppedByRateLimit: boolean }

/** Every row a paged query answers, a batch at a time, until a page comes back short. */
const everyRow = async (
	find: (page: number) => Promise<{ docs: unknown[] }>
): Promise<unknown[]> => {
	const rows: unknown[] = []
	for (let page = 1; ; page++) {
		const { docs } = await find(page)
		rows.push(...docs)
		if (docs.length < BATCH) {
			return rows
		}
	}
}

/**
 * The videos still processing in one collection, its versions included, most recently saved
 * first. Rows last saved more than `maxAge` seconds ago are left out.
 */
const processingVideos = async (
	payload: Payload,
	slug: UploadCollectionSlug,
	since: string
): Promise<string[]> => {
	const docs = await everyRow((page) =>
		payload.db.find({
			collection: slug,
			where: {
				and: [{ 'bunny.status': { equals: 'processing' } }, { updatedAt: { greater_than: since } }],
			},
			sort: '-updatedAt',
			limit: BATCH,
			page,
			pagination: true,
		})
	)
	const versions = payload.collections[slug]?.config.versions
		? await everyRow((page) =>
				payload.db.findVersions({
					collection: slug,
					where: {
						and: [
							{ 'version.bunny.status': { equals: 'processing' } },
							{ updatedAt: { greater_than: since } },
						],
					},
					sort: '-updatedAt',
					limit: BATCH,
					page,
					pagination: true,
				})
			)
		: []
	return [
		...docs.map((doc) => videoIdOf(doc)),
		...versions.map((row) => videoIdOf((row as { version?: unknown }).version)),
	].filter((id): id is string => Boolean(id))
}

/**
 * Asks Bunny about every video still processing, in collections with `stream.statusSync`, and
 * records the ones that finished or failed. Videos last saved more than `maxAge` seconds ago are
 * skipped, so one Bunny never finishes stops costing a request. It stops at the first 429 and
 * picks up on the next run, newest videos first.
 */
export const syncStatuses = async (
	payload: Payload,
	{
		maxAge = tasksInForce(registryOf(payload))?.statusSync.maxAge ?? 7 * 24 * 60 * 60,
		now = Date.now(),
	}: { maxAge?: number; now?: number } = {}
): Promise<SyncResult> => {
	const registry = registryOf(payload)
	const since = new Date(now - maxAge * 1000).toISOString()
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
			for (const id of await processingVideos(payload, collection.slug, since)) {
				videoIds.add(id)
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

type CleanupResult = { removedVideos: number; closedSessions: number; failedSessions: number }

/**
 * Closes one stale session: deletes its video and pointer unless a document records the video.
 * Answers whether the video was deleted.
 */
const closeSession = async (payload: Payload, session: UploadSession): Promise<boolean> => {
	const registry = registryOf(payload)
	const instance = registry?.instances.find(
		(candidate) => candidate.library?.libraryId === session.libraryId
	)
	const library = instance?.library
	let removed = false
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
				removed = true
			}
		}
	}
	await payload.db.deleteOne({ collection: SESSIONS_SLUG, where: { id: { equals: session.id } } })
	return removed
}

/**
 * Deletes the videos of browser uploads no document saved within `maxAge` seconds, and drops
 * sessions of libraries the config no longer has. It works through every stale session, a batch
 * at a time; one that fails is logged and left for the next run, without holding up the rest.
 */
export const cleanUpSessions = async (
	payload: Payload,
	{ maxAge, now = Date.now() }: { maxAge: number; now?: number }
): Promise<CleanupResult> => {
	const stale = { createdAt: { less_than: new Date(now - maxAge * 1000).toISOString() } }
	const failed: UploadSession['id'][] = []
	let removedVideos = 0
	let closedSessions = 0
	for (;;) {
		const sessions = await payload.db.find<UploadSession>({
			collection: SESSIONS_SLUG,
			where: failed.length ? { and: [stale, { id: { not_in: failed } }] } : stale,
			sort: 'createdAt',
			limit: BATCH,
			pagination: false,
		})
		if (sessions.docs.length === 0) {
			return { removedVideos, closedSessions, failedSessions: failed.length }
		}
		for (const session of sessions.docs) {
			try {
				if (await closeSession(payload, session)) {
					removedVideos += 1
				}
				closedSessions += 1
			} catch (error) {
				failed.push(session.id)
				payload.logger.error({
					err: error,
					msg: `[@10x-media/storage-bunny] cleanup of video ${session.videoId} failed`,
				})
			}
		}
	}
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
