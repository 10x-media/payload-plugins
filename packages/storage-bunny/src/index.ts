import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import type { CollectionOptions } from '@payloadcms/plugin-cloud-storage/types'
import type { CollectionConfig, Config, Endpoint, StorageAdapter } from 'payload'

import { createBunnyAdapter } from './adapter/createAdapter'
import { buildCdnUrl } from './adapter/generateURL'
import { assignResolvedPrefix } from './adapter/resolvePrefix'
import { createStorageApi } from './bunny/storageApi'
import {
	assertCollectionsExist,
	type NormalizedCollection,
	type NormalizedInstance,
	normalizeOptions,
	streamExpiresIn,
} from './options/normalize'
import { registerTranslations } from './plugin/registerTranslations'
import { REGISTRY_KEY, type Registry, registerInstance } from './registry'
import { videoIdOf } from './shared/videoId'
import { objectFolderOf } from './stream/adopt'
import { bunnyField } from './stream/fields'
import { assignUploadedVideo } from './stream/hooks'
import { resumeHandler } from './stream/resume'
import { SESSIONS_SLUG, sessionsCollection } from './stream/sessions'
import { STATUS_PATH, statusHandler } from './stream/statusEndpoint'
import { CLEANUP_TASK, streamTasks, tasksInForce } from './stream/tasks'
import { RESUME_PATH } from './stream/uploadDispatch'
import { streamFileUrl } from './stream/urls'
import { WEBHOOK_PATH, webhookHandler } from './stream/webhook'
import type { BunnyStorageOptions } from './types'

/** Collection options with no adapter, so a disabled instance keeps the same schema. */
const withoutAdapter = (options: BunnyStorageOptions): Record<string, CollectionOptions> => {
	const collections: Record<string, CollectionOptions> = {}
	for (const [slug, collection] of Object.entries(options.collections)) {
		const prefix = collection === true ? undefined : collection?.prefix
		collections[slug] = {
			adapter: null,
			...(typeof prefix === 'string' && prefix ? { prefix } : {}),
		}
	}
	return collections
}

const withAdapter = (instance: NormalizedInstance): Record<string, CollectionOptions> => {
	const api = createStorageApi(instance.zone)
	const collections: Record<string, CollectionOptions> = {}
	for (const collection of instance.collections.values()) {
		collections[collection.slug] = {
			adapter: createBunnyAdapter({ instance, collection, api }),
			...(collection.prefix ? { prefix: collection.prefix } : {}),
			...(collection.disablePayloadAccessControl ? { disablePayloadAccessControl: true } : {}),
		}
	}
	return collections
}

const hasMimeType = (doc: Record<string, unknown>, type: 'image' | 'video'): boolean =>
	typeof doc.mimeType === 'string' && doc.mimeType.startsWith(`${type}/`)

/**
 * Thumbnail from the configured variant, falling back to the original when it is an image. Any
 * other file gets `null`, so the admin shows its file type icon instead of loading a PDF or an
 * archive as an image. For a collection the CDN serves directly the URL is built on each read, as
 * `url` is, so a signed thumbnail does not expire and a changed hostname or `urlTransform` reaches
 * it. Payload's `thumbnailURL` hook runs beside the hooks that rebuild `url`, so the stored URL
 * would be the one written at upload.
 */
const adminThumbnailFor =
	({
		instance,
		collection,
		collectionConfig,
		sizeName,
	}: {
		instance: NormalizedInstance
		collection: NormalizedCollection
		collectionConfig: CollectionConfig
		sizeName: string
	}) =>
	({ doc }: { doc: Record<string, unknown> }): null | string => {
		const variants = doc.variants as Record<string, Record<string, unknown> | undefined> | undefined
		const variant = variants?.[sizeName]
		const entry =
			typeof variant?.filename === 'string' ? variant : hasMimeType(doc, 'image') ? doc : undefined
		if (!entry) {
			return null
		}
		if (collection.disablePayloadAccessControl && typeof entry.filename === 'string') {
			return buildCdnUrl({
				instance,
				collection,
				collectionConfig,
				data: doc,
				filename: entry.filename,
				prefix: objectFolderOf(entry, doc),
				now: Date.now(),
			})
		}
		const url = entry.url
		return typeof url === 'string' ? url : null
	}

type AdminThumbnail = (args: { doc: Record<string, unknown> }) => null | string

/**
 * A Stream video's thumbnail is Bunny's `thumbnail.jpg`, signed when the library uses token
 * authentication. Payload builds `thumbnailURL` only for a reader who passed read access, so an
 * access-controlled collection needs no redirect here: the signed URL reaches the same readers the
 * playlist redirect does. Audio gets no Stream thumbnail, since Bunny answers with a generic
 * glyph for it. Other files keep the configured thumbnail, or their own URL when they are images.
 */
