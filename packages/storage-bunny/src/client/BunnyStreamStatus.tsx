'use client'

import { FieldLabel, Pill, useField } from '@payloadcms/ui'
import type { DefaultCellComponentProps, SelectFieldClientProps } from 'payload'
import type React from 'react'

import { keys } from '../translations/keys'
import { useTranslation } from '../translations/useTranslation'
import { type StreamStatus, streamStatusOf } from './statusPoller'
import { useStreamStatus } from './useStreamStatus'

const styleOf = {
	processing: 'warning',
	ready: 'success',
	failed: 'error',
} as const

const labelOf = {
	processing: keys.statusProcessing,
	ready: keys.statusReady,
	failed: keys.statusFailed,
} as const

const StatusPill: React.FC<{ status: StreamStatus; size?: 'medium' | 'small' }> = ({
	status,
	size,
}) => {
	const { t } = useTranslation()
	return (
		<Pill pillStyle={styleOf[status]} size={size}>
			{t(labelOf[status])}
		</Pill>
	)
}

/**
 * The edit view's `bunny.status`: a read-only badge that follows Bunny while it encodes, sharing
 * the file preview's requests to the status endpoint.
 */
export const BunnyStreamStatusField: React.FC<SelectFieldClientProps> = ({ field, path }) => {
	const { value } = useField<string>({ potentiallyStalePath: path ?? field.name })
	const status = useStreamStatus(value)
	if (!status) {
		return null
	}
	return (
		<div className="field-type">
			<FieldLabel label={field.label} path={path} />
			<StatusPill status={status} />
		</div>
	)
}

/** The list view's `bunny.status` column: a badge, or nothing for a file without a video. */
export const BunnyStreamStatusCell: React.FC<DefaultCellComponentProps> = ({ cellData }) => {
	const status = streamStatusOf(cellData)
	return status ? <StatusPill size="small" status={status} /> : null
}
