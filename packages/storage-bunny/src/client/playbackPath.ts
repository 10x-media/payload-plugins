export type PlaybackPath = 'hls.js' | 'native' | 'none'

/**
 * How a browser plays HLS. Media Source decides, not `canPlayType`: Chromium answers "maybe" for
 * the HLS type, but its native path gives no control over the starting rendition, so a video
 * opens at the lowest one and sharpens seconds later. hls.js plays wherever Media Source exists;
 * the native path is left to browsers without it, which on iOS play HLS well.
 */
export const playbackPath = ({
	hasMediaSource,
	canPlayNatively,
}: {
	hasMediaSource: boolean
	canPlayNatively: boolean
}): PlaybackPath => {
	if (hasMediaSource) {
		return 'hls.js'
	}
	return canPlayNatively ? 'native' : 'none'
}