const streamThumbnailFor =
	(
		instance: NormalizedInstance,
		collection: NormalizedCollection,
		fallback: AdminThumbnail | undefined
	): AdminThumbnail =>
	({ doc }) => {
		const videoId = videoIdOf(doc)
		if (videoId && instance.library && hasMimeType(doc, 'video')) {
			return streamFileUrl({
				library: instance.library,
				videoId,
				file: 'thumbnail',
				expiresIn: streamExpiresIn(collection),
				now: Date.now(),
			})
		}
		if (fallback) {
			return fallback({ doc })
		}
		return hasMimeType(doc, 'image') && typeof doc.url === 'string' ? doc.url : null
	}

const adminThumbnailOf = (
	instance: NormalizedInstance,
	options: NormalizedCollection,
	collection: CollectionConfig
): AdminThumbnail | undefined => {
	const configured = options.thumbnail
		? adminThumbnailFor({
				instance,
				collection: options,
				collectionConfig: collection,
				sizeName: options.thumbnail.sizeName,
			})
		: undefined
	return options.stream ? streamThumbnailFor(instance, options, configured) : configured
}

const STREAM_PREVIEW_PATH = '@10x-media/storage-bunny/client#BunnyStreamPreview'

type UploadOptions = Exclude<NonNullable<CollectionConfig['upload']>, boolean>

/**
 * Plays a Stream collection's videos in the admin's file preview, for the MIME types it sends to
 * Stream. A collection that sets its own `filePreview` keeps it.
 */
const withStreamPreview = (upload: UploadOptions, options: NormalizedCollection): UploadOptions => {
	if (
		options.stream === false ||
		!options.stream.preview ||
		upload.admin?.components?.filePreview
	) {
		return upload
	}
	const filePreview = Object.fromEntries(
		options.stream.mimeTypes.map((mimeType) => [mimeType, STREAM_PREVIEW_PATH])
	)
	return {
		...upload,
		admin: { ...upload.admin, components: { ...upload.admin?.components, filePreview } },
	}
}

/**
 * Whether the admin shows the collection's files through signed CDN URLs. Payload's cache tags
 * append the document's `updatedAt` as a query parameter, which the signature does not cover, so
 * Bunny refuses such a URL. A signed URL changes on every read anyway.
 */
const signsCdnUrls = (instance: NormalizedInstance, options: NormalizedCollection): boolean =>
	(options.stream !== false && Boolean(instance.library?.tokenSecurityKey)) ||
	(Boolean(options.signedUrls) && Boolean(options.disablePayloadAccessControl))

/**
 * Turns off local storage on the instance's collections, wires their admin thumbnails and gives
 * Stream collections the group that records their video.
 */
const prepareCollections = (config: Config, instance: NormalizedInstance): Config => ({
	...config,
	collections: (config.collections ?? []).map((collection) => {
		const options = instance.collections.get(collection.slug)
		if (!options) {
			return collection
		}
		const adminThumbnail = adminThumbnailOf(instance, options, collection)
		const beforeChange = [
			...(options.resolvePrefix ? [assignResolvedPrefix(options)] : []),
			...(options.stream && instance.library ? [assignUploadedVideo(instance.library)] : []),
		]
		return {
			...collection,
			fields: options.stream ? [...collection.fields, bunnyField()] : collection.fields,
			...(beforeChange.length > 0
				? {
						hooks: {
							...collection.hooks,
							beforeChange: [...(collection.hooks?.beforeChange ?? []), ...beforeChange],
						},
					}
				: {}),
			upload: withStreamPreview(
				{
					...(typeof collection.upload === 'object' ? collection.upload : {}),
					disableLocalStorage: true,
					...(adminThumbnail ? { adminThumbnail } : {}),
					...(signsCdnUrls(instance, options) &&
					(typeof collection.upload !== 'object' || collection.upload.cacheTags === undefined)
						? { cacheTags: false }
						: {}),
				},
				options
			),
		}
	}),
})

/**
 * Registers what Stream libraries share, once per config: the upload sessions collection, the
 * cleanup task, and the status sync task when a collection asks for it. The tasks run with the
 * settings of the first instance that has a library.
 */
