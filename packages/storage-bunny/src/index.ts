import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import type { CollectionOptions } from '@payloadcms/plugin-cloud-storage/types'
import type { Config, StorageAdapter } from 'payload'

import { assertCollectionsExist, normalizeOptions } from './options/normalize'
import { registerTranslations } from './plugin/registerTranslations'
import { registerInstance } from './registry'
import type { BunnyStorageOptions } from './types'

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
		const collections: Record<string, CollectionOptions> = {}
		for (const slug of Object.keys(options.collections)) {
			collections[slug] = { adapter: null }
		}
		if (options.disabled) {
			return cloudStoragePlugin({ collections, enabled: false })(incomingConfig)
		}
		const instance = normalizeOptions(options)
		assertCollectionsExist(instance, incomingConfig)
		const { config } = registerInstance(incomingConfig, instance)
		return cloudStoragePlugin({ collections })(config)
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
