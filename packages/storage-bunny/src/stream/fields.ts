import { APIError, type Field, type FieldHook } from 'payload'

import { keys } from '../translations/keys'
import { labelForKey } from '../translations/server'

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

const CLIENT = '@10x-media/storage-bunny/client'

/**
 * The group a Stream collection records its video in. The id stays hidden; the status shows as a
 * badge in the sidebar of a document with a video, and as a list column and filter.
 */
export const bunnyField = (): Field => ({
	name: 'bunny',
	type: 'group',
	label: labelForKey(keys.streamGroup),
	admin: {
		position: 'sidebar',
		condition: (data) => Boolean((data as { bunny?: BunnyGroup | null }).bunny?.status),
	},
	fields: [
		{
			name: 'videoId',
			type: 'text',
			index: true,
			admin: { hidden: true },
			hooks: { beforeChange: [keepStored('videoId')], beforeDuplicate: [refuseDuplicate] },
		},
		{
			name: 'status',
			type: 'select',
			label: labelForKey(keys.status),
			index: true,
			options: [
				{ label: labelForKey(keys.statusProcessing), value: 'processing' },
				{ label: labelForKey(keys.statusReady), value: 'ready' },
				{ label: labelForKey(keys.statusFailed), value: 'failed' },
			],
			admin: {
				readOnly: true,
				components: {
					Field: `${CLIENT}#BunnyStreamStatusField`,
					Cell: `${CLIENT}#BunnyStreamStatusCell`,
				},
			},
			hooks: { beforeChange: [keepStored('status')] },
		},
	],
})
