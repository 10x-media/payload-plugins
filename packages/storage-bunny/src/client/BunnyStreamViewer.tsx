'use client'

import type React from 'react'
import { videoIdOf } from '../shared/videoId'
import { StreamPlayback } from './StreamPlayback'
import { useStreamStatus } from './useStreamStatus'

const frameStyle: React.CSSProperties = {
	display: 'flex',
	alignItems: 'center',
	justifyContent: 'center',
	width: '100%',
	height: '100%',
	minHeight: 0,
}

/** Letterboxes on black, filling the frame whatever rendition the player is on. */
const mediaStyle: React.CSSProperties = {
	display: 'block',
	width: '100%',
	height: '100%',
	objectFit: 'contain',
	background: '#000',
}

export type BunnyStreamViewerProps = {
	/** Slug of the Stream collection the document belongs to. */
	collection?: string
	/** The upload document, as a list row or a relationship holds it: `id` and `bunny` are read. */
	doc: Record<string, unknown>
	mimeType: string
	/** The document's `url`: the HLS playlist for a Stream video. */
	url: string
}

/**
 * Plays a Stream collection's document outside its edit view, such as in a drawer opened from the
 * list. It reads the video and its status from the document it is given rather than from a form,
 * and asks the status endpoint while Bunny encodes, for as long as it is mounted. Its props match
 * `@10x-media/document-preview`'s viewer props, so it can be registered there as the viewer for
 * `video/*`.
 */
export const BunnyStreamViewer: React.FC<BunnyStreamViewerProps> = ({
	collection,
	doc,
	mimeType,
	url,
}) => {
	const id = typeof doc.id === 'string' || typeof doc.id === 'number' ? doc.id : undefined
	const stored = (doc.bunny as { status?: unknown } | null | undefined)?.status
	const status = useStreamStatus(stored, { collection, id })
	return (
		<div style={frameStyle}>
			<StreamPlayback
				mediaStyle={mediaStyle}
				mimeType={mimeType}
				src={url}
				status={status}
				videoId={videoIdOf(doc)}
			/>
		</div>
	)
}
