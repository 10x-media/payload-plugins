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
		/** `<auth collection>:<id>` of the user who started the upload, for resuming it. */
		{ name: 'owner', type: 'text' },
	],
})

export type UploadSession = {
	id: number | string
	libraryId: number
	videoId: string
	key: string
	owner?: string | null
	createdAt?: string
}

/** The signed-in user as a session records it, or `undefined` for a request without one. */
export const ownerOf = (req: PayloadRequest): string | undefined => {
	const user = req.user as { collection?: unknown; id?: unknown } | null | undefined
	return user && typeof user.collection === 'string' && user.id !== undefined
		? `${user.collection}:${String(user.id)}`
		: undefined
}

/** Records a browser upload's video, key and user, so cleanup can find it if no document saves it. */
export const openSession = async (
	req: PayloadRequest,
	session: Omit<UploadSession, 'id' | 'owner'>
): Promise<void> => {
	await req.payload.create({
		collection: SESSIONS_SLUG,
		data: { ...session, owner: ownerOf(req) ?? null },
		overrideAccess: true,
		req,
	})
}

/** The open session of a video in a library, if one exists. */
export const findSession = async (
	req: PayloadRequest,
	{ libraryId, videoId }: { libraryId: number; videoId: string }
): Promise<UploadSession | undefined> => {
	const { docs } = await req.payload.db.find<UploadSession>({
		collection: SESSIONS_SLUG,
		where: { and: [{ libraryId: { equals: libraryId } }, { videoId: { equals: videoId } }] },
		limit: 1,
		pagination: false,
		req,
	})
	return docs[0]
}

/**
 * Points a session at another key and starts its age again, so cleanup gives the resumed upload
 * the whole `maxAge` to finish.
 */
export const moveSession = async (
	req: PayloadRequest,
	session: UploadSession,
	key: string
): Promise<void> => {
	await req.payload.db.updateOne({
		collection: SESSIONS_SLUG,
		id: session.id,
		data: { key, createdAt: new Date().toISOString() },
		req,
		returning: false,
	})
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
