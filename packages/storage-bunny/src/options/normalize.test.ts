import type { Config } from 'payload'
import { describe, expect, it } from 'vitest'

import type { BunnyStorageOptions } from '../types'
import { assertCollectionsExist, normalizeOptions } from './normalize'

const API_KEY = 'secret-api-key'

const base = (overrides: Partial<BunnyStorageOptions> = {}): BunnyStorageOptions => ({
	storage: { zoneName: 'zone', apiKey: API_KEY, hostname: 'cdn.example.com' },
	collections: { media: true },
	...overrides,
})

const errorOf = (fn: () => unknown): Error => {
	try {
		fn()
	} catch (err) {
		return err as Error
	}
	throw new Error('expected a throw')
}

describe('normalizeOptions', () => {
	it('defaults the region to de and strips the hostname to a bare host', () => {
		const instance = normalizeOptions(
			base({
				storage: { zoneName: 'zone', apiKey: API_KEY, hostname: 'https://cdn.example.com/' },
			})
		)
		expect(instance.zone).toEqual({
			zoneName: 'zone',
			apiKey: API_KEY,
			hostname: 'cdn.example.com',
			region: 'de',
		})
	})

	it('expands `true` to a collection with every feature off', () => {
		expect(normalizeOptions(base()).collections.get('media')).toEqual({
			slug: 'media',
			disablePayloadAccessControl: false,
			signedUrls: false,
			purge: false,
			thumbnail: false,
		})
	})

	it('gives signed URLs a two-hour default lifetime', () => {
		const instance = normalizeOptions(
			base({
				storage: {
					zoneName: 'zone',
					apiKey: API_KEY,
					hostname: 'cdn.example.com',
					tokenSecurityKey: 'token-key',
				},
				collections: { media: { signedUrls: true } },
			})
		)
		expect(instance.collections.get('media')?.signedUrls).toEqual({ expiresIn: 7200 })
	})

	it.each(['zoneName', 'apiKey', 'hostname'] as const)('requires storage.%s', (field) => {
		const storage = { zoneName: 'zone', apiKey: API_KEY, hostname: 'cdn.example.com', [field]: '' }
		expect(() => normalizeOptions(base({ storage }))).toThrow(
			`[@10x-media/storage-bunny] storage.${field} is required`
		)
	})

	it('rejects signed URLs without a token security key', () => {
		const error = errorOf(() =>
			normalizeOptions(base({ collections: { media: { signedUrls: true } } }))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collections.media.signedUrls needs storage.tokenSecurityKey'
		)
		expect(error.message).not.toContain(API_KEY)
	})

	it('rejects purge without an account API key', () => {
		const error = errorOf(() => normalizeOptions(base({ collections: { media: { purge: true } } })))
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collections.media.purge needs accountApiKey'
		)
		expect(error.message).not.toContain(API_KEY)
	})
})

describe('assertCollectionsExist', () => {
	const config = (collections: Config['collections']) => ({ collections }) as Config

	it('rejects a collection without upload', () => {
		const instance = normalizeOptions(base())
		const error = errorOf(() =>
			assertCollectionsExist(instance, config([{ slug: 'media', fields: [] }]))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collection "media" is not an upload collection'
		)
		expect(error.message).not.toContain(API_KEY)
	})

	it('rejects a collection that does not exist', () => {
		const instance = normalizeOptions(base({ collections: { nope: true } }))
		expect(() => assertCollectionsExist(instance, config([]))).toThrow(
			'[@10x-media/storage-bunny] collection "nope" does not exist'
		)
	})

	it('accepts an upload collection', () => {
		const instance = normalizeOptions(base())
		expect(() =>
			assertCollectionsExist(instance, config([{ slug: 'media', upload: true, fields: [] }]))
		).not.toThrow()
	})
})
