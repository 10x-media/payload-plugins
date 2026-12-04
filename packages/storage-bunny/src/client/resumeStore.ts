type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const PREFIX = 'bunny-storage:tus:'

/**
 * An earlier upload: its video, the TUS upload URL the browser created once it has one, and the
 * moment the server's cleanup may delete the video, after which offering it back could only fail.
 * Only the browser knows the URL, because Bunny keeps an upload on the API node that created it.
 */
type Entry = { videoId: string; uploadUrl?: string; until: number }

/** What the browser needs to pick an earlier upload up again. */
export type RememberedUpload = Pick<Entry, 'videoId' | 'uploadUrl'>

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
 * Remembers, per file, the Stream video and TUS upload its last unfinished upload went to, so the
 * next save after a reload can ask the server for the video back and resume the upload. Storage
 * may be missing or refuse access (private windows, blocked cookies); then nothing is remembered
 * and every upload starts over.
 */
export const createResumeStore = (
	storage: KeyValueStorage | undefined,
	now: () => number = Date.now
) => {
	const forget = (key: string) => {
		attempt(() => storage?.removeItem(key))
	}
	return {
		read: (key: string): RememberedUpload | undefined => {
			const raw = attempt(() => storage?.getItem(key))
			if (!raw) {
				return undefined
			}
			const entry = attempt(() => JSON.parse(raw) as Partial<Entry>)
			if (
				typeof entry?.videoId !== 'string' ||
				typeof entry.until !== 'number' ||
				now() >= entry.until
			) {
				forget(key)
				return undefined
			}
			return typeof entry.uploadUrl === 'string'
				? { videoId: entry.videoId, uploadUrl: entry.uploadUrl }
				: { videoId: entry.videoId }
		},
		remember: (key: string, entry: Entry) => {
			attempt(() => storage?.setItem(key, JSON.stringify(entry)))
		},
		forget,
	}
}

/** The browser's `localStorage`, or `undefined` where reading it throws. */
export const browserStorage = (): KeyValueStorage | undefined =>
	attempt(() => globalThis.localStorage) ?? undefined
