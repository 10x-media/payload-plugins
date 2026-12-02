import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import type { CollectionOptions } from '@payloadcms/plugin-cloud-storage/types'
import type { Config, StorageAdapter } from 'payload'

import { createBunnyAdapter } from './adapter/createAdapter'
import { createStorageApi } from './bunny/storageApi'
import {
	assertCollectionsExist,
	type NormalizedInstance,
	normalizeOptions,
} from './options/normalize'
import { registerTranslations } from './plugin/registerTranslations'
import { registerInstance } from './registry'
import type { BunnyStorageOptions } from './types'

/** Collection options with no adapter, so a disabled instance keeps the same schema. */
const withoutAdapter = (options: BunnyStorageOptions): Record<string, CollectionOptions> => {
	const collections: Record<string, CollectionOptions> = {}
	for (const [slug, collection] of Object.entries(options.collections)) {
		const prefix = collection === true ? undefined : collection?.prefix
		collections[slug] = { adapter: null, ...(prefix ? { prefix } : {}) }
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

/** Thumbnail from the configured variant's URL, falling back to the file's own URL. */
const adminThumbnailFor =
	(sizeName: string) =>
	({ doc }: { doc: Record<string, unknown> }): null | string => {
		const variants = doc.variants as Record<string, { url?: null | string } | undefined> | undefined
		const url = variants?.[sizeName]?.url ?? doc.url
		return typeof url === 'string' ? url : null
	}

/** Turns off local storage on the instance's collections and wires their admin thumbnails. */
const prepareCollections = (config: Config, instance: NormalizedInstance): Config => ({
	...config,
	collections: (config.collections ?? []).map((collection) => {
		const options = instance.collections.get(collection.slug)
		if (!options) {
			return collection
		}
		return {
			...collection,
			upload: {
				...(typeof collection.upload === 'object' ? collection.upload : {}),
				disableLocalStorage: true,
				...(options.thumbnail
					? { adminThumbnail: adminThumbnailFor(options.thumbnail.sizeName) }
					: {}),
			},
		}
	}),
})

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
			prepareCollections(config, instance)
		)
	},
})

export type {
	BunnyCollectionOptions,
	BunnyStorageOptions,
	BunnyZoneOptions,
	SignedUrlsOptions,
	StorageRegion,
	UrlTransform,
} from './types'
