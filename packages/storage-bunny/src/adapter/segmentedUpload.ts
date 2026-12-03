import { resolveSignedURLKey } from '@payloadcms/plugin-cloud-storage/utilities'
import { APIError, type PayloadRequest, type SegmentedUploadCapability } from 'payload'

import { BunnyApiError } from '../bunny/errors'
import type { S3Api } from '../bunny/s3Api'
import type { StorageApi } from '../bunny/storageApi'
import type { NormalizedCollection } from '../options/normalize'
import { resolveDocPrefix } from './resolvePrefix'

const MiB = 1024 * 1024
const GiB = 1024 * MiB

type ProviderState = { uploadId: string }

/**
 * Turns a refusal from Bunny that a retry cannot fix (a wrong S3 password, a missing zone) into a
 * 4xx `APIError`, so Payload fails the upload session at once instead of offering retries until it
 * expires. Timeouts, throttling and server errors stay retryable.
 */
const withPermanentErrors = async <T>(req: PayloadRequest, operation: () => Promise<T>) => {
	try {
		return await operation()
	} catch (error) {
		const status = error instanceof BunnyApiError ? error.status : 0
		if (status < 400 || status >= 500 || status === 408 || status === 429) {
			throw error
		}
		req.payload.logger.error({ err: error, msg: 'Bunny refused the multipart upload' })
		throw new APIError(`Storage rejected the upload (HTTP ${status}).`, status)
	}
}

const uploadIdOf = (providerState: Record<string, unknown>): string => {
	const { uploadId } = providerState as Partial<ProviderState>
	if (typeof uploadId !== 'string' || !uploadId) {
		throw new Error('[@10x-media/storage-bunny] the upload session has no S3 upload id')
	}
	return uploadId
}

/**
 * S3 multipart uploads for Payload's upload sessions, in a zone created with S3. The browser sends
 * each part to a presigned URL, the server learns which parts arrived from ListParts, so it never
 * needs the browser to read an `ETag` header. Payload checks access, the file and the session's
 * owner before each call.
 */
export const createSegmentedUpload = ({
	collection,
	s3,
	api,
}: {
	collection: NormalizedCollection
	s3: S3Api
	api: StorageApi
}): SegmentedUploadCapability => ({
	initiate: async ({ collectionSlug, docPrefix, filename, mimeType, req }) => {
		const { sanitizedFilename, storageFilePath, uploadReference } = await resolveSignedURLKey({
			collectionPrefix: collection.prefix ?? '',
			collectionSlug,
			docPrefix: await resolveDocPrefix({ collection, docPrefix, filename, req }),
			filename,
			req,
		})
		const uploadId = await withPermanentErrors(req, () =>
			s3.createMultipartUpload({ key: storageFilePath, contentType: mimeType })
		)
		return {
			object: {
				_objectKey: String(uploadReference._objectKey),
				filename: sanitizedFilename,
				prefix: String(uploadReference.prefix ?? ''),
				storageFilePath,
			},
			providerState: { uploadId } satisfies ProviderState,
		}
	},

	getSegmentRequests: async ({ expiresIn, object, providerState, segments }) => {
		const uploadId = uploadIdOf(providerState)
		return segments.map((segment) => ({
			method: 'PUT' as const,
			number: segment.number,
			url: s3.presignPart({
				key: object.storageFilePath,
				uploadId,
				partNumber: segment.number,
				contentLength: segment.end - segment.start,
				expiresIn,
			}),
		}))
	},

	reconcile: async ({ object, providerState }) =>
		(await s3.listParts({ key: object.storageFilePath, uploadId: uploadIdOf(providerState) })).map(
			({ number, size }) => ({ number, size })
		),

	complete: async ({ object, providerState }) => {
		const key = object.storageFilePath
		const uploadId = uploadIdOf(providerState)
		try {
			const parts = await s3.listParts({ key, uploadId })
			await s3.completeMultipartUpload({ key, uploadId, parts })
		} catch (error) {
			// A retry after a lost response: the upload is gone, the object may already exist.
			if (!(error instanceof BunnyApiError && error.status === 404)) {
				throw error
			}
		}
		return { size: (await s3.objectSize(key)) ?? -1 }
	},

	abort: async ({ object, providerState }) => {
		await s3.abortMultipartUpload({
			key: object.storageFilePath,
			uploadId: uploadIdOf(providerState),
		})
		// Payload only aborts sessions no document claimed, so an object already joined is an orphan.
		await api.remove(object.storageFilePath)
	},

	limits: {
		maximumConcurrency: 6,
		maximumObjectSize: 10_000 * 5 * GiB,
		maximumSegmentCount: 10_000,
		maximumSegmentSize: 5 * GiB,
		minimumSegmentSize: 5 * MiB,
		segmentSizeGranularity: 1,
	},
})
