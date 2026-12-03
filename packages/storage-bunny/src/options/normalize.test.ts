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
			s3: false,
			uploadTimeout: 600_000,
		})
	})

	it('takes upload timeouts from the options and refuses ones that are not positive', () => {
		const instance = normalizeOptions(
			base({
				storage: {
					zoneName: 'zone',
					apiKey: API_KEY,
					hostname: 'cdn.example.com',
					uploadTimeout: 5000,
				},
				stream: { libraryId: 1, apiKey: 'k', hostname: 'vz.b-cdn.net', uploadTimeout: 9000 },
			})
		)
		expect(instance.zone.uploadTimeout).toBe(5000)
		expect(instance.library?.uploadTimeout).toBe(9000)
		expect(() =>
			normalizeOptions(
				base({
					storage: {
						zoneName: 'zone',
						apiKey: API_KEY,
						hostname: 'cdn.example.com',
						uploadTimeout: 0,
					},
				})
			)
		).toThrow('[@10x-media/storage-bunny] storage.uploadTimeout must be a positive whole number')
	})

	it('expands `true` to a collection with every feature off', () => {
		expect(normalizeOptions(base()).collections.get('media')).toEqual({
			slug: 'media',
			disablePayloadAccessControl: false,
			signedUrls: false,
			purge: false,
			thumbnail: false,
			stream: false,
			clientUploads: false,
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

	it('keeps a prefix function apart from a fixed prefix', () => {
		const resolve = () => 'tenants/acme'
		const instance = normalizeOptions(
			base({ collections: { media: { prefix: resolve }, documents: { prefix: 'docs' } } })
		)
		expect(instance.collections.get('media')).toMatchObject({ resolvePrefix: resolve })
		expect(instance.collections.get('media')?.prefix).toBeUndefined()
		expect(instance.collections.get('documents')).toMatchObject({ prefix: 'docs' })
		expect(instance.collections.get('documents')?.resolvePrefix).toBeUndefined()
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

describe('normalizeOptions with a Stream library', () => {
	const STREAM_KEY = 'stream-library-key'
	const library = { libraryId: 42, apiKey: STREAM_KEY, hostname: 'https://vz-abc.b-cdn.net/' }

	it('normalizes the library and gives stream collections their defaults', () => {
		const instance = normalizeOptions(
			base({
				stream: library,
				collections: { media: { disablePayloadAccessControl: true, stream: true } },
			})
		)
		expect(instance.library).toEqual({
			libraryId: 42,
			apiKey: STREAM_KEY,
			hostname: 'vz-abc.b-cdn.net',
			uploadTimeout: 1_800_000,
		})
		expect(instance.tasks).toEqual({
			queue: 'default',
			cleanup: { schedule: '0 3 * * *', maxAge: 172_800 },
			statusSync: { schedule: '*/5 * * * *', maxAge: 604_800 },
		})
		expect(instance.collections.get('media')?.stream).toEqual({
			mimeTypes: ['video/*', 'audio/*'],
			statusSync: false,
			preview: true,
		})
	})

	it('takes stream options from an object', () => {
		const instance = normalizeOptions(
			base({
				stream: library,
				tasks: {
					queue: 'media',
					cleanup: { schedule: '15 2 * * *', maxAge: 3600 },
					statusSync: { schedule: '*/10 * * * *', maxAge: 86_400 },
				},
				collections: {
					media: {
						disablePayloadAccessControl: true,
						stream: { mimeTypes: ['video/mp4'], statusSync: true, preview: false },
					},
				},
			})
		)
		expect(instance.tasks).toEqual({
			queue: 'media',
			cleanup: { schedule: '15 2 * * *', maxAge: 3600 },
			statusSync: { schedule: '*/10 * * * *', maxAge: 86_400 },
		})
		expect(instance.collections.get('media')?.stream).toEqual({
			mimeTypes: ['video/mp4'],
			statusSync: true,
			preview: false,
		})
	})

	it("takes a collection's poster moment over the library's", () => {
		const instance = normalizeOptions(
			base({
				stream: { ...library, thumbnailTime: 2000 },
				collections: {
					media: { disablePayloadAccessControl: true, stream: true },
					reels: { disablePayloadAccessControl: true, stream: { thumbnailTime: 0 } },
				},
			})
		)
		expect(instance.library?.thumbnailTime).toBe(2000)
		expect(instance.collections.get('media')?.stream).toMatchObject({ thumbnailTime: 2000 })
		expect(instance.collections.get('reels')?.stream).toMatchObject({ thumbnailTime: 0 })
	})

	it('rejects a poster moment that is not a whole number of milliseconds', () => {
		expect(() => normalizeOptions(base({ stream: { ...library, thumbnailTime: -1 } }))).toThrow(
			'stream.thumbnailTime must be a whole number of milliseconds, zero or more'
		)
		expect(() =>
			normalizeOptions(
				base({
					stream: library,
					collections: {
						media: { disablePayloadAccessControl: true, stream: { thumbnailTime: 1.5 } },
					},
				})
			)
		).toThrow('collections.media.stream.thumbnailTime must be a whole number')
	})

	it('rejects a cleanup age that is not a positive whole number, and an empty schedule', () => {
		for (const maxAge of [0, -60, 1.5]) {
			expect(() => normalizeOptions(base({ tasks: { cleanup: { maxAge } } }))).toThrow(
				'[@10x-media/storage-bunny] tasks.cleanup.maxAge must be a positive whole number of seconds'
			)
		}
		expect(() => normalizeOptions(base({ tasks: { statusSync: { schedule: ' ' } } }))).toThrow(
			'tasks.statusSync.schedule is required'
		)
		expect(() => normalizeOptions(base({ tasks: { statusSync: { maxAge: -1 } } }))).toThrow(
			'[@10x-media/storage-bunny] tasks.statusSync.maxAge must be a positive whole number'
		)
	})

	it('rejects client uploads on a collection that neither streams nor has an S3 zone', () => {
		const error = errorOf(() =>
			normalizeOptions(base({ stream: library, collections: { media: { clientUploads: true } } }))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collections.media.clientUploads needs storage.s3 (a zone created with S3 compatibility) or stream'
		)
	})

	it('allows client uploads on a zone with S3', () => {
		const instance = normalizeOptions(
			base({
				storage: { zoneName: 'zone', apiKey: API_KEY, hostname: 'cdn.example.com', s3: true },
				collections: { media: { clientUploads: true } },
			})
		)
		expect(instance.zone.s3).toBe(true)
		expect(instance.collections.get('media')?.clientUploads).toBe(true)
	})

	it('accepts S3 in any region, so a region Bunny adds later needs no plugin release', () => {
		const instance = normalizeOptions(
			base({
				storage: {
					zoneName: 'zone',
					apiKey: API_KEY,
					hostname: 'cdn.example.com',
					region: 'br',
					s3: true,
				},
			})
		)
		expect(instance.zone).toMatchObject({ region: 'br', s3: true })
	})

	it('rejects a stream collection without a library', () => {
		const error = errorOf(() =>
			normalizeOptions(base({ collections: { media: { stream: true } } }))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collections.media.stream needs stream (a Bunny Stream library)'
		)
	})

	it('rejects a stream collection behind Payload access control without a token key', () => {
		const error = errorOf(() =>
			normalizeOptions(base({ stream: library, collections: { media: { stream: true } } }))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collections.media.stream needs stream.tokenSecurityKey, or videos stay public at their CDN URL'
		)
	})

	it('rejects a library id that is not a positive integer, without naming the key', () => {
		const error = errorOf(() =>
			normalizeOptions(base({ stream: { ...library, libraryId: Number.NaN } }))
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] stream.libraryId must be a positive integer'
		)
		expect(error.message).not.toContain(STREAM_KEY)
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

	it('accepts upload.mimeTypes on a stream collection that uploads through the server', () => {
		const instance = normalizeOptions(
			base({
				stream: { libraryId: 1, apiKey: 'k', hostname: 'vz.b-cdn.net' },
				collections: { media: { disablePayloadAccessControl: true, stream: true } },
			})
		)
		expect(() =>
			assertCollectionsExist(
				instance,
				config([{ slug: 'media', upload: { mimeTypes: ['video/*'] }, fields: [] }])
			)
		).not.toThrow()
	})

	it('rejects upload.mimeTypes on a stream collection that uploads from the browser', () => {
		const instance = normalizeOptions(
			base({
				stream: { libraryId: 1, apiKey: 'k', hostname: 'vz.b-cdn.net' },
				collections: {
					media: { disablePayloadAccessControl: true, stream: true, clientUploads: true },
				},
			})
		)
		const error = errorOf(() =>
			assertCollectionsExist(
				instance,
				config([{ slug: 'media', upload: { mimeTypes: ['video/*'] }, fields: [] }])
			)
		)
		expect(error.message).toBe(
			'[@10x-media/storage-bunny] collection "media" uploads videos from the browser, so it cannot set upload.mimeTypes: Payload would download each video in full to check it. Drop upload.mimeTypes, or clientUploads.'
		)
	})

	it('accepts an upload collection', () => {
		const instance = normalizeOptions(base())
		expect(() =>
			assertCollectionsExist(instance, config([{ slug: 'media', upload: true, fields: [] }]))
		).not.toThrow()
	})
})
