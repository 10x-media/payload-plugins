import { createSignedTokens } from './signedToken'

/** What a relay token lets its holder upload: one file, of one size and type, to one key. */
export type RelayGrant = {
	collection: string
	key: string
	size: number
	mimeType: string
	/** Unix time in seconds after which the token is refused. */
	expiresAt: number
}

const tokens = createSignedTokens<RelayGrant>('storage-bunny:relay')

/** Signs a grant with the Payload secret. */
export const createRelayToken = tokens.create

/** The grant of a valid, unexpired token, or `undefined`. */
export const verifyRelayToken = tokens.verify
