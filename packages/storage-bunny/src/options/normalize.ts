import type { Config, UploadCollectionSlug } from 'payload'

import type {
	BunnyCollectionOptions,
	BunnyStorageOptions,
	BunnyStreamOptions,
	BunnyTasksOptions,
	BunnyZoneOptions,
	PrefixResolver,
	SignedUrlsOptions,
	UrlTransform,
} from '../types'
import { configError } from './errors'

export const DEFAULT_SIGNED_URL_EXPIRES_IN = 7200
const DEFAULT_STORAGE_UPLOAD_TIMEOUT = 10 * 60 * 1000
const DEFAULT_STREAM_UPLOAD_TIMEOUT = 30 * 60 * 1000
const DEFAULT_STATUS_SYNC_MAX_AGE = 7 * 24 * 60 * 60

export type NormalizedZone = Required<Omit<BunnyZoneOptions, 'tokenSecurityKey'>> & {
	tokenSecurityKey?: string
}

/** A Bunny Stream library and the pull zone that serves it. */
export type NormalizedLibrary = {
	libraryId: number
	apiKey: string
	hostname: string
	tokenSecurityKey?: string
	webhookSecret?: string
	thumbnailTime?: number
	uploadTimeout: number
}

export type NormalizedCollection = {
	/** Typed as an upload slug so calls typecheck against an app's generated collection slugs. */
	slug: UploadCollectionSlug
	/** A fixed folder for every file of the collection. */
	prefix?: string
	/** Picks a new document's folder instead. */
	resolvePrefix?: PrefixResolver
	disablePayloadAccessControl: boolean
	signedUrls:
		| false
		| { expiresIn: number; shouldUseSignedURL?: SignedUrlsOptions['shouldUseSignedURL'] }
	purge: boolean
	thumbnail: false | { sizeName: string }
	urlTransform?: UrlTransform
	stream:
		| false
		| { mimeTypes: string[]; statusSync: boolean; preview: boolean; thumbnailTime?: number }
	clientUploads: boolean
}

export type NormalizedTasks = {
	queue: string
	cleanup: { schedule: string; maxAge: number }
	statusSync: { schedule: string; maxAge: number }
}

export type NormalizedInstance = {
	zone: NormalizedZone
	library?: NormalizedLibrary
	accountApiKey?: string
	tasks: NormalizedTasks
	collections: Map<string, NormalizedCollection>
}

const DEFAULT_STREAM_MIME_TYPES = ['video/*', 'audio/*']

/** How long a signed Stream URL lasts: the collection's `signedUrls.expiresIn`, or two hours. */
export const streamExpiresIn = (collection: NormalizedCollection): number =>
	collection.signedUrls ? collection.signedUrls.expiresIn : DEFAULT_SIGNED_URL_EXPIRES_IN

const required = (value: string | undefined, path: string): string => {
	const trimmed = value?.trim()
	if (!trimmed) {
		throw configError(`${path} is required`)
	}
	return trimmed
}

const bareHostname = (hostname: string): string =>
	hostname.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')

const positiveInteger = (value: number | undefined, fallback: number, path: string): number => {
	if (value === undefined) {
		return fallback
	}
	if (!Number.isSafeInteger(value) || value <= 0) {
		throw configError(`${path} must be a positive whole number`)
	}
	return value
}

const normalizeZone = (storage: BunnyZoneOptions | undefined): NormalizedZone => ({
	zoneName: required(storage?.zoneName, 'storage.zoneName'),
	apiKey: required(storage?.apiKey, 'storage.apiKey'),
	hostname: bareHostname(required(storage?.hostname, 'storage.hostname')),
	region: storage?.region ?? 'de',
	s3: storage?.s3 === true,
	uploadTimeout: positiveInteger(
		storage?.uploadTimeout,
		DEFAULT_STORAGE_UPLOAD_TIMEOUT,
		'storage.uploadTimeout'
	),
	...(storage?.tokenSecurityKey ? { tokenSecurityKey: storage.tokenSecurityKey } : {}),
})

const schedule = (value: string | undefined, fallback: string, path: string): string =>
	value === undefined ? fallback : required(value, path)

const normalizeTasks = (tasks: BunnyTasksOptions | undefined): NormalizedTasks => {
	const maxAge = tasks?.cleanup?.maxAge ?? 48 * 60 * 60
	if (!Number.isSafeInteger(maxAge) || maxAge <= 0) {
		throw configError('tasks.cleanup.maxAge must be a positive whole number of seconds')
	}
	return {
		queue: tasks?.queue ?? 'default',
		cleanup: {
			schedule: schedule(tasks?.cleanup?.schedule, '0 3 * * *', 'tasks.cleanup.schedule'),
			maxAge,
		},
		statusSync: {
			schedule: schedule(tasks?.statusSync?.schedule, '*/5 * * * *', 'tasks.statusSync.schedule'),
			maxAge: positiveInteger(
				tasks?.statusSync?.maxAge,
				DEFAULT_STATUS_SYNC_MAX_AGE,
				'tasks.statusSync.maxAge'
			),
		},
	}
}

const thumbnailTimeOf = (value: number | undefined, path: string): { thumbnailTime?: number } => {
	if (value === undefined) {
		return {}
	}
	if (!Number.isSafeInteger(value) || value < 0) {
		throw configError(`${path} must be a whole number of milliseconds, zero or more`)
	}
	return { thumbnailTime: value }
}

