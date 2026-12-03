'use client'

import { toast, useConfig, useTranslation } from '@payloadcms/ui'
import type { UploadCollectionSlug } from 'payload'
import type React from 'react'
import { Fragment, type ReactNode, useEffect, useRef } from 'react'

import {
	RELAY_TOKEN_HEADER,
	UPLOAD_DISPATCH_NAME,
	type UploadDispatchData,
} from '../stream/uploadDispatch'

const TUS_CHUNK_SIZE = 50 * 1024 * 1024
const TUS_RETRY_DELAYS = [0, 3_000, 10_000, 30_000, 60_000]

type ProgressMessage = (args: { filename: string; percent: number }) => string

/**
 * A progress toast for one upload, the way Payload shows its own: the user can close it and the
 * upload carries on (WCAG 2.2.2), and it goes away when the upload ends.
 */
const createProgressToast = (message: ProgressMessage, filename: string) => {
	const id = `bunny-storage-upload-${Date.now()}-${Math.random().toString(36).slice(2)}`
	let isHidden = false
	return {
		show: (percent: number) => {
			if (isHidden) {
				return
			}
			toast.loading(message({ filename, percent }), {
				id,
				closeButton: true,
				onDismiss: () => {
					isHidden = true
				},
			})
		},
		done: () => toast.dismiss(id),
	}
}

/** Sends a video to the TUS upload the server opened, resuming it after a dropped connection. */
const uploadOverTus = async (
	file: File,
	data: Extract<UploadDispatchData, { kind: 'tus' }>,
	message: ProgressMessage
) => {
	const { Upload } = await import('tus-js-client')
	const progress = createProgressToast(message, file.name)
	progress.show(0)
	try {
		await new Promise<void>((resolve, reject) => {
			const upload = new Upload(file, {
				uploadUrl: data.uploadUrl,
				headers: data.headers,
				chunkSize: TUS_CHUNK_SIZE,
				retryDelays: TUS_RETRY_DELAYS,
				removeFingerprintOnSuccess: true,
				onProgress: (sent, total) => progress.show(total ? Math.floor((sent / total) * 100) : 0),
				onError: reject,
				onSuccess: () => resolve(),
			})
			upload.start()
		})
	} finally {
		progress.done()
	}
}

/** Sends any other file through the plugin's relay endpoint, which streams it to Storage. */
const uploadThroughRelay = async (args: {
	file: File
	token: string
	url: string
}): Promise<void> => {
	const response = await fetch(args.url, {
		method: 'POST',
		body: args.file,
		credentials: 'include',
		headers: {
			'Content-Type': args.file.type || 'application/octet-stream',
			[RELAY_TOKEN_HEADER]: args.token,
		},
	})
	if (!response.ok) {
		const body = (await response.json().catch(() => undefined)) as
			| { errors?: { message: string }[] }
			| undefined
		throw new Error(
			body?.errors?.map(({ message }) => message).join(', ') ||
				`Upload failed with status ${response.status}`
		)
	}
}

type UploadEvent = CustomEvent<{
	collectionSlug: UploadCollectionSlug
	data?: unknown
	file: File
	reject: (reason?: unknown) => void
	resolve: (value: unknown) => void
}>

type BunnyUploadHandlerProps = {
	children: ReactNode
	collectionSlug: UploadCollectionSlug
	endpointPath?: `/${string}`
}

/**
 * The admin side of the plugin's browser uploads, registered by the storage adapter as an admin
 * provider. It takes the `payload:upload:bunny-storage` events of its collection, as
 * `createClientUploadHandler` from `@payloadcms/plugin-cloud-storage/client` would, and shows the
 * progress of a TUS upload in a toast with Payload's own wording. It resolves with nothing, so
 * Payload saves the document with the signed receipt the instructions carried.
 */
export const BunnyUploadHandler: React.FC<BunnyUploadHandlerProps> = ({
	children,
	collectionSlug,
	endpointPath,
}) => {
	const {
		config: {
			routes: { api },
			serverURL,
		},
	} = useConfig()
	const { t } = useTranslation()
	const messageRef = useRef<ProgressMessage>(() => '')
	messageRef.current = ({ filename, percent }) =>
		t('upload:uploadingFileProgress', { filename, percent })

	useEffect(() => {
		const listener = (event: Event) => {
			const { detail } = event as UploadEvent
			if (detail.collectionSlug !== collectionSlug) {
				return
			}
			event.preventDefault()
			const dispatch = detail.data as UploadDispatchData
			const upload =
				dispatch.kind === 'tus'
					? uploadOverTus(detail.file, dispatch, (args) => messageRef.current(args))
					: uploadThroughRelay({
							file: detail.file,
							token: dispatch.token,
							url: `${serverURL}${api}${endpointPath ?? '/bunny-storage/relay'}`,
						})
			void upload.then(() => detail.resolve(undefined), detail.reject)
		}
		const eventName = `payload:upload:${UPLOAD_DISPATCH_NAME}`
		globalThis.addEventListener(eventName, listener)
		return () => globalThis.removeEventListener(eventName, listener)
	}, [api, collectionSlug, endpointPath, serverURL])

	return <Fragment>{children}</Fragment>
}
