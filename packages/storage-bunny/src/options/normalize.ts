import type { Config } from 'payload'
import { S3_REGIONS } from '../bunny/s3Api'

import type {
	BunnyCollectionOptions,
	BunnyStorageOptions,
	BunnyStreamOptions,
	BunnyZoneOptions,
	SignedUrlsOptions,
	UrlTransform,
} from '../types'
import { configError } from './errors'

export const DEFAULT_SIGNED_URL_EXPIRES_IN = 7200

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
}

export type NormalizedCollection = {
	slug: string
	prefix?: string
	disablePayloadAccessControl: boolean
	signedUrls:
		| false
		| { expiresIn: number; shouldUseSignedURL?: SignedUrlsOptions['shouldUseSignedURL'] }
	purge: boolean
	thumbnail: false | { sizeName: string }
	urlTransform?: UrlTransform
	stream: false | { mimeTypes: string[]; statusSync: boolean; preview: boolean }
	clientUploads: boolean
}

export type NormalizedInstance = {
	zone: NormalizedZone
	library?: NormalizedLibrary
	accountApiKey?: string
	tasksQueue: string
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

const normalizeZone = (storage: BunnyZoneOptions | undefined): NormalizedZone => {
	const region = storage?.region ?? 'de'
	const s3 = storage?.s3 === true
	if (s3 && !S3_REGIONS.includes(region)) {
		throw configError(
			`storage.s3 is not available in region "${region}"; Bunny offers S3 in ${S3_REGIONS.join(', ')}`
		)
	}
	return {
		zoneName: required(storage?.zoneName, 'storage.zoneName'),
		apiKey: required(storage?.apiKey, 'storage.apiKey'),
		hostname: bareHostname(required(storage?.hostname, 'storage.hostname')),
		region,
		s3,
		...(storage?.tokenSecurityKey ? { tokenSecurityKey: storage.tokenSecurityKey } : {}),
	}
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
	return {
		mimeTypes: options.mimeTypes?.length ? [...options.mimeTypes] : [...DEFAULT_STREAM_MIME_TYPES],
		statusSync: options.statusSync === true,
		preview: options.preview !== false,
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
		slug,
		...(opts.prefix ? { prefix: opts.prefix } : {}),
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
	return { ...base, tasksQueue: options.tasks?.queue ?? 'default', collections }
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
		if (instance.collections.get(slug)?.stream && mimeTypes?.length) {
			throw configError(
				`collection "${slug}" streams videos, so it cannot set upload.mimeTypes: Payload would download each video in full to check it. Use stream.mimeTypes to pick what goes to Stream.`
			)
		}
	}
}
