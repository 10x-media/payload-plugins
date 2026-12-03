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
	/**
	 * The zone was created with S3 compatibility, which Bunny only offers when a zone is created,
	 * and not in every region. Lets `clientUploads` send files from the browser straight to it.
	 */
	s3?: boolean
	/**
	 * Milliseconds one upload to the zone may take before the adapter gives up on it. Raise it when
	 * large files pass through your server on a slow link. @default 600000
	 */
	uploadTimeout?: number
}

/** A Bunny Stream library and the pull zone that serves its videos. */
export type BunnyStreamOptions = {
	/** The library's ID, shown on its API page. */
	libraryId: number
	/** The library's API key. */
	apiKey: string
	/** The library's CDN hostname, such as `vz-abc123.b-cdn.net`. */
	hostname: string
	/** The token authentication key of the library's pull zone. Signs playlist and thumbnail URLs. */
	tokenSecurityKey?: string
	/** The library's read-only API key. Turns on the status webhook, whose requests it signs. */
	webhookSecret?: string
	/**
	 * The moment of each new video, in milliseconds, that Bunny takes its poster frame from.
	 * A collection's `stream.thumbnailTime` wins. @default Bunny's own choice
	 */
	thumbnailTime?: number
	/**
	 * Milliseconds the upload of one video through your server may take before the adapter gives up
	 * on it. Browser uploads over TUS are not timed. @default 1800000
	 */
	uploadTimeout?: number
}

/** Which files of a collection go to Bunny Stream, and how their status is kept. */
export type StreamCollectionOptions = {
	/** MIME types sent to Stream; everything else goes to Storage. @default ['video/*', 'audio/*'] */
	mimeTypes?: string[]
	/** Poll Bunny for videos still processing, in a scheduled job. @default false */
	statusSync?: boolean
	/**
	 * The moment of each new video, in milliseconds, that Bunny takes its poster frame from.
	 * @default the library's `thumbnailTime`
	 */
	thumbnailTime?: number
	/** Play Stream videos in the admin's file preview. @default true */
	preview?: boolean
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

/**
 * Picks the folder of a new document's file, such as a tenant's. A browser upload fixes its key
 * before the document is saved, so it gets no `data`; read what you need from `req` there.
 */
export type PrefixResolver = (args: {
	collection: CollectionConfig
	/** The document being saved. Missing for a browser upload. */
	data?: Record<string, unknown>
	filename: string
	req: PayloadRequest
}) => Promise<string> | string

export type BunnyCollectionOptions = {
	/**
	 * Folder inside the zone for this collection's files. A function picks it per document, for a
	 * document that has no `prefix` yet: its first file, unless the data sets one.
	 */
	prefix?: string | PrefixResolver
	/** Point `url` straight at the CDN instead of Payload's file route. */
	disablePayloadAccessControl?: true
	/** Sign CDN URLs with the pull zone's token authentication key. */
	signedUrls?: boolean | SignedUrlsOptions
	/** Purge a file's CDN URLs when it is deleted. Needs `accountApiKey`. */
	purge?: boolean
	/** Use this image size's CDN URL as the admin thumbnail. */
	thumbnail?: { sizeName: string } | false
	/** Rewrite each generated file URL, for example to add a cache-busting query. */
	urlTransform?: UrlTransform
	/** Send this collection's videos to the instance's Stream library. Needs `stream`. */
	stream?: boolean | StreamCollectionOptions
	/**
	 * Upload from the browser instead of through the server: videos go to Stream over TUS, other
	 * files to the zone over S3 when it has `s3`, or through the plugin's endpoint otherwise. Needs
	 * `storage.s3` or `stream`.
	 */
	clientUploads?: boolean
}

/** The plugin's scheduled Stream tasks. A `schedule` is a cron expression Payload's jobs accept. */
export type BunnyTasksOptions = {
	/** The jobs queue the tasks run on. @default 'default' */
	queue?: string
	/** Deletes the videos of browser uploads no document saved. */
	cleanup?: {
		/** @default '0 3 * * *' */
		schedule?: string
		/**
		 * Seconds an upload has to be saved before its video counts as abandoned. Set it longer than
		 * your largest upload takes. A reload can resume an upload for this long.
		 * @default 172800
		 */
		maxAge?: number
	}
	/** Asks Bunny about videos still processing, for collections with `stream.statusSync`. */
	statusSync?: {
		/** @default '*\/5 * * * *' */
		schedule?: string
		/**
		 * Seconds after its last save that a video still processing is asked about. An older one is
		 * left alone, so a video Bunny never finishes does not cost a request on every run.
		 * @default 604800
		 */
		maxAge?: number
	}
}

export type BunnyStorageOptions = {
	storage: BunnyZoneOptions
	/** The Bunny Stream library this instance sends videos to. */
	stream?: BunnyStreamOptions
	/** Account API key. Only needed for `purge`; it grants access to the whole account. */
	accountApiKey?: string
	/**
	 * The plugin's scheduled Stream tasks. They are registered once per config, so with several
	 * instances the first one with a `stream` library sets them.
	 */
	tasks?: BunnyTasksOptions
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
