import type { GenerateURL } from '@payloadcms/plugin-cloud-storage/types'
import { buildStoragePathData } from '@payloadcms/plugin-cloud-storage/utilities'
import type { CollectionConfig } from 'payload'

import { encodeKey } from '../bunny/storageApi'
import {
	type NormalizedCollection,
	type NormalizedInstance,
	streamExpiresIn,
} from '../options/normalize'
import { videoIdOf } from '../shared/videoId'
import { expiresAtFrom, signCdnUrl } from '../signing/tokenAuth'
import { streamFileUrl } from '../stream/urls'

type CreateGenerateURLArgs = {
	instance: NormalizedInstance
	collection: NormalizedCollection
	/** Clock in milliseconds, for tests. */
	now?: () => number
}

/** The pull zone URL of a stored key, each segment encoded. */
export const cdnUrlOf = (instance: NormalizedInstance, key: string): string =>
	`https://${instance.zone.hostname}/${encodeKey(key)}`

type BuildCdnUrlArgs = {
	instance: NormalizedInstance
	collection: NormalizedCollection
	collectionConfig: CollectionConfig
	data: Record<string, unknown>
	filename: string
	/** The document's object folder, as `plugin-cloud-storage` passes it to `generateURL`. */
	prefix: string
	now: number
}

/**
 * The CDN URL of a stored file: the pull zone URL, rewritten by `urlTransform`, then signed when
 * `signedUrls` is on and the CDN serves the collection directly.
 */
export const buildCdnUrl = ({
	instance,
	collection,
	collectionConfig,
	data,
	filename,
	prefix,
	now,
}: BuildCdnUrlArgs): string => {
	const { storageFilePath } = buildStoragePathData({
		collectionPrefix: collection.prefix ?? '',
		docPrefix: prefix,
		filename,
	})
	let url = cdnUrlOf(instance, storageFilePath)
	if (collection.urlTransform) {
		url = collection.urlTransform({ url, collection: collectionConfig, data, filename })
	}
	const { signedUrls } = collection
	if (signedUrls && collection.disablePayloadAccessControl && instance.zone.tokenSecurityKey) {
		url = signCdnUrl(url, instance.zone.tokenSecurityKey, {
			expiresAt: expiresAtFrom(signedUrls.expiresIn, now),
		})
	}
	return url
}

/** The Stream video behind a document's main file, when the collection streams. */
export const streamVideoOf = (
	collection: NormalizedCollection,
	data: Record<string, unknown>,
	filename: string
): string | undefined =>
	collection.stream && data.filename === filename ? videoIdOf(data) : undefined

/**
 * The `generateURL` Payload calls when the CDN serves the collection directly. A Stream video's
 * URL is its playlist.
 */
export const createGenerateURL =
	({ instance, collection, now = Date.now }: CreateGenerateURLArgs): GenerateURL =>
	({ collection: collectionConfig, data, filename, prefix }) => {
		const record = (data ?? {}) as Record<string, unknown>
		const videoId = streamVideoOf(collection, record, filename)
		if (videoId && instance.library) {
			return streamFileUrl({
				library: instance.library,
				videoId,
				file: 'playlist',
				expiresIn: streamExpiresIn(collection),
				now: now(),
			})
		}
		return buildCdnUrl({
			instance,
			collection,
			collectionConfig,
			data: record,
			filename,
			prefix: prefix ?? '',
			now: now(),
		})
	}
