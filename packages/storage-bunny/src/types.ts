import type { CollectionConfig, PayloadRequest, UploadCollectionSlug } from 'payload'

import type { TranslationsOption } from './translations'

/** Bunny Storage regions. `de` (Falkenstein) is the main region. */
export type StorageRegion =
	| 'de'
	| 'uk'
	| 'se'
	| 'ny'
	| 'la'
	| 'sg'
	| 'syd'
	| 'br'
	| 'jh'
	| 'cz'
	| 'es'
	| 'mi'
	| 'wa'
	| 'hk'
	| 'jp'

/** One Bunny storage zone and the pull zone that serves it. */
export type BunnyZoneOptions = {
	/** Storage zone name. */
	zoneName: string
	/** Storage zone password (Access > API / HTTP > Password), not the read-only password or the account API key. */
	apiKey: string
	/** Pull zone hostname, such as `my-zone.b-cdn.net`. A protocol and trailing slash are stripped. */
	hostname: string
	/** Storage region of the zone. @default 'de' */
	region?: StorageRegion
	/** The pull zone's token authentication key. Required by `signedUrls`. */
	tokenSecurityKey?: string
}

export type SignedUrlsOptions = {
	/** Lifetime of a signed URL in seconds. @default 7200 */
	expiresIn?: number
	/**
	 * Decide per file whether Payload's file route redirects to a signed URL. Every file is signed
	 * when omitted. URLs stored for a `disablePayloadAccessControl` collection are always signed,
	 * since they are built without a request.
	 */
	shouldUseSignedURL?: (args: {
		collection: CollectionConfig
		filename: string
		req: PayloadRequest
	}) => boolean | Promise<boolean>
}

export type UrlTransform = (args: {
	url: string
	collection: CollectionConfig
	data: Record<string, unknown>
	filename: string
}) => string

export type BunnyCollectionOptions = {
	/** Folder inside the zone for this collection's files. */
	prefix?: string
	/** Point `url` straight at the CDN instead of Payload's file route. */
	disablePayloadAccessControl?: true
	/** Sign CDN URLs with the pull zone's token authentication key. */
	signedUrls?: boolean | SignedUrlsOptions
	/** Purge a file's CDN URL after it is overwritten or deleted. Needs `accountApiKey`. */
	purge?: boolean
	/** Use this image size's CDN URL as the admin thumbnail. */
	thumbnail?: { sizeName: string } | false
	/** Rewrite each generated file URL, for example to add a cache-busting query. */
	urlTransform?: UrlTransform
}

export type BunnyStorageOptions = {
	storage: BunnyZoneOptions
	/** Account API key. Only needed for `purge`; it grants access to the whole account. */
	accountApiKey?: string
	/** Upload collections this adapter stores, keyed by slug. */
	collections: Partial<Record<UploadCollectionSlug, true | BunnyCollectionOptions>>
	/**
	 * Keep the collections' storage schema but store nothing in Bunny. Useful for
	 * opting out per environment without removing the adapter.
	 */
	disabled?: boolean
	/**
	 * Per-locale overrides for this plugin's UI strings, keyed by the typed
	 * translation keys exported from `@10x-media/storage-bunny/i18n`. Values win
	 * over the built-in locales key-by-key; locales the plugin does not ship are
	 * added whole. App-level `i18n.translations` still wins over both.
	 */
	translations?: TranslationsOption
}
