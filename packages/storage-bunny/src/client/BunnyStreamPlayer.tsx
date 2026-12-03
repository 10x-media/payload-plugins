'use client'

import type Hls from 'hls.js'
import type { HlsConfig } from 'hls.js'
import type React from 'react'
import { useEffect, useRef, useState } from 'react'

import { playbackPath } from './playbackPath'

const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl'

/**
 * hls.js settings the player starts from. It assumes a fast connection until it has measured one,
 * so the first segment is not the lowest rendition, and never fetches a rendition larger than the
 * player. `testBandwidth` is off because hls.js would otherwise load the first segment from the
 * lowest rendition to measure the connection, ignoring the estimate.
 */
const DEFAULT_HLS_CONFIG: Partial<HlsConfig> = {
	abrEwmaDefaultEstimate: 5_000_000,
	testBandwidth: false,
	capLevelToPlayerSize: true,
	startLevel: -1,
}

export type BunnyStreamPlayerProps = Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'src'> & {
	/**
	 * The video's HLS playlist: a Stream document's `url`, signed or on Payload's file route, which
	 * redirects to the signed playlist after its access check.
	 */
	src: string
	/** Called when the playlist or a segment cannot be loaded. */
	onPlaybackError?: (error: Error) => void
	/** hls.js settings, merged over the player's defaults. Not used on the native path. */
	hlsConfig?: Partial<HlsConfig>
}

/**
 * Plays a Bunny Stream video. Wherever Media Source exists it loads `hls.js` once the player
 * scrolls into view; browsers without it that play HLS natively (iOS) get the playlist as the
 * video's source.
 */
export const BunnyStreamPlayer: React.FC<BunnyStreamPlayerProps> = ({
	src,
	onPlaybackError,
	hlsConfig,
	controls = true,
	playsInline = true,
	...videoProps
}) => {
	const videoRef = useRef<HTMLVideoElement>(null)
	const errorRef = useRef(onPlaybackError)
	errorRef.current = onPlaybackError
	const configRef = useRef(hlsConfig)
	configRef.current = hlsConfig
	const [nativeSrc, setNativeSrc] = useState<string>()

	useEffect(() => {
		const video = videoRef.current
		if (!video) {
			return
		}
		const canPlayNatively = video.canPlayType(HLS_MIME_TYPE) !== ''
		const path = playbackPath({ hasMediaSource: 'MediaSource' in window, canPlayNatively })
		if (path === 'none') {
			errorRef.current?.(new Error('This browser cannot play HLS video.'))
			return
		}
		if (path === 'native') {
			setNativeSrc(src)
			return
		}
		setNativeSrc(undefined)

		let hls: Hls | undefined
		let disposed = false
		const attach = () => {
			void import('hls.js')
				.then(({ default: HlsPlayer }) => {
					if (disposed) {
						return
					}
					if (!HlsPlayer.isSupported()) {
						if (canPlayNatively) {
							setNativeSrc(src)
							return
						}
						errorRef.current?.(new Error('This browser cannot play HLS video.'))
						return
					}
					const player = new HlsPlayer({ ...DEFAULT_HLS_CONFIG, ...configRef.current })
					hls = player
					let recovered = false
					player.on(HlsPlayer.Events.ERROR, (_event, data) => {
						if (!data.fatal) {
							return
						}
						// hls.js's two documented recoveries, each worth one attempt: a second fatal error
						// means the stream is not coming back on its own.
						if (!recovered && data.type === HlsPlayer.ErrorTypes.NETWORK_ERROR) {
							recovered = true
							player.startLoad()
							return
						}
						if (!recovered && data.type === HlsPlayer.ErrorTypes.MEDIA_ERROR) {
							recovered = true
							player.recoverMediaError()
							return
						}
						errorRef.current?.(new Error(`Playback failed: ${data.details}`))
					})
					player.loadSource(src)
					player.attachMedia(video)
				})
				.catch((error: unknown) => {
					if (!disposed) {
						errorRef.current?.(error instanceof Error ? error : new Error(String(error)))
					}
				})
		}

		// A page of videos would otherwise have every player buffering segments nobody scrolled to.
		if (typeof IntersectionObserver === 'undefined') {
			attach()
			return () => {
				disposed = true
				hls?.destroy()
			}
		}
		const observer = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) {
				observer.disconnect()
				attach()
			}
		})
		observer.observe(video)
		return () => {
			disposed = true
			observer.disconnect()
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
