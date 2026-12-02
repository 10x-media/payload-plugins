import { APIError, type Field, type FieldHook } from 'payload'

/** Set on `req.context` by the plugin's own status writes, the only writes `bunny` accepts. */
export const STREAM_WRITE_CONTEXT = 'storageBunnyStreamWrite'

/** Where the storage adapter records the `bunny` value of the upload it just handled. */
const UPLOADED_CONTEXT = 'storageBunnyUploaded'

type BunnyGroup = { videoId?: null | string; status?: null | string }

type Context = Record<string, unknown> | undefined

/**
 * Records the `bunny` value a server upload produced. On create the adapter's metadata reaches the
 * document after the field hooks; on update it passes through them, so they let this value by.
 */
export const recordUploadedVideo = (context: Context, collection: string, bunny: BunnyGroup) => {
	if (!context) {
		return
	}
	const uploaded = (context[UPLOADED_CONTEXT] ?? {}) as Record<string, BunnyGroup>
	context[UPLOADED_CONTEXT] = { ...uploaded, [collection]: bunny }
}

/** Keeps the stored value unless the plugin itself wrote this one. */
const keepStored =
	(name: keyof BunnyGroup): FieldHook =>
	({ value, originalDoc, req, collection }) => {
		if (req.context?.[STREAM_WRITE_CONTEXT]) {
			return value
		}
		const uploaded = (req.context?.[UPLOADED_CONTEXT] as Record<string, BunnyGroup> | undefined)?.[
			collection?.slug ?? ''
		]
		if (uploaded && (uploaded[name] ?? null) === (value ?? null)) {
			return value
		}
		const stored = (originalDoc as { bunny?: BunnyGroup | null } | undefined)?.bunny?.[name]
		return stored ?? null
	}

const refuseDuplicate: FieldHook = ({ value }) => {
	if (value) {
		throw new APIError(
			'A document with a Stream video cannot be duplicated: each video belongs to one document. Upload the video again instead.',
			400,
			undefined,
			true
		)
	}
	return value
}

/** The hidden group a Stream collection records its video in. */
export const bunnyField = (): Field => ({
	name: 'bunny',
	type: 'group',
	admin: { hidden: true },
	fields: [
		{
			name: 'videoId',
			type: 'text',
			index: true,
			hooks: { beforeChange: [keepStored('videoId')], beforeDuplicate: [refuseDuplicate] },
		},
		{
			name: 'status',
			type: 'select',
			index: true,
			options: ['processing', 'ready', 'failed'],
			hooks: { beforeChange: [keepStored('status')] },
		},
	],
})
