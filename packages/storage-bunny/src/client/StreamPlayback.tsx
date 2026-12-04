'use client'

import type React from 'react'
import { useState } from 'react'
import { keys } from '../translations/keys'
import { useTranslation } from '../translations/useTranslation'
import { BunnyStreamPlayer } from './BunnyStreamPlayer'
import type { StreamStatus } from './statusPoller'

const noticeStyle: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'center',
	minHeight: '12rem',
	padding: 'var(--spacing-4, 1rem)',
	textAlign: 'center',
	color: 'var(--color-text-secondary, inherit)',
}

type StreamPlaybackProps = {
	/** The document's Stream video, or `undefined` when its file went to Storage. */
	videoId: string | undefined
	status: StreamStatus | undefined
	/** The file's URL: the HLS playlist for a Stream video, the file itself otherwise. */
	src: string
	mimeType: string
	/** Style of the player or the plain media element. */
	mediaStyle: React.CSSProperties
}

/**
 * What a preview shows for a Stream collection's file: the HLS player once Bunny has encoded the
 * video, a notice while it encodes or after it failed, and a plain player for a file stored in
 * the storage zone.
 */
export const StreamPlayback: React.FC<StreamPlaybackProps> = ({
	videoId,
	status,
	src,
	mimeType,
	mediaStyle,
}) => {
	const { t } = useTranslation()
	const [playbackFailed, setPlaybackFailed] = useState(false)

	if (!videoId) {
		if (mimeType.startsWith('audio/')) {
			// biome-ignore lint/a11y/useMediaCaption: user-uploaded media, captions unknown
			return <audio controls src={src} style={{ width: '100%' }} />
		}
		// biome-ignore lint/a11y/useMediaCaption: user-uploaded media, captions unknown
		return <video controls src={src} style={mediaStyle} />
	}
	if (status === 'failed') {
		return <div style={noticeStyle}>{t(keys.streamFailed)}</div>
	}
	if (status !== 'ready') {
		return <div style={noticeStyle}>{t(keys.streamProcessing)}</div>
	}
	if (playbackFailed) {
		return <div style={noticeStyle}>{t(keys.streamPlaybackFailed)}</div>
	}
	return (
		<BunnyStreamPlayer
			onPlaybackError={() => setPlaybackFailed(true)}
			src={src}
			style={mediaStyle}
		/>
	)
}
