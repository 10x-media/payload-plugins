import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { Adapter, File, GeneratedAdapter } from '@payloadcms/plugin-cloud-storage/types'
import type { PayloadRequest } from 'payload'

import { purgeCdnUrl } from '../bunny/purge'
import { encodeKey, type StorageApi } from '../bunny/storageApi'
import type { NormalizedCollection, NormalizedInstance } from '../options/normalize'
import { createGenerateURL } from './generateURL'
import { createStaticHandler } from './staticHandler'

type CreateBunnyAdapterArgs = {
	instance: NormalizedInstance
	collection: NormalizedCollection
	api: StorageApi
}

/** The upload body: the buffer when Payload filled it, otherwise a stream of its temp file. */
const bodyOf = async (
	file: File
): Promise<{ body: Buffer | ReadableStream<Uint8Array>; contentLength: number }> => {
	if (file.buffer.length === 0 && file.tempFilePath) {
		const { size } = await stat(file.tempFilePath)
		const stream = Readable.toWeb(createReadStream(file.tempFilePath))
		return { body: stream as ReadableStream<Uint8Array>, contentLength: size }
	}
	return { body: file.buffer, contentLength: file.buffer.length }
}

/** Builds the `plugin-cloud-storage` adapter for one collection of one Bunny instance. */
export const createBunnyAdapter =
	({ instance, collection, api }: CreateBunnyAdapterArgs): Adapter =>
	({ collection: collectionConfig }): GeneratedAdapter => {
		const purge = async (storageFilePath: string, req: PayloadRequest) => {
			if (!collection.purge || !instance.accountApiKey) {
				return
			}
			const url = `https://${instance.zone.hostname}/${encodeKey(storageFilePath)}*`
			await purgeCdnUrl({ accountApiKey: instance.accountApiKey, url }).catch((error: unknown) => {
				req.payload.logger.error({ err: error, msg: '[@10x-media/storage-bunny] CDN purge failed' })
			})
		}

		const remove = async ({
			req,
			storageFilePath,
		}: {
			req: PayloadRequest
			storageFilePath: string
		}) => {
			await api.remove(storageFilePath)
			await purge(storageFilePath, req)
		}

		return {
			name: 'bunny',
			supportsTempFiles: true,
			generateURL: createGenerateURL({ instance, collection }),
			handleUpload: async ({ data, file, storageFilePath }) => {
				const { body, contentLength } = await bodyOf(file)
				await api.put(storageFilePath, body, { contentType: file.mimeType, contentLength })
				return data
			},
			handleDelete: remove,
			deleteFile: remove,
			copyFile: async ({ from, to }) => {
				await api.copy(from, to)
			},
			moveFile: async ({ from, to }) => {
				await api.copy(from, to)
				await api.remove(from)
			},
			staticHandler: createStaticHandler({ instance, collection, api })(collectionConfig),
		}
	}
