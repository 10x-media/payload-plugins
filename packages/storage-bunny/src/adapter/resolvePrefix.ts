import type { CollectionBeforeChangeHook, PayloadRequest } from 'payload'
import { configError } from '../options/errors'
import type { NormalizedCollection } from '../options/normalize'

const isSet = (value: unknown): value is string => typeof value === 'string' && value !== ''

/**
 * The folder for a new file: the one the caller gave, or else what the collection's `prefix`
 * function picks. Without a function the given folder passes through.
 */
export const resolveDocPrefix = async ({
	collection,
	docPrefix,
	filename,
	req,
	data,
}: {
	collection: NormalizedCollection
	docPrefix: string | undefined
	filename: string
	req: PayloadRequest
	data?: Record<string, unknown>
}): Promise<string | undefined> => {
	if (!collection.resolvePrefix || isSet(docPrefix)) {
		return docPrefix
	}
	const config = req.payload.collections[collection.slug]?.config
	if (!config) {
		return docPrefix
	}
	const prefix = await collection.resolvePrefix({
		collection: config,
		...(data ? { data } : {}),
		filename,
		req,
	})
	if (typeof prefix !== 'string') {
		throw configError(`collections.${collection.slug}.prefix must return a string`)
	}
	return prefix
}

/**
 * Sets `prefix` on a document that gets a file through the server and has no folder yet, before
 * `plugin-cloud-storage` normalizes it. A browser upload's folder is already signed into its
 * receipt, so it is left alone.
 */
export const assignResolvedPrefix =
	(collection: NormalizedCollection): CollectionBeforeChangeHook =>
	async ({ data, originalDoc, req }) => {
		const file = req.file as { name?: string; uploadReference?: unknown } | undefined
		if (!file || file.uploadReference || req.context?.skipCloudStorage) {
			return data
		}
		const stored = (originalDoc as { prefix?: unknown } | undefined)?.prefix
		if (isSet(data.prefix) || isSet(stored)) {
			return data
		}
		data.prefix = await resolveDocPrefix({
			collection,
			docPrefix: undefined,
			filename: typeof data.filename === 'string' ? data.filename : (file.name ?? ''),
			req,
			data,
		})
		return data
	}
