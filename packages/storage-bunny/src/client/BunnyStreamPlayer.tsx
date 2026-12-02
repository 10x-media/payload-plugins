'use client'

import type Hls from 'hls.js'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'

const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl'

export type BunnyStreamPlayerProps = Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'src'> & {
	/**
	 * The video's HLS playlist: a Stream document's `url`, signed or on Payload's file route, which
	 * redirects to the signed playlist after its access check.
	 */
	src: string
	/** Called when the playlist or a segment cannot be loaded. */
	onPlaybackError?: (error: Error) => void
}

/**
 * Plays a Bunny Stream video. Browsers that play HLS natively (Safari, iOS) get the playlist as
 * the video's source; others load `hls.js` on demand.
 */
export const BunnyStreamPlayer: React.FC<BunnyStreamPlayerProps> = ({
	src,
	onPlaybackError,
	controls = true,
	playsInline = true,
	...videoProps
}) => {
	const videoRef = useRef<HTMLVideoElement>(null)
	const errorRef = useRef(onPlaybackError)
	errorRef.current = onPlaybackError
	const [nativeSrc, setNativeSrc] = useState<string>()

	useEffect(() => {
		const video = videoRef.current
		if (!video) {
			return
		}
		if (video.canPlayType(HLS_MIME_TYPE)) {
			setNativeSrc(src)
			return
		}
		setNativeSrc(undefined)
		let hls: Hls | undefined
		let cancelled = false
		void import('hls.js').then(({ default: HlsPlayer }) => {
			if (cancelled) {
				return
			}
			if (!HlsPlayer.isSupported()) {
				errorRef.current?.(new Error('This browser cannot play HLS video.'))
				return
			}
			hls = new HlsPlayer()
			hls.on(HlsPlayer.Events.ERROR, (_event, data) => {
				if (data.fatal) {
					errorRef.current?.(new Error(`Playback failed: ${data.details}`))
				}
			})
			hls.loadSource(src)
			hls.attachMedia(video)
		})
		return () => {
			cancelled = true
			hls?.destroy()
		}
	}, [src])

	return (
		<video
			{...videoProps}
			controls={controls}
			playsInline={playsInline}
			ref={videoRef}
			src={nativeSrc}
		/>
	)
}
