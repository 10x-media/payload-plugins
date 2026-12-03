import { buildStoragePathData, sanitizePrefix } from '@payloadcms/plugin-cloud-storage/utilities'
import type { Payload, UploadCollectionSlug } from 'payload'

import { createStorageApi } from '../bunny/storageApi'
import { configError } from '../options/errors'
import { findInstanceForCollection } from '../registry'
import { createPointers } from './pointers'

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** The object folder of a stored file, joined the way `plugin-cloud-storage` joins it. */
export const objectFolderOf = (
	entry: Record<string, unknown>,
	doc: Record<string, unknown> = entry
): string => {
	const prefix = sanitizePrefix(text(entry.prefix ?? doc.prefix))
	const objectKey = sanitizePrefix(text(entry._objectKey ?? doc._objectKey))
	return prefix && objectKey ? `${prefix}/${objectKey}` : prefix || objectKey
}

export type CreateStreamPointerArgs = {
	payload: Payload
	/** A collection this adapter streams. */
	collection: UploadCollectionSlug
	/**
	 * The stored file the video stands for: a document, or the `version` of one of its versions.
	 * Only `filename`, `prefix` and `_objectKey` are read.
	 */
	doc: { filename?: null | string; prefix?: null | string; _objectKey?: null | string }
	/** The GUID of a video that already exists in the collection's Stream library. */
	videoId: string
}

/**
 * Writes the pointer of a video the adapter did not upload itself, such as one a migration brings
 * in from another setup. The adapter finds a document's video through `bunny.videoId`, but deletes,
 * copies and moves it by its file key, which needs this pointer in the storage zone. It writes
 * nothing to the database: set `bunny.videoId` and `bunny.status` on the document yourself, through
 * `payload.db`, since the fields ignore values sent through the API. Safe to call again for the
 * same file. Answers the key the pointer was written at.
 */
export const createStreamPointer = async ({
	payload,
	collection,
	doc,
	videoId,
}: CreateStreamPointerArgs): Promise<string> => {
	const instance = findInstanceForCollection(payload.config, collection)
	const options = instance?.collections.get(collection)
	if (!instance?.library || !options?.stream) {
		throw configError(`collection "${collection}" does not send videos to a Stream library`)
	}
	if (!doc.filename) {
		throw configError('createStreamPointer needs a document with a filename')
	}
	if (!videoId) {
		throw configError('createStreamPointer needs a videoId')
	}
	const { storageFilePath } = buildStoragePathData({
		collectionPrefix: options.prefix ?? '',
		docPrefix: objectFolderOf(doc),
		filename: doc.filename,
	})
	await createPointers(createStorageApi(instance.zone)).write(storageFilePath, {
		libraryId: instance.library.libraryId,
		videoId,
	})
	return storageFilePath
}
