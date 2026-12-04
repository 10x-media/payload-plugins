'use client'

import { toast, useConfig, useTranslation } from '@payloadcms/ui'
import type { UploadCollectionSlug } from 'payload'
import type React from 'react'
import { Fragment, type ReactNode, useEffect, useRef } from 'react'
import type { DetailedError } from 'tus-js-client'

import {
	RELAY_TOKEN_HEADER,
	RESUME_PATH,
	type ResumedUpload,
	type ResumeRequest,
	UPLOAD_DISPATCH_NAME,
	type UploadDispatchData,
} from '../stream/uploadDispatch'
import { browserStorage, createResumeStore, fingerprintOf } from './resumeStore'

const TUS_CHUNK_SIZE = 50 * 1024 * 1024
const TUS_RETRY_DELAYS = [0, 3_000, 10_000, 30_000, 60_000]
/** Client errors a TUS request is retried after: tus-js-client's own two, and an unknown upload. */
const TUS_RETRY_STATUSES = new Set([404, 409, 410, 423])

/**
 * Retries what tus-js-client retries by default, and also an upload the API node no longer knows.
 * Bunny keeps an upload only on the node that created it, and DNS may send the browser to another
 * node mid-upload; the retry then finds no upload at its URL and creates one for the same video.
 */
const shouldRetryTus = (error: DetailedError): boolean => {
	const status = error.originalResponse?.getStatus() ?? 0
	const isClientError = status >= 400 && status < 500
	return (
		(!isClientError || TUS_RETRY_STATUSES.has(status)) && globalThis.navigator?.onLine !== false
	)
}

type Messages = {
	uploading: (args: { filename: string; percent: number }) => string
	resuming: (args: { filename: string }) => string
}

/**
 * A progress toast for one upload, the way Payload shows its own: the user can close it and the
 * upload carries on (WCAG 2.2.2), and it goes away when the upload ends.
 */
const createProgressToast = () => {
	const id = `bunny-storage-upload-${Date.now()}-${Math.random().toString(36).slice(2)}`
	let isHidden = false
	return {
		show: (message: string) => {
			if (isHidden) {
				return
			}
			toast.loading(message, {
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

/** Asks the server for the earlier upload of the same file, or `undefined` when it has none. */
const requestResume = async (
	url: string,
	request: ResumeRequest
): Promise<ResumedUpload | undefined> => {
	const response = await fetch(url, {
		method: 'POST',
		credentials: 'include',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(request),
	}).catch(() => undefined)
	return response?.ok ? ((await response.json()) as ResumedUpload) : undefined
}

/**
 * Sends a video over TUS. The browser creates the upload itself, so that the request creating it
 * and the ones sending the bytes reach the same Bunny API node. A dropped connection resumes from
 * Bunny's offset. After a reload, the same file picked again resumes the earlier upload: the
 * browser remembers which video and upload URL each file went to, and the server trades the new
 * video for the earlier one. Resolves with the earlier upload's receipt when it resumed one, else
 * with nothing.
 */
const uploadOverTus = async ({
	collectionSlug,
	data,
	file,
	messages,
	resumeUrl,
	updateFilename,
}: {
	collectionSlug: string
	data: Extract<UploadDispatchData, { kind: 'tus' }>
	file: File
	messages: Messages
	resumeUrl: string
	updateFilename?: (filename: string) => void
}): Promise<Record<string, unknown> | undefined> => {
	const { Upload } = await import('tus-js-client')
	const store = createResumeStore(browserStorage())
	const key = fingerprintOf(collectionSlug, file)
	const previous = store.read(key)
	const resumed =
		previous && previous.videoId !== data.headers.VideoId
			? await requestResume(resumeUrl, {
					token: data.resumeToken,
					previousVideoId: previous.videoId,
				})
			: undefined
	const headers = resumed?.headers ?? data.headers
	const until = resumed?.resumeUntil ?? data.resumeUntil
	const uploadUrl = resumed ? previous?.uploadUrl : undefined
	if (resumed) {
		updateFilename?.(resumed.filename)
	}
	store.remember(key, { videoId: headers.VideoId, ...(uploadUrl ? { uploadUrl } : {}), until })

	const progress = createProgressToast()
	progress.show(
		resumed
			? messages.resuming({ filename: file.name })
			: messages.uploading({ filename: file.name, percent: 0 })
	)
	try {
		await new Promise<void>((resolve, reject) => {
			const upload = new Upload(file, {
				endpoint: data.endpoint,
				...(uploadUrl ? { uploadUrl } : {}),
				headers,
				metadata: resumed ? { ...data.metadata, title: resumed.filename } : data.metadata,
				chunkSize: TUS_CHUNK_SIZE,
				retryDelays: TUS_RETRY_DELAYS,
				storeFingerprintForResuming: false,
				onUploadUrlAvailable: () => {
					if (upload.url) {
						store.remember(key, { videoId: headers.VideoId, uploadUrl: upload.url, until })
					}
				},
				onShouldRetry: shouldRetryTus,
				onProgress: (sent, total) =>
					progress.show(
						messages.uploading({
							filename: file.name,
							percent: total ? Math.floor((sent / total) * 100) : 0,
						})
					),
				onError: reject,
				onSuccess: () => resolve(),
			})
			upload.start()
		})
	} finally {
		progress.done()
	}
	store.forget(key)
	return resumed?.uploadReference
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
	updateFilename?: (value: string) => void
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
 * Payload saves the document with the signed receipt the instructions carried, unless it resumed
 * an earlier upload: then it resolves with that upload's receipt.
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
	const messagesRef = useRef<Messages>({ uploading: () => '', resuming: () => '' })
	messagesRef.current = {
		uploading: ({ filename, percent }) => t('upload:uploadingFileProgress', { filename, percent }),
		resuming: ({ filename }) => t('upload:resumingFile', { filename }),
	}

	useEffect(() => {
		const listener = (event: Event) => {
			const { detail } = event as UploadEvent
			if (detail.collectionSlug !== collectionSlug) {
				return
			}
			event.preventDefault()
			const dispatch = detail.data as UploadDispatchData
			const upload: Promise<unknown> =
				dispatch.kind === 'tus'
					? uploadOverTus({
							collectionSlug,
							data: dispatch,
							file: detail.file,
							messages: messagesRef.current,
							resumeUrl: `${serverURL}${api}${RESUME_PATH}`,
							updateFilename: detail.updateFilename,
						})
					: uploadThroughRelay({
							file: detail.file,
							token: dispatch.token,
							url: `${serverURL}${api}${endpointPath ?? '/bunny-storage/relay'}`,
						})
			void upload.then(detail.resolve, detail.reject)
		}
		const eventName = `payload:upload:${UPLOAD_DISPATCH_NAME}`
		globalThis.addEventListener(eventName, listener)
		return () => globalThis.removeEventListener(eventName, listener)
	}, [api, collectionSlug, endpointPath, serverURL])

	return <Fragment>{children}</Fragment>
}
