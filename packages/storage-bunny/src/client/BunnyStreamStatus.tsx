'use client'

import { Pill } from '@payloadcms/ui'
import type { DefaultCellComponentProps } from 'payload'
import type React from 'react'

import { keys } from '../translations/keys'
import { useTranslation } from '../translations/useTranslation'
import { streamStatusOf } from './statusPoller'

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

/** The list view's `bunny.status` column: a badge, or nothing for a file without a video. */
export const BunnyStreamStatusCell: React.FC<DefaultCellComponentProps> = ({ cellData }) => {
	const { t } = useTranslation()
	const status = streamStatusOf(cellData)
	if (!status) {
		return null
	}
	return (
		<Pill pillStyle={styleOf[status]} size="small">
			{t(labelOf[status])}
		</Pill>
	)
}
