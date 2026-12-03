'use client'

import { useFormFields } from '@payloadcms/ui'
import type { UploadFilePreviewClientProps } from 'payload'
import type React from 'react'
import { useState } from 'react'
import { keys } from '../translations/keys'
import { useTranslation } from '../translations/useTranslation'
import { BunnyStreamPlayer } from './BunnyStreamPlayer'
import { useStreamStatus } from './useStreamStatus'

/**
 * Fills the preview box rather than sizing to the video, whose pixel size changes each time the
 * player switches rendition.
 */
const mediaStyle: React.CSSProperties = {
	width: '100%',
	height: '100%',
	objectFit: 'contain',
	borderRadius: 'var(--radius-small)',
	background: 'var(--color-bg)',
}

const noticeStyle: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'center',
	minHeight: '12rem',
	padding: 'var(--spacing-4, 1rem)',
	textAlign: 'center',
	color: 'var(--color-text-secondary, inherit)',
}

/**
 * The admin's file preview for Stream collections: the HLS player once Bunny has encoded the
 * video, a notice while it encodes or after it failed, and the plain file for anything stored in
 * the storage zone.
 */
export const BunnyStreamPreview: React.FC<UploadFilePreviewClientProps> = ({
	fileSrc,
	mimeType,
}) => {
	const { t } = useTranslation()
	const videoId = useFormFields(([fields]) => fields['bunny.videoId']?.value)
	const stored = useFormFields(([fields]) => fields['bunny.status']?.value)
	const status = useStreamStatus(stored)
	const [playbackFailed, setPlaybackFailed] = useState(false)

	if (!videoId) {
		if (mimeType.startsWith('audio/')) {
			// biome-ignore lint/a11y/useMediaCaption: user-uploaded media, captions unknown
			return <audio controls src={fileSrc} style={{ width: '100%' }} />
		}
		// biome-ignore lint/a11y/useMediaCaption: user-uploaded media, captions unknown
		return <video controls src={fileSrc} style={mediaStyle} />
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
			src={fileSrc}
			style={mediaStyle}
		/>
	)
}
