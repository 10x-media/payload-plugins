'use client'

import { createClientUploadHandler } from '@payloadcms/plugin-cloud-storage/client'

import {
	RELAY_TOKEN_HEADER,
	UPLOAD_DISPATCH_NAME,
	type UploadDispatchData,
} from '../stream/uploadDispatch'

const TUS_CHUNK_SIZE = 50 * 1024 * 1024
const TUS_RETRY_DELAYS = [0, 3_000, 10_000, 30_000, 60_000]

/** Sends a video to the TUS upload the server opened, resuming it after a dropped connection. */
const uploadOverTus = async (file: File, data: Extract<UploadDispatchData, { kind: 'tus' }>) => {
	const { Upload } = await import('tus-js-client')
	await new Promise<void>((resolve, reject) => {
		const upload = new Upload(file, {
			uploadUrl: data.uploadUrl,
			headers: data.headers,
			chunkSize: TUS_CHUNK_SIZE,
			retryDelays: TUS_RETRY_DELAYS,
			removeFingerprintOnSuccess: true,
			onError: reject,
			onSuccess: () => resolve(),
		})
		upload.start()
	})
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

/**
 * The admin side of the plugin's browser uploads, registered by the storage adapter. It resolves
 * with nothing, so Payload saves the document with the signed receipt the instructions carried.
 */
export const BunnyUploadHandler = createClientUploadHandler({
	name: UPLOAD_DISPATCH_NAME,
	handler: async ({ apiRoute, data, endpointPath, file, serverURL }) => {
		const dispatch = data as UploadDispatchData
		if (dispatch.kind === 'tus') {
			await uploadOverTus(file, dispatch)
			return undefined
		}
		await uploadThroughRelay({
			file,
			token: dispatch.token,
			url: `${serverURL}${apiRoute}${endpointPath ?? '/bunny-storage/relay'}`,
		})
		return undefined
	},
})
