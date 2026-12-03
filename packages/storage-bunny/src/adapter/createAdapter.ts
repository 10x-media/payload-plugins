import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import type { Adapter, File, GeneratedAdapter } from '@payloadcms/plugin-cloud-storage/types'
import type { PayloadRequest } from 'payload'

import { BunnyApiError } from '../bunny/errors'
import { purgeCdnUrl } from '../bunny/purge'
import { createS3Api } from '../bunny/s3Api'
import { encodeKey, type StorageApi } from '../bunny/storageApi'
import { createStreamApi } from '../bunny/streamApi'
import type { NormalizedCollection, NormalizedInstance } from '../options/normalize'
import { createGenerateUploadInstructions, createRelayHandler } from '../stream/clientUploads'
import { recordUploadedVideo } from '../stream/fields'
import { createPointers } from '../stream/pointers'
import { matchesMimeType } from '../stream/urls'
import { createGenerateURL } from './generateURL'
import { createSegmentedUpload } from './segmentedUpload'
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

		const { library } = instance
		const stream = collection.stream && library ? collection.stream : undefined
		const streamApi = stream && library ? createStreamApi(library) : undefined
		const pointers = createPointers(api)
		const s3 = instance.zone.s3 ? createS3Api(instance.zone) : undefined
		const streamTarget =
			stream && streamApi && library ? { library, streamApi, pointers } : undefined

		/** Deletes the pointer at a key, and the video with the last pointer to it. */
		const releasePointer = async (storageFilePath: string, req: PayloadRequest) => {
			const pointer = stream ? await pointers.read(storageFilePath) : undefined
			if (!pointer) {
				return false
			}
			const orphaned = await pointers.release(storageFilePath, pointer)
			if (!orphaned) {
				return true
			}
			if (streamApi && pointer.libraryId === library?.libraryId) {
				await streamApi.deleteVideo(pointer.videoId)
			} else {
				req.payload.logger.warn({
					msg: `[@10x-media/storage-bunny] video ${pointer.videoId} is in Stream library ${pointer.libraryId}, which this instance no longer uses; delete it in Bunny`,
				})
			}
			return true
		}

		const remove = async ({
			req,
			storageFilePath,
		}: {
			req: PayloadRequest
			storageFilePath: string
		}) => {
			if (await releasePointer(storageFilePath, req)) {
				return
			}
			await api.remove(storageFilePath)
			await purge(storageFilePath, req)
		}

		const copy = async (from: string, to: string) => {
			const pointer = stream ? await pointers.read(from) : undefined
			if (!pointer) {
				await api.copy(from, to)
				return
			}
			const target = await api.get(to, new Headers({ Range: 'bytes=0-0' }))
			void target.body?.cancel().catch(() => undefined)
			if (target.status !== 404) {
				throw new BunnyApiError(`copy target already exists: ${to}`, 409)
			}
			await pointers.write(to, pointer)
		}

		return {
			name: 'bunny',
			supportsTempFiles: true,
			generateURL: createGenerateURL({ instance, collection }),
			handleUpload: async ({ data, file, req, storageFilePath }) => {
				const { body, contentLength } = await bodyOf(file)
				if (stream && streamApi && library && matchesMimeType(file.mimeType, stream.mimeTypes)) {
					const videoId = await streamApi.createVideo(file.filename, {
						thumbnailTime: stream.thumbnailTime,
					})
					try {
						await streamApi.uploadVideo(videoId, body, contentLength)
						await pointers.write(storageFilePath, { libraryId: library.libraryId, videoId })
					} catch (error) {
						await streamApi.deleteVideo(videoId).catch(() => undefined)
						throw error
					}
					const bunny = { videoId, status: 'processing' }
					recordUploadedVideo(req.context, collection.slug, bunny)
					return { ...data, bunny }
				}
				await api.put(storageFilePath, body, { contentType: file.mimeType, contentLength })
				if (!stream) {
					return data
				}
				const bunny = { videoId: null, status: null }
				recordUploadedVideo(req.context, collection.slug, bunny)
				return { ...data, bunny }
			},
			handleDelete: remove,
			deleteFile: remove,
			copyFile: async ({ from, to }) => {
				await copy(from, to)
			},
			moveFile: async ({ from, to, req }) => {
				await copy(from, to)
				if (!(await releasePointer(from, req))) {
					await api.remove(from)
				}
			},
			staticHandler: createStaticHandler({ instance, collection, api })(collectionConfig),
			...(streamTarget || s3
				? {
						uploadInstructions: {
							enabled: collection.clientUploads,
							generate: createGenerateUploadInstructions({
								collection,
								api,
								...(s3 ? { s3 } : {}),
								...(streamTarget ? { stream: streamTarget } : {}),
							}),
							requiresUploadReceipt: true,
							useInAdmin: true,
							// Payload's upload sessions send every large file as parts, videos too, so only
							// a collection without Stream gets them: its videos have to go over TUS.
							...(s3 && !streamTarget
								? { segmented: createSegmentedUpload({ collection, s3, api }) }
								: {}),
							...(streamTarget
								? {
										adminHandler: {
											path: '@10x-media/storage-bunny/client#BunnyUploadHandler',
										},
										endpoint: {
											path: '/bunny-storage/relay',
											handler: createRelayHandler({ collection, api }),
										},
									}
								: {}),
						},
					}
				: {}),
		}
	}
