import type { NormalizedLibrary } from '../options/normalize'
import { getStreamUrls } from '../shared/streamUrls'
import { expiresAtFrom, signCdnUrl } from '../signing/tokenAuth'

type StreamFileUrlArgs = {
	library: NormalizedLibrary
	videoId: string
	file: 'playlist' | 'thumbnail'
	/** Seconds the signature lasts. */
	expiresIn: number
	/** Clock in milliseconds. */
	now: number
}

/**
 * The CDN URL of a video's playlist or thumbnail. With token authentication the token goes into
 * the path and covers the video's folder, so the playlists and segments an HLS player resolves
 * relative to the playlist pass with the same token.
 */
export const streamFileUrl = ({
	library,
	videoId,
	file,
	expiresIn,
	now,
}: StreamFileUrlArgs): string => {
	const urls = getStreamUrls({ hostname: library.hostname, libraryId: library.libraryId, videoId })
	const url = file === 'playlist' ? urls.playlist : urls.thumbnail
	if (!library.tokenSecurityKey) {
		return url
	}
	return signCdnUrl(url, library.tokenSecurityKey, {
		expiresAt: expiresAtFrom(expiresIn, now),
		tokenPath: `/${videoId}/`,
	})
}

/** The Stream video a document records, if any. */
export const videoIdOf = (doc: unknown): string | undefined => {
	const bunny = (doc as { bunny?: { videoId?: unknown } | null } | null | undefined)?.bunny
	return typeof bunny?.videoId === 'string' && bunny.videoId ? bunny.videoId : undefined
}

/** Whether a MIME type matches one of the patterns, where `video/*` matches any video. */
export const matchesMimeType = (mimeType: string, patterns: string[]): boolean => {
	const essence = mimeType.split(';')[0]?.trim().toLowerCase() ?? ''
	return patterns.some((pattern) => {
		const wanted = pattern.trim().toLowerCase()
		return wanted.endsWith('/*') ? essence.startsWith(wanted.slice(0, -1)) : essence === wanted
	})
}
