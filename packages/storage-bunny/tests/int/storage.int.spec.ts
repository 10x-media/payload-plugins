import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { bunnyStorage } from '../../src/index'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const collections = [
	{ slug: 'media', upload: true, fields: [] },
	{ slug: 'private-files', upload: true, fields: [] },
	{ slug: 'images', upload: true, fields: [] },
	{ slug: 'stamped-images', upload: true, fields: [] },
	{ slug: 'signed-images', upload: true, fields: [] },
	{
		slug: 'tenant-files',
		upload: true,
		fields: [{ name: 'tenant', type: 'text' as const }],
	},
]

/** Stamped into generated URLs, so a URL built on a read differs from the one stored at upload. */
let urlStamp = 'upload'

/** An 8x8 RGB PNG, so the sharp transformer can make a real variant. */
const PNG_8X8 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAaUlEQVR4nAXBgQAAAAgDwZGMJJJIIokkkgl9d0LCokSLEStORELGpkybMWvOxEKFiyq6mGKLK1JCjZtquplmm2vSQoOHGnqYYYcbMkKLl1p6mWWXW7JCh486+phjjztyQsGhQocJGy4kD0MvdEGxwD80AAAAAElFTkSuQmCC',
	'base64'
)

const pngFile = (name: string) => ({
	data: Buffer.from('png'),
	mimetype: 'image/png',
	name,
	size: 3,
})

const puts = () => bunny.seen.filter((request) => request.method === 'PUT')

