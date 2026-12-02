import type { Config } from 'payload'

import type {
	BunnyCollectionOptions,
	BunnyStorageOptions,
	BunnyZoneOptions,
	SignedUrlsOptions,
	UrlTransform,
} from '../types'
import { configError } from './errors'

const DEFAULT_SIGNED_URL_EXPIRES_IN = 7200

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
}

export type NormalizedInstance = {
	zone: NormalizedZone
	accountApiKey?: string
	collections: Map<string, NormalizedCollection>
}

const required = (value: string | undefined, path: string): string => {
	const trimmed = value?.trim()
	if (!trimmed) {
		throw configError(`${path} is required`)
	}
	return trimmed
}

const bareHostname = (hostname: string): string =>
	hostname.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')

const normalizeZone = (storage: BunnyZoneOptions | undefined): NormalizedZone => ({
	zoneName: required(storage?.zoneName, 'storage.zoneName'),
	apiKey: required(storage?.apiKey, 'storage.apiKey'),
	hostname: bareHostname(required(storage?.hostname, 'storage.hostname')),
	region: storage?.region ?? 'de',
	...(storage?.tokenSecurityKey ? { tokenSecurityKey: storage.tokenSecurityKey } : {}),
})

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
	{ zone, accountApiKey }: Pick<NormalizedInstance, 'zone' | 'accountApiKey'>
): NormalizedCollection => {
	const opts: BunnyCollectionOptions = options === true ? {} : options
	if (opts.purge && !accountApiKey) {
		throw configError(`collections.${slug}.purge needs accountApiKey`)
	}
	return {
		slug,
		...(opts.prefix ? { prefix: opts.prefix } : {}),
		disablePayloadAccessControl: opts.disablePayloadAccessControl === true,
		signedUrls: normalizeSignedUrls(slug, opts.signedUrls, zone),
		purge: opts.purge === true,
		thumbnail: opts.thumbnail ? { sizeName: opts.thumbnail.sizeName } : false,
		...(opts.urlTransform ? { urlTransform: opts.urlTransform } : {}),
	}
}

/** Validates the options and fills defaults. Throws a prefixed config error on bad input. */
export const normalizeOptions = (options: BunnyStorageOptions): NormalizedInstance => {
	const base: Pick<NormalizedInstance, 'zone' | 'accountApiKey'> = {
		zone: normalizeZone(options.storage),
		...(options.accountApiKey ? { accountApiKey: options.accountApiKey } : {}),
	}
	const collections = new Map<string, NormalizedCollection>()
	for (const [slug, collection] of Object.entries(options.collections)) {
		if (collection) {
			collections.set(slug, normalizeCollection(slug, collection, base))
		}
	}
	return { ...base, collections }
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
	}
}
