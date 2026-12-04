'use client'

import { useConfig, useDocumentInfo } from '@payloadcms/ui'
import { useEffect, useState } from 'react'

import { STATUS_PATH } from '../stream/statusPath'
import { createStatusPoller, type StreamStatus, streamStatusOf } from './statusPoller'

const POLL_EVERY_MS = 10_000

const poller = createStatusPoller({
	every: POLL_EVERY_MS,
	fetchStatus: async (url) => {
		const response = await fetch(url, { credentials: 'include' })
		if (!response.ok) {
			return undefined
		}
		const body = (await response.json()) as { status?: unknown }
		return streamStatusOf(body.status)
	},
})

/** The document a status belongs to, when it is not the open document. */
export type StreamStatusTarget = {
	collection?: string
	id?: number | string
}

/**
 * A document's Stream status: the open document's, or the `target`'s when given. While it is
 * `processing`, asks the plugin's status endpoint at once and every ten seconds after, for as long
 * as the calling component is mounted; the endpoint asks Bunny and records the outcome, so the
 * admin does not wait for the webhook or the sync job.
 */
export const useStreamStatus = (
	stored: unknown,
	target?: StreamStatusTarget
): StreamStatus | undefined => {
	const documentInfo = useDocumentInfo()
	const id = target ? target.id : documentInfo.id
	const collectionSlug = target ? target.collection : documentInfo.collectionSlug
	const {
		config: {
			serverURL,
			routes: { api },
		},
	} = useConfig()
	const initial = streamStatusOf(stored)
	const [status, setStatus] = useState(initial)

	useEffect(() => {
		setStatus(initial)
	}, [initial])

	useEffect(() => {
		if (status !== 'processing' || id === undefined || !collectionSlug) {
			return
		}
		const query = new URLSearchParams({ collection: collectionSlug, id: String(id) })
		return poller.watch(`${serverURL ?? ''}${api}${STATUS_PATH}?${query}`, setStatus)
	}, [api, collectionSlug, id, serverURL, status])

	return status
}
