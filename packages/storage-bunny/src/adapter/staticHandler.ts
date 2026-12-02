import type { StaticHandler } from '@payloadcms/plugin-cloud-storage/types'
import { buildStoragePathData, getFilePrefix } from '@payloadcms/plugin-cloud-storage/utilities'
import type { CollectionConfig } from 'payload'

import type { StorageApi } from '../bunny/storageApi'
import { createStreamApi } from '../bunny/streamApi'
import {
	type NormalizedCollection,
	type NormalizedInstance,
	streamExpiresIn,
} from '../options/normalize'
import { expiresAtFrom, signCdnUrl } from '../signing/tokenAuth'
import { verifyUploadedVideo } from '../stream/clientUploads'
import { streamFileUrl } from '../stream/urls'
import { cdnUrlOf, streamVideoOf } from './generateURL'

type CreateStaticHandlerArgs = {
	instance: NormalizedInstance
	collection: NormalizedCollection
	api: StorageApi
	/** Clock in milliseconds, for tests. */
	now?: () => number
}

/** The policy Payload sets on XML-family files it serves (`uploadContentSecurityPolicy`). */
const UPLOAD_CONTENT_SECURITY_POLICY = "script-src 'none'; frame-src 'none'; object-src 'none'"

const PASSED_HEADERS = [
	'Content-Length',
	'Content-Range',
	'Accept-Ranges',
	'ETag',
	'Last-Modified',
] as const

const isXml = (mimeType: string, filename: string): boolean => {
	const essence = mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
	return (
		essence === 'application/xml' ||
		essence === 'text/xml' ||
		essence === 'text/xsl' ||
		essence.endsWith('+xml') ||
		/\.(svg|xml|xsl)$/i.test(filename)
	)
}

type FileEntry = { filename?: null | string; mimeType?: null | string }

/** The mime type the document recorded for `filename`: the main file, a variant or the original. */
const mimeTypeFromDoc = (doc: unknown, filename: string): string | undefined => {
	if (!doc || typeof doc !== 'object') {
		return undefined
	}
	const record = doc as FileEntry & {
		original?: FileEntry | null
		variants?: Record<string, FileEntry | null | undefined> | null
	}
	const entries: (FileEntry | null | undefined)[] = [
		record,
		record.original,
		...Object.values(record.variants ?? {}),
	]
	return entries.find((entry) => entry?.filename === filename)?.mimeType ?? undefined
}

const shouldRedirect = async (
	collection: NormalizedCollection,
	args: { collection: CollectionConfig; filename: string; req: Parameters<StaticHandler>[0] }
): Promise<boolean> => {
	const { signedUrls } = collection
	if (!signedUrls) {
		return false
	}
	return signedUrls.shouldUseSignedURL ? await signedUrls.shouldUseSignedURL(args) : true
}

/**
 * Serves a stored file through Payload's file route. A Stream video redirects to its playlist, signed
 * when the library uses token authentication. With `signedUrls` a reader Payload let through is
 * redirected to a signed CDN URL; otherwise the bytes are streamed from Bunny Storage with
 * `Range` and `If-None-Match` passed on, and Bunny's status (206, 304, 404, 416) kept.
 */
export const createStaticHandler =
	({ instance, collection, api, now = Date.now }: CreateStaticHandlerArgs) =>
	(collectionConfig: CollectionConfig): StaticHandler => {
		const streamApi =
			collection.stream && instance.library ? createStreamApi(instance.library) : undefined
		return async (req, { doc, headers: incomingHeaders, params }) => {
			const { filename, isOriginal, operation, uploadReference } = params
			const uploadedVideo = (uploadReference as { adapterData?: { videoId?: unknown } } | undefined)
				?.adapterData?.videoId
			if (streamApi && typeof uploadedVideo === 'string' && uploadedVideo) {
				return verifyUploadedVideo({ streamApi, videoId: uploadedVideo, now: now() })
			}
			const isTransformSource = operation === 'transform'
			const collectionPrefix = collection.prefix ?? ''
			const docPrefix = await getFilePrefix({
				collection: collectionConfig,
				collectionPrefix,
				doc,
				filename,
				isOriginal,
				req,
				uploadReference,
			})
			const { storageFilePath } = buildStoragePathData({ collectionPrefix, docPrefix, filename })

			const videoId = doc
				? streamVideoOf(collection, doc as Record<string, unknown>, filename)
				: undefined
			if (videoId && instance.library && !uploadReference && !isTransformSource) {
				const location = streamFileUrl({
					library: instance.library,
					videoId,
					file: 'playlist',
					expiresIn: streamExpiresIn(collection),
					now: now(),
				})
				return new Response(null, {
					status: 302,
					headers: { Location: location, 'Cache-Control': 'no-store' },
				})
			}

			const { signedUrls } = collection
			if (
				signedUrls &&
				instance.zone.tokenSecurityKey &&
				!uploadReference &&
				!isTransformSource &&
				(await shouldRedirect(collection, { collection: collectionConfig, filename, req }))
			) {
				const location = signCdnUrl(
					cdnUrlOf(instance, storageFilePath),
					instance.zone.tokenSecurityKey,
					{
						expiresAt: expiresAtFrom(signedUrls.expiresIn, now()),
					}
				)
				return new Response(null, {
					status: 302,
					headers: { Location: location, 'Cache-Control': 'no-store' },
				})
			}

			const forward = new Headers()
			const range = isTransformSource ? null : req.headers.get('range')
			if (range) {
				forward.set('Range', range)
			}
			const ifNoneMatch = isTransformSource ? null : req.headers.get('if-none-match')
			if (ifNoneMatch) {
				forward.set('If-None-Match', ifNoneMatch)
			}

			const upstream = await api.get(storageFilePath, forward, req.signal)
			if (upstream.status === 404) {
				void upstream.body?.cancel().catch(() => undefined)
				return new Response('Not Found', { status: 404 })
			}
			if (!upstream.ok && upstream.status !== 304 && upstream.status !== 416) {
				void upstream.body?.cancel().catch(() => undefined)
				req.payload.logger.error({
					msg: `[@10x-media/storage-bunny] reading ${storageFilePath} from zone "${instance.zone.zoneName}" failed: ${upstream.status}`,
				})
				return new Response('Internal Server Error', { status: 500 })
			}

			let headers = new Headers(incomingHeaders)
			const bunnyType = upstream.headers.get('Content-Type')
			const contentType = mimeTypeFromDoc(doc, filename) ?? bunnyType ?? 'application/octet-stream'
			headers.set('Content-Type', contentType)
			for (const name of PASSED_HEADERS) {
				const value = upstream.headers.get(name)
				if (value) {
					headers.set(name, value)
				}
			}
			if (isXml(contentType, filename)) {
				headers.set('Content-Security-Policy', UPLOAD_CONTENT_SECURITY_POLICY)
			}
			const upload = collectionConfig.upload
			if (!isTransformSource && typeof upload === 'object' && upload.modifyResponseHeaders) {
				headers = upload.modifyResponseHeaders({ headers }) || headers
			}

			const hasBody = upstream.status !== 304 && upstream.status !== 416
			if (!hasBody) {
				void upstream.body?.cancel().catch(() => undefined)
			}
			return new Response(hasBody ? upstream.body : null, { status: upstream.status, headers })
		}
	}