describeForDb('bunnyStorage stores files', { dbs: ['mongo'] }, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections,
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone-a', apiKey: 'key-a', hostname: 'cdn-a.example.com' },
						accountApiKey: 'account-key',
						collections: {
							media: { purge: true },
							images: { disablePayloadAccessControl: true, thumbnail: { sizeName: 'thumbnail' } },
							'stamped-images': {
								disablePayloadAccessControl: true,
								thumbnail: { sizeName: 'thumbnail' },
								urlTransform: ({ url }) => `${url}?v=${urlStamp}`,
							},
							'tenant-files': {
								prefix: ({ data }) => `tenants/${String(data?.tenant ?? 'shared')}`,
							},
						},
					}),
					bunnyStorage({
						storage: {
							zoneName: 'zone-b',
							apiKey: 'key-b',
							hostname: 'cdn-b.example.com',
							tokenSecurityKey: 'token-b',
						},
						collections: {
							'private-files': { prefix: 'private' },
							'signed-images': { disablePayloadAccessControl: true, signedUrls: true },
						},
					}),
				],
				upload: {
					transformers: [
						sharpTransformer({
							collections: {
								images: { variants: [{ name: 'thumbnail', width: 4 }] },
								'stamped-images': { variants: [{ name: 'thumbnail', width: 4 }] },
							},
						}),
					],
				},
			},
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	it('reports the bunny adapter on the upload config', () => {
		expect(booted.payload.config.upload.adapters).toContain('bunny')
	})

	it('puts a new file into its zone under an encoded key', async () => {
		await booted.payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: pngFile('a b.png'),
		})
		expect(puts()).toHaveLength(1)
		expect(puts()[0]?.pathname).toMatch(/^\/zone-a\/[^/]+\/a%20b\.png$/)
		expect(puts()[0]?.headers.get('AccessKey')).toBe('key-a')
		expect(puts()[0]?.body.toString()).toBe('png')
	})

	it('puts a file of another instance into that zone under its prefix', async () => {
		await booted.payload.create({
			collection: 'private-files',
			data: {},
			overrideAccess: true,
			file: pngFile('doc.png'),
		})
		expect(puts()).toHaveLength(1)
		expect(puts()[0]?.pathname).toMatch(/^\/zone-b\/private\/[^/]+\/doc\.png$/)
		expect(puts()[0]?.headers.get('AccessKey')).toBe('key-b')
	})

	describe('a prefix function', () => {
		const createTenantFile = (data: Record<string, unknown>, name: string) =>
			booted.payload.create({
				collection: 'tenant-files',
				data,
				overrideAccess: true,
				file: pngFile(name),
			}) as Promise<{ id: number | string; prefix?: string }>

		it("puts a new document's file under the folder it picks from the data", async () => {
			const doc = await createTenantFile({ tenant: 'acme' }, 'seed.png')
			expect(doc.prefix).toBe('tenants/acme')
			expect(puts()).toHaveLength(1)
			expect(puts()[0]?.pathname).toMatch(/^\/zone-a\/tenants\/acme\/[^/]+\/seed\.png$/)
		})

		it('lets the data set a prefix of its own', async () => {
			const doc = await createTenantFile({ tenant: 'acme', prefix: 'imports' }, 'own.png')
			expect(doc.prefix).toBe('imports')
			expect(puts()[0]?.pathname).toMatch(/^\/zone-a\/imports\/[^/]+\/own\.png$/)
		})

		it("keeps a document's folder when its file is replaced", async () => {
			const doc = await createTenantFile({ tenant: 'acme' }, 'first.png')
			bunny.seen.length = 0
			const updated = (await booted.payload.update({
				collection: 'tenant-files',
				id: doc.id,
				data: { tenant: 'globex' },
				overrideAccess: true,
				file: pngFile('second.png'),
			})) as { prefix?: string }
			expect(updated.prefix).toBe('tenants/acme')
			expect(puts()[0]?.pathname).toMatch(/^\/zone-a\/tenants\/acme\/[^/]+\/second\.png$/)
		})
	})

	it('deletes the stored file and purges its CDN URL', async () => {
		const doc = await booted.payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: pngFile('purge me.png'),
		})
		const stored = puts()[0]?.pathname
		bunny.reset()

		await booted.payload.delete({ collection: 'media', id: doc.id, overrideAccess: true })

		const deletes = bunny.seen.filter((request) => request.method === 'DELETE')
		expect(deletes.map((request) => request.pathname)).toEqual([stored])
		const purge = bunny.seen.find((request) => request.host === 'api.bunny.net')
		const purged = new URLSearchParams(purge?.search).get('url') ?? ''
		expect(purged.startsWith('https://cdn-a.example.com/')).toBe(true)
		expect(purged.endsWith('/purge%20me.png*')).toBe(true)
		expect(purge?.headers.get('AccessKey')).toBe('account-key')
	})

	it('points url at the CDN when the CDN serves the collection', async () => {
		const created = await booted.payload.create({
			collection: 'images',
			data: {},
			overrideAccess: true,
			file: { data: PNG_8X8, mimetype: 'image/png', name: 'photo.png', size: PNG_8X8.length },
		})
		const doc = await booted.payload.findByID({
			collection: 'images',
			id: created.id,
			overrideAccess: true,
		})
		expect(doc.url).toMatch(/^https:\/\/cdn-a\.example\.com\/[^/]+\/photo\.png$/)
		const thumbnailUrl = doc.variants?.thumbnail?.url
		expect(thumbnailUrl).toMatch(/^https:\/\/cdn-a\.example\.com\/.+\.png$/)
		expect(doc.thumbnailURL).toBe(thumbnailUrl)
		expect(puts()).toHaveLength(2)
	})

	it('gives a file that is not an image no admin thumbnail, so the admin shows its icon', async () => {
		const created = await booted.payload.create({
			collection: 'images',
			data: {},
			overrideAccess: true,
			file: {
				data: Buffer.from('plain words'),
				mimetype: 'text/plain',
				name: 'notes.txt',
				size: 11,
			},
		})
		const doc = await booted.payload.findByID({
			collection: 'images',
			id: created.id,
			overrideAccess: true,
		})
		expect(doc.url).toMatch(/^https:\/\/cdn-a\.example\.com\/[^/]+\/notes\.txt$/)
		expect(doc.thumbnailURL ?? null).toBeNull()
	})

	it('builds the admin thumbnail on each read, not from the URL stored at upload', async () => {
		urlStamp = 'upload'
		const created = await booted.payload.create({
			collection: 'stamped-images',
			data: {},
			overrideAccess: true,
			file: { data: PNG_8X8, mimetype: 'image/png', name: 'stamped.png', size: PNG_8X8.length },
		})
		urlStamp = 'read'
		const doc = await booted.payload.findByID({
			collection: 'stamped-images',
			id: created.id,
			overrideAccess: true,
		})
		expect(doc.variants?.thumbnail?.url).toMatch(/-4x4\.png\?v=read$/)
		expect(doc.thumbnailURL).toBe(doc.variants?.thumbnail?.url)
	})

	it('turns off cache tags only where the admin shows signed CDN URLs', () => {
		const cacheTags = (slug: string) => booted.payload.collections[slug]?.config.upload.cacheTags
		expect(cacheTags('signed-images')).toBe(false)
		expect(cacheTags('images')).toBe(true)
		expect(cacheTags('private-files')).toBe(true)
	})

	it('streams a file Payload left in a temp file', async () => {
		const tempFilePath = join(tmpdir(), `storage-bunny-${Date.now()}.txt`)
		await writeFile(tempFilePath, 'bytes from disk')
		await booted.payload.create({
			collection: 'private-files',
			data: {},
			overrideAccess: true,
			file: {
				data: Buffer.alloc(0),
				mimetype: 'text/plain',
				name: 'from-disk.txt',
				size: 15,
				tempFilePath,
			},
		})
		expect(puts()).toHaveLength(1)
		expect(puts()[0]?.body.toString()).toBe('bytes from disk')
	})
})

describe('a disabled bunnyStorage instance', () => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db: 'mongo',
			collections: [
				{
					slug: 'media',
					upload: { staticDir: join(tmpdir(), 'storage-bunny-disabled') },
					fields: [],
				},
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: '', apiKey: '', hostname: '' },
						collections: { media: { prefix: 'media' } },
						disabled: true,
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	it('keeps the prefix field and sends nothing to Bunny', async () => {
		const fields = booted.payload.collections.media?.config.fields ?? []
		expect(fields.some((field) => 'name' in field && field.name === 'prefix')).toBe(true)
		await booted.payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: pngFile('local.png'),
		})
		expect(bunny.seen).toHaveLength(0)
	})
})
