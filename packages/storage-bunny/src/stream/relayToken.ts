import { createHmac, timingSafeEqual } from 'node:crypto'

/** What a relay token lets its holder upload: one file, of one size and type, to one key. */
export type RelayGrant = {
	collection: string
	key: string
	size: number
	mimeType: string
	/** Unix time in seconds after which the token is refused. */
	expiresAt: number
}

const PURPOSE = 'storage-bunny:relay'

const sign = (secret: string, payload: string): string =>
	createHmac('sha256', secret).update(`${PURPOSE}.${payload}`).digest('base64url')

/** Signs a grant with the Payload secret. */
export const createRelayToken = (secret: string, grant: RelayGrant): string => {
	const payload = Buffer.from(JSON.stringify(grant)).toString('base64url')
	return `${payload}.${sign(secret, payload)}`
}

/** The grant of a valid, unexpired token, or `undefined`. */
export const verifyRelayToken = (
	secret: string,
	token: string,
	now: number = Date.now()
): RelayGrant | undefined => {
	const [payload, signature, extra] = token.split('.')
	if (!payload || !signature || extra !== undefined) {
		return undefined
	}
	const expected = Buffer.from(sign(secret, payload))
	const given = Buffer.from(signature)
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
		return undefined
	}
	let grant: RelayGrant
	try {
		grant = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as RelayGrant
	} catch {
		return undefined
	}
	return grant.expiresAt * 1000 > now ? grant : undefined
}