const normalizeLibrary = (
	stream: BunnyStreamOptions | undefined
): NormalizedLibrary | undefined => {
	if (!stream) {
		return undefined
	}
	if (!Number.isSafeInteger(stream.libraryId) || stream.libraryId <= 0) {
		throw configError('stream.libraryId must be a positive integer')
	}
	return {
		libraryId: stream.libraryId,
		apiKey: required(stream.apiKey, 'stream.apiKey'),
		hostname: bareHostname(required(stream.hostname, 'stream.hostname')),
		...(stream.tokenSecurityKey ? { tokenSecurityKey: stream.tokenSecurityKey } : {}),
		...(stream.webhookSecret ? { webhookSecret: stream.webhookSecret } : {}),
		...thumbnailTimeOf(stream.thumbnailTime, 'stream.thumbnailTime'),
		uploadTimeout: positiveInteger(
			stream.uploadTimeout,
			DEFAULT_STREAM_UPLOAD_TIMEOUT,
			'stream.uploadTimeout'
		),
	}
}

const normalizeStream = (
	slug: string,
	opts: BunnyCollectionOptions,
	library: NormalizedLibrary | undefined
): NormalizedCollection['stream'] => {
	if (!opts.stream) {
		return false
	}
	if (!library) {
		throw configError(`collections.${slug}.stream needs stream (a Bunny Stream library)`)
	}
	if (!opts.disablePayloadAccessControl && !library.tokenSecurityKey) {
		throw configError(
			`collections.${slug}.stream needs stream.tokenSecurityKey, or videos stay public at their CDN URL`
		)
	}
	const options = opts.stream === true ? {} : opts.stream
	const thumbnailTime =
		thumbnailTimeOf(options.thumbnailTime, `collections.${slug}.stream.thumbnailTime`)
			.thumbnailTime ?? library.thumbnailTime
	return {
		mimeTypes: options.mimeTypes?.length ? [...options.mimeTypes] : [...DEFAULT_STREAM_MIME_TYPES],
		statusSync: options.statusSync === true,
		preview: options.preview !== false,
		...(thumbnailTime === undefined ? {} : { thumbnailTime }),
	}
}

const normalizeSignedUrls = (
	slug: string,
	signedUrls: BunnyCollectionOptions['signedUrls'],
	zone: NormalizedZone
): NormalizedCollection['signedUrls'] => {
	if (!signedUrls) {
		return false
	}
	if (!zone.tokenSecurityKey) {
		throw configError(`collections.${slug}.signedUrls needs storage.tokenSecurityKey`)
	}
	const options = signedUrls === true ? {} : signedUrls
	return {
		expiresIn: options.expiresIn ?? DEFAULT_SIGNED_URL_EXPIRES_IN,
		...(options.shouldUseSignedURL ? { shouldUseSignedURL: options.shouldUseSignedURL } : {}),
	}
}

const normalizeCollection = (
	slug: string,
	options: true | BunnyCollectionOptions,
	{ zone, accountApiKey, library }: Pick<NormalizedInstance, 'zone' | 'accountApiKey' | 'library'>
): NormalizedCollection => {
	const opts: BunnyCollectionOptions = options === true ? {} : options
	if (opts.purge && !accountApiKey) {
		throw configError(`collections.${slug}.purge needs accountApiKey`)
	}
	if (opts.clientUploads && !opts.stream && !zone.s3) {
		throw configError(
			`collections.${slug}.clientUploads needs storage.s3 (a zone created with S3 compatibility) or stream`
		)
	}
	return {
		slug: slug as UploadCollectionSlug,
		...(typeof opts.prefix === 'function'
			? { resolvePrefix: opts.prefix }
			: opts.prefix
				? { prefix: opts.prefix }
				: {}),
		disablePayloadAccessControl: opts.disablePayloadAccessControl === true,
		signedUrls: normalizeSignedUrls(slug, opts.signedUrls, zone),
		purge: opts.purge === true,
		thumbnail: opts.thumbnail ? { sizeName: opts.thumbnail.sizeName } : false,
		...(opts.urlTransform ? { urlTransform: opts.urlTransform } : {}),
		stream: normalizeStream(slug, opts, library),
		clientUploads: opts.clientUploads === true,
	}
}

/** Validates the options and fills defaults. Throws a prefixed config error on bad input. */
export const normalizeOptions = (options: BunnyStorageOptions): NormalizedInstance => {
	const library = normalizeLibrary(options.stream)
	const base: Pick<NormalizedInstance, 'zone' | 'accountApiKey' | 'library'> = {
		zone: normalizeZone(options.storage),
		...(library ? { library } : {}),
		...(options.accountApiKey ? { accountApiKey: options.accountApiKey } : {}),
	}
	const collections = new Map<string, NormalizedCollection>()
	for (const [slug, collection] of Object.entries(options.collections)) {
		if (collection) {
			collections.set(slug, normalizeCollection(slug, collection, base))
		}
	}
	return { ...base, tasks: normalizeTasks(options.tasks), collections }
}

/** Throws when a configured collection is missing from the config or is not an upload collection. */
export const assertCollectionsExist = (instance: NormalizedInstance, config: Config): void => {
	for (const slug of instance.collections.keys()) {
		const collection = config.collections?.find((candidate) => candidate.slug === slug)
		if (!collection) {
			throw configError(`collection "${slug}" does not exist`)
		}
		if (!collection.upload) {
			throw configError(`collection "${slug}" is not an upload collection`)
		}
		const mimeTypes =
			typeof collection.upload === 'object' ? collection.upload.mimeTypes : undefined
		const options = instance.collections.get(slug)
		if (options?.stream && options.clientUploads && mimeTypes?.length) {
			throw configError(
				`collection "${slug}" uploads videos from the browser, so it cannot set upload.mimeTypes: Payload would download each video in full to check it. Drop upload.mimeTypes, or clientUploads.`
			)
		}
	}
}
