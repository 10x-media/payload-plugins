import type { NormalizedZone } from '../options/normalize'
import type { StorageRegion } from '../types'
import { BunnyApiError } from './errors'

export type PutInit = { contentType: string; contentLength?: number }

/** Bunny Storage HTTP API for one zone. Paths are zone-relative and unencoded. */
export type StorageApi = {
	put: (path: string, body: Buffer | ReadableStream<Uint8Array>, init: PutInit) => Promise<void>
	/** The raw Bunny response, including 206, 304, 404 and 416. The body is left unread. */
	get: (path: string, headers?: Headers, signal?: AbortSignal) => Promise<Response>
	/** Deletes a file. A missing file is not an error. */
	remove: (path: string) => Promise<void>
	/** Copies a file to a key that must not exist yet, removing a partial target on failure. */
	copy: (from: string, to: string) => Promise<void>
}

/** Releases a response body nobody reads, without waiting on the stream. */
const discard = (response: Response): void => {
	void response.body?.cancel().catch(() => undefined)
}

export const storageBaseUrl = (region: StorageRegion): string =>
	region === 'de' ? 'https://storage.bunnycdn.com' : `https://${region}.storage.bunnycdn.com`

/** Encodes each segment of a slash-separated key for use in a URL path. */
export const encodeKey = (key: string): string => key.split('/').map(encodeURIComponent).join('/')

export const createStorageApi = (zone: NormalizedZone): StorageApi => {
	const base = `${storageBaseUrl(zone.region)}/${encodeURIComponent(zone.zoneName)}`
	const urlOf = (path: string) => `${base}/${encodeKey(path)}`

	const failure = (operation: string, path: string, status: number) =>
		new BunnyApiError(`${operation} ${path} in zone "${zone.zoneName}" failed: ${status}`, status)

	const get: StorageApi['get'] = async (path, headers, signal) => {
		const request = new Headers(headers)
		request.set('AccessKey', zone.apiKey)
		// Next dedupes a GET without a signal by teeing its body: the copy it keeps buffers the whole
		// file, and cancelling the half it returns never settles, which hangs Payload's upload check.
		return fetch(urlOf(path), { headers: request, signal: signal ?? new AbortController().signal })
	}

	const put: StorageApi['put'] = async (path, body, init) => {
		const headers = new Headers({ AccessKey: zone.apiKey, 'Content-Type': init.contentType })
		if (init.contentLength !== undefined) {
			headers.set('Content-Length', String(init.contentLength))
		}
		const response = await fetch(urlOf(path), {
			method: 'PUT',
			headers,
			body,
			...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
		} as RequestInit)
		discard(response)
		if (!response.ok) {
			throw failure('upload', path, response.status)
		}
	}

	const remove: StorageApi['remove'] = async (path) => {
		const response = await fetch(urlOf(path), {
			method: 'DELETE',
			headers: { AccessKey: zone.apiKey },
		})
		discard(response)
		if (!response.ok && response.status !== 404) {
			throw failure('delete', path, response.status)
		}
	}

	const copy: StorageApi['copy'] = async (from, to) => {
		const target = await get(to, new Headers({ Range: 'bytes=0-0' }))
		discard(target)
		if (target.status !== 404) {
			if (target.ok || target.status === 416) {
				throw new BunnyApiError(`copy target already exists: ${to}`, 409)
			}
			throw failure('copy check', to, target.status)
		}
		const source = await get(from)
		if (!source.ok || !source.body) {
			discard(source)
			throw failure('copy read', from, source.status)
		}
		const length = source.headers.get('Content-Length')
		try {
			await put(to, source.body, {
				contentType: source.headers.get('Content-Type') ?? 'application/octet-stream',
				...(length ? { contentLength: Number(length) } : {}),
			})
		} catch (error) {
			await remove(to).catch(() => undefined)
			throw error
		}
	}

	return { put, get, remove, copy }
}
