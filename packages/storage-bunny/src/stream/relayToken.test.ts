import { describe, expect, it } from 'vitest'

import { createRelayToken, verifyRelayToken } from './relayToken'

const grant = {
	collection: 'videos',
	key: 'videos/abc/notes.txt',
	size: 11,
	mimeType: 'text/plain',
	expiresAt: 2_000,
}

describe('relay tokens', () => {
	it('round-trips a grant before it expires', () => {
		const token = createRelayToken('secret', grant)
		expect(verifyRelayToken('secret', token, 1_000_000)).toEqual(grant)
	})

	it('refuses an expired token', () => {
		const token = createRelayToken('secret', grant)
		expect(verifyRelayToken('secret', token, 2_000_000)).toBeUndefined()
	})

	it('refuses a token signed with another secret or changed in transit', () => {
		const token = createRelayToken('secret', grant)
		expect(verifyRelayToken('other', token, 1_000_000)).toBeUndefined()
		const [, signature] = token.split('.')
		const forged = Buffer.from(JSON.stringify({ ...grant, size: 1e9 })).toString('base64url')
		expect(verifyRelayToken('secret', `${forged}.${signature}`, 1_000_000)).toBeUndefined()
		expect(verifyRelayToken('secret', 'garbage', 1_000_000)).toBeUndefined()
	})
})
