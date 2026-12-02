import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import type { CollectionOptions } from '@payloadcms/plugin-cloud-storage/types'
import type { Config, StorageAdapter, UploadCollectionSlug } from 'payload'

import { registerTranslations } from './plugin/registerTranslations'
import type { TranslationsOption } from './translations'

export type BunnyStorageOptions = {
	/** Upload collections this adapter stores, keyed by slug. */
	collections: Partial<Record<UploadCollectionSlug, true>>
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

/**
 * Bunny.net storage adapter for Payload 4, passed to `storage: [...]`.
 *
 * A storage adapter rather than a `definePlugin` factory: Payload initializes
 * `storage` entries before plugins, and `definePlugin` indexes plugins by slug,
 * so a second instance (a second zone) would replace the first.
 */
export const bunnyStorage = (options: BunnyStorageOptions): StorageAdapter => ({
	name: 'bunny',
	collections: Object.keys(options.collections),
	init: (config: Config): Config => {
		registerTranslations(config, options.translations)
		const collections: Record<string, CollectionOptions> = {}
		for (const slug of Object.keys(options.collections)) {
			collections[slug] = { adapter: null }
		}
		return cloudStoragePlugin({ collections })(config)
	},
})
