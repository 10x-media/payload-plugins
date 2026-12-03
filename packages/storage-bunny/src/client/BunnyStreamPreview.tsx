'use client'

import { useConfig, useDocumentInfo, useFormFields } from '@payloadcms/ui'
import type { UploadFilePreviewClientProps } from 'payload'
import type React from 'react'
import { useEffect, useState } from 'react'
import { STATUS_PATH } from '../stream/statusPath'
import { keys } from '../translations/keys'
import { useTranslation } from '../translations/useTranslation'
import { BunnyStreamPlayer } from './BunnyStreamPlayer'

const POLL_EVERY_MS = 10_000

type Status = 'processing' | 'ready' | 'failed'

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

const statusOf = (value: unknown): Status | undefined =>
	value === 'processing' || value === 'ready' || value === 'failed' ? value : undefined

/**
 * Asks the plugin's status endpoint while Bunny encodes the video: once when the form opens, then
 * every few seconds. The endpoint asks Bunny and records the outcome, so the preview does not wait
 * for the webhook or the sync job.
 */
const usePolledStatus = (initial: Status | undefined): Status | undefined => {
	const { id, collectionSlug } = useDocumentInfo()
	const {
		config: {
			serverURL,
			routes: { api },
		},
	} = useConfig()
	const [status, setStatus] = useState(initial)

	useEffect(() => {
		setStatus(initial)
	}, [initial])

	useEffect(() => {
		if (status !== 'processing' || id === undefined || !collectionSlug) {
			return
		}
		const query = new URLSearchParams({ collection: collectionSlug, id: String(id) })
		const url = `${serverURL ?? ''}${api}${STATUS_PATH}?${query}`
		const check = () => {
			void fetch(url, { credentials: 'include' })
				.then((response) => (response.ok ? response.json() : undefined))
				.then((body: { status?: unknown } | undefined) => {
					const next = statusOf(body?.status)
					if (next && next !== 'processing') {
						setStatus(next)
					}
				})
				.catch(() => undefined)
		}
		check()
		const timer = setInterval(check, POLL_EVERY_MS)
		return () => clearInterval(timer)
	}, [api, collectionSlug, id, serverURL, status])

	return status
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
	const status = usePolledStatus(statusOf(stored))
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
