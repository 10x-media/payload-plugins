import { createHash } from 'node:crypto'

import type { StorageApi } from '../bunny/storageApi'

/** Which Stream video a stored key stands for. */
export type StreamPointer = { libraryId: number; videoId: string }

const KIND = 'storage-bunny/stream-pointer'
const MAX_POINTER_BYTES = 1024

/** The directory that holds one reference object per key pointing at a video. */
const refsDirOf = ({ libraryId, videoId }: StreamPointer): string =>
	`_storage-bunny/stream/${libraryId}/${encodeURIComponent(videoId)}`

/** The reference object of one key. Hashed, so a key of any length or shape makes a valid name. */
const refPathOf = (pointer: StreamPointer, key: string): string =>
	`${refsDirOf(pointer)}/${createHash('sha256').update(key).digest('hex')}.json`

const discard = (response: Response): void => {
	void response.body?.cancel().catch(() => undefined)
}

const json = (value: unknown): Buffer => Buffer.from(JSON.stringify(value))

const parse = (bytes: Buffer): unknown => {
	try {
		return JSON.parse(bytes.toString('utf8')) as unknown
	} catch {
		return undefined
	}
}

/** Reads a small object, or `undefined` when it is missing or larger than `limit` bytes. */
const readSmall = async (
	api: StorageApi,
	path: string,
	limit: number
): Promise<Buffer | undefined> => {
	const response = await api.get(path, new Headers({ Range: `bytes=0-${limit}` }))
	if (!response.ok) {
		discard(response)
		return undefined
	}
	const bytes = Buffer.from(await response.arrayBuffer())
	return bytes.length > limit ? undefined : bytes
}

/**
 * The pointer store. A Stream video has no object in the Storage zone, yet Payload deletes, copies
 * and moves files by key, versions included. So the key of a Stream file holds a small pointer to
 * its video, and each key pointing at a video has a reference object of its own in the video's
 * directory. Adding or dropping a reference touches only that object, so concurrent copies and
 * deletes of one video cannot overwrite each other's count. What remains is the moment between
 * finding the directory empty and the caller deleting the video: a copy made right then points at
 * a video that is gone.
 */
export const createPointers = (api: StorageApi) => ({
	/** Writes a pointer at `key` and counts the key as a reference to the video. */
	write: async (key: string, pointer: StreamPointer): Promise<void> => {
		await api.put(refPathOf(pointer, key), json({ key }), { contentType: 'application/json' })
		await api.put(key, json({ kind: KIND, ...pointer }), { contentType: 'application/json' })
	},

	/** The pointer stored at `key`, or `undefined` for an ordinary file or a missing key. */
	read: async (key: string): Promise<StreamPointer | undefined> => {
		const bytes = await readSmall(api, key, MAX_POINTER_BYTES)
		const value = bytes ? (parse(bytes) as Partial<StreamPointer> & { kind?: unknown }) : undefined
		if (
			value?.kind !== KIND ||
			typeof value.libraryId !== 'number' ||
			typeof value.videoId !== 'string'
		) {
			return undefined
		}
		return { libraryId: value.libraryId, videoId: value.videoId }
	},

	/**
	 * Removes the pointer at `key` and its reference. Answers whether it was the last key pointing
	 * at the video, which the caller then deletes.
	 */
	release: async (key: string, pointer: StreamPointer): Promise<boolean> => {
		await api.remove(key)
		await api.remove(refPathOf(pointer, key))
		const directory = refsDirOf(pointer)
		if ((await api.list(directory)).length > 0) {
			return false
		}
		await api.remove(`${directory}/`)
		return true
	},
})

export type Pointers = ReturnType<typeof createPointers>
