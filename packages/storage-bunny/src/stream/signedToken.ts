import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Signs and checks short-lived grants with the Payload secret. `purpose` keeps a token minted for
 * one endpoint from being accepted by another.
 */
export const createSignedTokens = <Grant extends { expiresAt: number }>(purpose: string) => {
	const sign = (secret: string, payload: string): string =>
		createHmac('sha256', secret).update(`${purpose}.${payload}`).digest('base64url')

	return {
		/** Signs a grant. */
		create: (secret: string, grant: Grant): string => {
			const payload = Buffer.from(JSON.stringify(grant)).toString('base64url')
			return `${payload}.${sign(secret, payload)}`
		},

		/** The grant of a valid, unexpired token, or `undefined`. */
		verify: (secret: string, token: string, now: number = Date.now()): Grant | undefined => {
			const [payload, signature, extra] = token.split('.')
			if (!payload || !signature || extra !== undefined) {
				return undefined
			}
			const expected = Buffer.from(sign(secret, payload))
			const given = Buffer.from(signature)
			if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
				return undefined
			}
			let grant: Grant
			try {
				grant = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Grant
			} catch {
				return undefined
			}
			return grant.expiresAt * 1000 > now ? grant : undefined
		},
	}
}
