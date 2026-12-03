import { createSignedTokens } from './signedToken'

/**
 * What a resume token lets the user who asked for the upload do: trade this upload, of one file
 * at one key, for their own earlier upload of the same file.
 */
export type ResumeGrant = {
	collection: string
	libraryId: number
	videoId: string
	key: string
	size: number
	/** The filename the browser sent, before Payload made it safe. */
	filename: string
	docPrefix?: string
	/** Unix time in seconds after which the token is refused. */
	expiresAt: number
}

const tokens = createSignedTokens<ResumeGrant>('storage-bunny:resume')

/** Signs a grant with the Payload secret. */
export const createResumeToken = tokens.create

/** The grant of a valid, unexpired token, or `undefined`. */
export const verifyResumeToken = tokens.verify
