import type { StorageRegion } from '../types'
import { BunnyApiError } from './errors'
import { presignUrl, signRequest } from './sigv4'
import { encodeKey } from './storageApi'

/** The regions where Bunny offers S3 compatibility. Elsewhere its S3 endpoint answers 501. */
export const S3_REGIONS: readonly StorageRegion[] = [
	'de',
	'ny',
	'sg',
	'uk',
	'se',
	'la',
	'jh',
	'syd',
]

type S3Zone = { zoneName: string; apiKey: string; region: StorageRegion }

export type S3Part = { number: number; size: number; etag: string }

const tagValues = (xml: string, tag: string): string[] =>
	[...xml.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g'))].map(([, value]) => value ?? '')

const xmlEscape = (value: string): string =>
	value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const xmlUnescape = (value: string): string =>
	value
		.replace(/&quot;/g, '"')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&amp;/g, '&')

/**
 * Bunny Storage's S3-compatible API for a zone created with S3: presigned uploads for browsers and
 * the multipart calls behind them. The zone name is the access key and its password the secret.
 * Errors name the zone and the operation, never a key or a credential.
 */
export const createS3Api = (zone: S3Zone) => {
	const host = `${zone.region}-s3.storage.bunnycdn.com`
	const credentials = {
		accessKeyId: zone.zoneName,
		secretAccessKey: zone.apiKey,
		region: zone.region,
	}
	const objectUrl = (key: string, query = ''): string =>
		`https://${host}/${encodeURIComponent(zone.zoneName)}/${encodeKey(key)}${query ? `?${query}` : ''}`

	const send = async ({
		operation,
		method,
		url,
		body,
	}: {
		operation: string
		method: 'DELETE' | 'GET' | 'POST'
		url: string
		body?: string
	}): Promise<Response> => {
		const headers = signRequest({
			...credentials,
			method,
			url,
			...(body === undefined ? {} : { body, headers: { 'Content-Type': 'application/xml' } }),
		})
		const response = await fetch(url, { method, headers, ...(body === undefined ? {} : { body }) })
		if (!response.ok) {
			const text = await response.text().catch(() => '')
			const code = tagValues(text, 'Code')[0]
			throw new BunnyApiError(
				`S3 ${operation} in zone "${zone.zoneName}" failed: ${response.status}${code ? ` ${code}` : ''}`,
				response.status
			)
		}
		return response
	}

	return {
		/** A presigned PUT of a whole object. The browser must send exactly these headers. */
		presignPut: ({
			key,
			contentType,
			contentLength,
			expiresIn,
		}: {
			key: string
			contentType: string
			contentLength: number
			expiresIn: number
		}): { url: string; headers: Record<string, string> } => {
			const headers = { 'Content-Type': contentType, 'Content-Length': String(contentLength) }
			return {
				url: presignUrl({ ...credentials, method: 'PUT', url: objectUrl(key), headers, expiresIn }),
				headers,
			}
		},

		/** Starts a multipart upload and answers its id. */
		createMultipartUpload: async ({
			key,
			contentType,
		}: {
			key: string
			contentType: string
		}): Promise<string> => {
			const url = objectUrl(key, 'uploads=')
			const headers = signRequest({
				...credentials,
				method: 'POST',
				url,
				headers: { 'Content-Type': contentType },
			})
			const response = await fetch(url, { method: 'POST', headers })
			const text = await response.text()
			const uploadId = tagValues(text, 'UploadId')[0]
			if (!response.ok || !uploadId) {
				throw new BunnyApiError(
					`S3 CreateMultipartUpload in zone "${zone.zoneName}" failed: ${response.status}`,
					response.ok ? 502 : response.status
				)
			}
			return xmlUnescape(uploadId)
		},

		/** A presigned PUT of one part, for exactly `contentLength` bytes. */
		presignPart: ({
			key,
			uploadId,
			partNumber,
			contentLength,
			expiresIn,
		}: {
			key: string
			uploadId: string
			partNumber: number
			contentLength: number
			expiresIn: number
		}): string =>
			presignUrl({
				...credentials,
				method: 'PUT',
				url: objectUrl(key, `partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`),
				headers: { 'Content-Length': String(contentLength) },
				expiresIn,
			}),

		/** The parts Bunny has received, in order, following every page. */
		listParts: async ({ key, uploadId }: { key: string; uploadId: string }): Promise<S3Part[]> => {
			const parts: S3Part[] = []
			let marker = ''
			for (;;) {
				const query = `uploadId=${encodeURIComponent(uploadId)}${marker ? `&part-number-marker=${marker}` : ''}`
				const text = await (
					await send({ operation: 'ListParts', method: 'GET', url: objectUrl(key, query) })
				).text()
				for (const [, block = ''] of text.matchAll(/<Part>([\s\S]*?)<\/Part>/g)) {
					parts.push({
						number: Number(tagValues(block, 'PartNumber')[0]),
						size: Number(tagValues(block, 'Size')[0]),
						etag: xmlUnescape(tagValues(block, 'ETag')[0] ?? ''),
					})
				}
				const next = tagValues(text, 'NextPartNumberMarker')[0]
				if (tagValues(text, 'IsTruncated')[0] !== 'true' || !next) {
					return parts.sort((a, b) => a.number - b.number)
				}
				marker = next
			}
		},

		/** Joins the parts into the object. */
		completeMultipartUpload: async ({
			key,
			uploadId,
			parts,
		}: {
			key: string
			uploadId: string
			parts: S3Part[]
		}): Promise<void> => {
			const body = `<CompleteMultipartUpload>${parts
				.map(
					(part) =>
						`<Part><PartNumber>${part.number}</PartNumber><ETag>${xmlEscape(part.etag)}</ETag></Part>`
				)
				.join('')}</CompleteMultipartUpload>`
			await send({
				operation: 'CompleteMultipartUpload',
				method: 'POST',
				url: objectUrl(key, `uploadId=${encodeURIComponent(uploadId)}`),
				body,
			})
		},

		/** The size of a stored object, or `undefined` when there is none. */
		objectSize: async (key: string): Promise<number | undefined> => {
			const url = objectUrl(key)
			const headers = signRequest({ ...credentials, method: 'HEAD', url })
			const response = await fetch(url, { method: 'HEAD', headers })
			if (response.status === 404) {
				return undefined
			}
			if (!response.ok) {
				throw new BunnyApiError(
					`S3 HeadObject in zone "${zone.zoneName}" failed: ${response.status}`,
					response.status
				)
			}
			return Number(response.headers.get('Content-Length') ?? Number.NaN)
		},

		/** Drops a multipart upload and its parts. One that is already gone is not an error. */
		abortMultipartUpload: async ({
			key,
			uploadId,
		}: {
			key: string
			uploadId: string
		}): Promise<void> => {
			try {
				await send({
					operation: 'AbortMultipartUpload',
					method: 'DELETE',
					url: objectUrl(key, `uploadId=${encodeURIComponent(uploadId)}`),
				})
			} catch (error) {
				if (!(error instanceof BunnyApiError && error.status === 404)) {
					throw error
				}
			}
		},
	}
}

export type S3Api = ReturnType<typeof createS3Api>
