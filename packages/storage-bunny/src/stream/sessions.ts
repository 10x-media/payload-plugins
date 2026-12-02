import type { CollectionConfig, PayloadRequest } from 'payload'

/** Hidden collection of browser uploads that have a Stream video but no saved document yet. */
export const SESSIONS_SLUG = 'bunny-storage-upload-sessions'

const closed = () => false

export const sessionsCollection = (): CollectionConfig => ({
	slug: SESSIONS_SLUG,
	admin: { hidden: true },
	access: { create: closed, read: closed, update: closed, delete: closed },
	timestamps: true,
	fields: [
		{ name: 'libraryId', type: 'number', required: true, index: true },
		{ name: 'videoId', type: 'text', required: true, index: true },
		{ name: 'key', type: 'text', required: true },
	],
})

export type UploadSession = { id: number | string; libraryId: number; videoId: string; key: string }

/** Records a browser upload's video and key, so cleanup can find it if no document saves it. */
export const openSession = async (
	req: PayloadRequest,
	session: Omit<UploadSession, 'id'>
): Promise<void> => {
	await req.payload.create({ collection: SESSIONS_SLUG, data: session, overrideAccess: true, req })
}

/** Forgets the sessions of a video a document now records. */
export const closeSessions = async (req: PayloadRequest, videoId: string): Promise<void> => {
	await req.payload.delete({
		collection: SESSIONS_SLUG,
		where: { videoId: { equals: videoId } },
		overrideAccess: true,
		req,
	})
}
