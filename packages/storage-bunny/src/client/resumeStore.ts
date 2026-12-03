type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const PREFIX = 'bunny-storage:tus:'

/**
 * How long the browser offers an earlier upload back. The server's cleanup deletes the video of
 * an upload no document saved after 48 hours, so an older entry could only fail.
 */
const MAX_AGE_MS = 47 * 60 * 60 * 1000

type Entry = { videoId: string; savedAt: number }

/**
 * The same file picked again: same collection, name, size, type and modification time. The bytes
 * are not read, the same trade-off `tus-js-client` makes; the server still checks the size.
 */
export const fingerprintOf = (
	collection: string,
	file: Pick<File, 'name' | 'size' | 'type' | 'lastModified'>
): string => `${PREFIX}${collection}:${file.size}:${file.lastModified}:${file.type}:${file.name}`

const attempt = <T>(fn: () => T): T | undefined => {
	try {
		return fn()
	} catch {
		return undefined
	}
}

/**
 * Remembers, per file, the Stream video its last unfinished upload went to, so the next save after
 * a reload can ask the server for it back. Storage may be missing or refuse access (private
 * windows, blocked cookies); then nothing is remembered and every upload starts over.
 */
export const createResumeStore = (
	storage: KeyValueStorage | undefined,
	now: () => number = Date.now
) => {
	const forget = (key: string) => {
		attempt(() => storage?.removeItem(key))
	}
	return {
		read: (key: string): string | undefined => {
			const raw = attempt(() => storage?.getItem(key))
			if (!raw) {
				return undefined
			}
			const entry = attempt(() => JSON.parse(raw) as Partial<Entry>)
			if (
				typeof entry?.videoId !== 'string' ||
				typeof entry.savedAt !== 'number' ||
				now() - entry.savedAt >= MAX_AGE_MS
			) {
				forget(key)
				return undefined
			}
			return entry.videoId
		},
		remember: (key: string, videoId: string) => {
			const entry: Entry = { videoId, savedAt: now() }
			attempt(() => storage?.setItem(key, JSON.stringify(entry)))
		},
		forget,
	}
}

/** The browser's `localStorage`, or `undefined` where reading it throws. */
export const browserStorage = (): KeyValueStorage | undefined =>
	attempt(() => globalThis.localStorage) ?? undefined
