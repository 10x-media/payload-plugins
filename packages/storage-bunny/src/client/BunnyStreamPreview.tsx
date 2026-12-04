'use client'

import { useFormFields } from '@payloadcms/ui'
import type { UploadFilePreviewClientProps } from 'payload'
import type React from 'react'
import { StreamPlayback } from './StreamPlayback'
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

type FormFields = Record<string, { value?: unknown } | undefined>

/**
 * A value of the document's `bunny` group. The group's `condition` keeps it out of the edit view,
 * and Payload then holds the whole group as one value under `bunny` instead of a state per field.
 */
const recorded = (fields: FormFields, name: 'status' | 'videoId'): unknown =>
	fields[`bunny.${name}`]?.value ??
	(fields.bunny?.value as Record<string, unknown> | null | undefined)?.[name]

/**
 * The admin's file preview for Stream collections, reading the video from the open form. See
 * `StreamPlayback` for what it shows.
 */
export const BunnyStreamPreview: React.FC<UploadFilePreviewClientProps> = ({
	fileSrc,
	mimeType,
}) => {
	const videoId = useFormFields(([fields]) => recorded(fields, 'videoId'))
	const stored = useFormFields(([fields]) => recorded(fields, 'status'))
	const status = useStreamStatus(stored)
	return (
		<StreamPlayback
			mediaStyle={mediaStyle}
			mimeType={mimeType}
			src={fileSrc}
			status={status}
			videoId={typeof videoId === 'string' && videoId ? videoId : undefined}
		/>
	)
}
