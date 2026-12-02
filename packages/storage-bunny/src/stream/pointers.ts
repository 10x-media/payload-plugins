import type { StorageApi } from '../bunny/storageApi'

/** Which Stream video a stored key stands for. */
export type StreamPointer = { libraryId: number; videoId: string }

const KIND = 'storage-bunny/stream-pointer'
const MAX_POINTER_BYTES = 1024

/** The keys that point at one video, so it is deleted only with the last of them. */
const refsPathOf = ({ libraryId, videoId }: StreamPointer): string =>
	`_storage-bunny/stream/${libraryId}/${encodeURIComponent(videoId)}.json`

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
 * its video, and a references object per video lists the keys pointing at it.
 */
export const createPointers = (api: StorageApi) => {
	const readRefs = async (pointer: StreamPointer): Promise<string[]> => {
		const bytes = await readSmall(api, refsPathOf(pointer), 1024 * 1024)
		const refs = bytes ? parse(bytes) : undefined
		const keys = (refs as { keys?: unknown } | undefined)?.keys
		return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === 'string') : []
	}

	const writeRefs = (pointer: StreamPointer, keys: string[]) =>
		api.put(refsPathOf(pointer), json({ keys }), { contentType: 'application/json' })

	return {
		/** Writes a pointer at `key` and counts the key as a reference to the video. */
		write: async (key: string, pointer: StreamPointer): Promise<void> => {
			const keys = await readRefs(pointer)
			if (!keys.includes(key)) {
				await writeRefs(pointer, [...keys, key])
			}
			await api.put(key, json({ kind: KIND, ...pointer }), { contentType: 'application/json' })
		},

		/** The pointer stored at `key`, or `undefined` for an ordinary file or a missing key. */
		read: async (key: string): Promise<StreamPointer | undefined> => {
			const bytes = await readSmall(api, key, MAX_POINTER_BYTES)
			const value = bytes
				? (parse(bytes) as Partial<StreamPointer> & { kind?: unknown })
				: undefined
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
			const keys = (await readRefs(pointer)).filter((candidate) => candidate !== key)
			if (keys.length) {
				await writeRefs(pointer, keys)
				return false
			}
			await api.remove(refsPathOf(pointer))
			return true
		},
	}
}

export type Pointers = ReturnType<typeof createPointers>
