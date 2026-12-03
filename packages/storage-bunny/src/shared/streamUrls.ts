export type StreamUrlsArgs = {
	/** The Stream library's pull zone hostname, such as `vz-abc123.b-cdn.net`. */
	hostname: string
	libraryId: number | string
	videoId: string
}

export type StreamUrls = {
	/** The HLS playlist. */
	playlist: string
	/** The still Bunny picks as the poster. */
	thumbnail: string
	/** An animated WebP preview. */
	preview: string
	/** An MP4 rendition of the given height. It exists only with MP4 fallback on in the library. */
	mp4: (height: number) => string
	/** Bunny's own player, for an iframe. */
	embed: string
}

/**
 * The unsigned URLs of a Bunny Stream video, for players and previews of your own. Libraries
 * with token authentication need them signed on the server.
 */
export const getStreamUrls = ({ hostname, libraryId, videoId }: StreamUrlsArgs): StreamUrls => {
	const host = hostname.replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '')
	const base = `https://${host}/${encodeURIComponent(videoId)}`
	return {
		playlist: `${base}/playlist.m3u8`,
		thumbnail: `${base}/thumbnail.jpg`,
		preview: `${base}/preview.webp`,
		mp4: (height) => `${base}/play_${height}p.mp4`,
		embed: `https://player.mediadelivery.net/embed/${encodeURIComponent(String(libraryId))}/${encodeURIComponent(videoId)}`,
	}
}