const withStreamJobs = (config: Config, instance: NormalizedInstance): Config => {
	if (!instance.library) {
		return config
	}
	const tasks = config.jobs?.tasks ?? []
	const hasTask = (slug: string) => tasks.some((task) => task.slug === slug)
	const wantsSync = [...instance.collections.values()].some(
		(collection) => collection.stream !== false && collection.stream.statusSync
	)
	const settings = tasksInForce(config.custom?.[REGISTRY_KEY] as Registry | undefined)
	const added = streamTasks({ tasks: settings ?? instance.tasks, statusSync: wantsSync }).filter(
		(task) => !hasTask(task.slug)
	)
	const hasSessions = config.collections?.some((collection) => collection.slug === SESSIONS_SLUG)
	return {
		...config,
		collections: hasSessions
			? config.collections
			: [...(config.collections ?? []), sessionsCollection()],
		jobs: { ...config.jobs, tasks: [...tasks, ...added] },
		onInit: hasTask(CLEANUP_TASK) ? config.onInit : warnOnInit(config.onInit),
	}
}

type AutoRun = { allQueues?: boolean; queue?: string }

/** Logs once at startup what could leave Stream statuses or abandoned uploads unattended. */
const warnOnInit =
	(previous: Config['onInit']): NonNullable<Config['onInit']> =>
	async (payload) => {
		await previous?.(payload)
		const registry = payload.config.custom?.[REGISTRY_KEY] as Registry | undefined
		const prefix = '[@10x-media/storage-bunny]'
		for (const instance of registry?.instances ?? []) {
			for (const collection of instance.collections.values()) {
				if (
					collection.stream &&
					!collection.stream.statusSync &&
					!instance.library?.webhookSecret
				) {
					payload.logger.warn(
						`${prefix} collection "${collection.slug}" has neither a status webhook (stream.webhookSecret) nor stream.statusSync, so its videos stay "processing" until someone opens them in the admin`
					)
				}
			}
		}
		const queue = payload.config.jobs?.tasks?.find((task) => task.slug === CLEANUP_TASK)
			?.schedule?.[0]?.queue
		const autoRun = payload.config.jobs?.autoRun
		if (queue && Array.isArray(autoRun)) {
			const runs = (autoRun as AutoRun[]).some((entry) => entry.allQueues || entry.queue === queue)
			if (!runs) {
				payload.logger.warn(
					`${prefix} jobs queue "${queue}" is not in jobs.autoRun; run a worker for it, or abandoned Stream uploads are never cleaned up`
				)
			}
		}
		if (queue && !autoRun) {
			payload.logger.warn(
				`${prefix} no jobs.autoRun is configured; run a worker for queue "${queue}", or abandoned Stream uploads are never cleaned up`
			)
		}
	}

/**
 * Registers the Stream endpoints once: the status check the admin preview polls and the resume of
 * a browser upload, for the first instance with a library, and the status webhook, for the first
 * instance whose library signs it.
 */
const withStreamEndpoints = (config: Config, instance: NormalizedInstance): Config => {
	const has = (path: string) => config.endpoints?.some((endpoint) => endpoint.path === path)
	const added: Endpoint[] = []
	if (instance.library && !has(STATUS_PATH)) {
		added.push({ path: STATUS_PATH, method: 'get', handler: statusHandler })
	}
	if (instance.library && !has(RESUME_PATH)) {
		added.push({ path: RESUME_PATH, method: 'post', handler: resumeHandler })
	}
	if (instance.library?.webhookSecret && !has(WEBHOOK_PATH)) {
		added.push({ path: WEBHOOK_PATH, method: 'post', handler: webhookHandler })
	}
	return added.length ? { ...config, endpoints: [...(config.endpoints ?? []), ...added] } : config
}

/**
 * Bunny.net storage adapter for Payload 4, passed to `storage: [...]`. One call serves one
 * storage zone; add another call for another zone.
 *
 * A storage adapter rather than a `definePlugin` factory: Payload initializes
 * `storage` entries before plugins, and `definePlugin` indexes plugins by slug,
 * so a second instance (a second zone) would replace the first.
 */
export const bunnyStorage = (options: BunnyStorageOptions): StorageAdapter => ({
	name: 'bunny',
	collections: Object.keys(options.collections),
	init: (incomingConfig: Config): Config => {
		registerTranslations(incomingConfig, options.translations)
		if (options.disabled) {
			return cloudStoragePlugin({ collections: withoutAdapter(options), enabled: false })(
				incomingConfig
			)
		}
		const instance = normalizeOptions(options)
		assertCollectionsExist(instance, incomingConfig)
		const { config } = registerInstance(incomingConfig, instance)
		return cloudStoragePlugin({ collections: withAdapter(instance) })(
			withStreamJobs(withStreamEndpoints(prepareCollections(config, instance), instance), instance)
		)
	},
})

export { type CreateStreamPointerArgs, createStreamPointer } from './stream/adopt'
export type {
	BunnyCollectionOptions,
	BunnyStorageOptions,
	BunnyStreamOptions,
	BunnyZoneOptions,
	PrefixResolver,
	SignedUrlsOptions,
	StorageRegion,
	StreamCollectionOptions,
	UrlTransform,
} from './types'
