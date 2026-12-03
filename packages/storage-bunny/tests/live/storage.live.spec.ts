// biome-ignore-all lint/plugin/noProcessEnv: live test env boundary (dev/.env)
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type BootedPayload, bootPayload } from '@10x-media/payload-test-harness'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createStorageApi } from '../../src/bunny/storageApi'
import { bunnyStorage, type StorageRegion } from '../../src/index'
import { normalizeOptions } from '../../src/options/normalize'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const envFile = path.resolve(dirname, '../../dev/.env')
if (existsSync(envFile)) {
	process.loadEnvFile(envFile)
}

const REQUIRED = [
	'BUNNY_STORAGE_ZONE_NAME',
	'BUNNY_STORAGE_API_KEY',
	'BUNNY_STORAGE_HOSTNAME',
	'BUNNY_PRIVATE_ZONE_NAME',
	'BUNNY_PRIVATE_API_KEY',
	'BUNNY_PRIVATE_HOSTNAME',
	'BUNNY_PRIVATE_TOKEN_SECURITY_KEY',
]
const missing = REQUIRED.filter((name) => !process.env[name])
const env = (name: string): string => process.env[name] ?? ''

const publicZone = () => ({
	zoneName: env('BUNNY_STORAGE_ZONE_NAME'),
	apiKey: env('BUNNY_STORAGE_API_KEY'),
	hostname: env('BUNNY_STORAGE_HOSTNAME'),
	...(process.env.BUNNY_STORAGE_REGION
		? { region: env('BUNNY_STORAGE_REGION') as StorageRegion }
		: {}),
})

const privateZone = () => ({
	zoneName: env('BUNNY_PRIVATE_ZONE_NAME'),
	apiKey: env('BUNNY_PRIVATE_API_KEY'),
	hostname: env('BUNNY_PRIVATE_HOSTNAME'),
	tokenSecurityKey: env('BUNNY_PRIVATE_TOKEN_SECURITY_KEY'),
	...(process.env.BUNNY_PRIVATE_REGION
		? { region: env('BUNNY_PRIVATE_REGION') as StorageRegion }
		: {}),
})

/** Fetches until the CDN answers something other than 404, which a fresh pull can briefly give. */
const fetchSettled = async (url: string, init?: RequestInit): Promise<Response> => {
	let response = await fetch(url, init)
	for (let attempt = 0; attempt < 5 && response.status === 404; attempt++) {
		await new Promise((resolve) => setTimeout(resolve, 1000))
		response = await fetch(url, init)
	}
	return response
}

const bytes = Buffer.from(`storage-bunny live check ${randomUUID()}`)

describe.skipIf(missing.length > 0)('bunnyStorage against a live Bunny zone', () => {
	let booted: BootedPayload
	const prefix = `storage-bunny-live/${randomUUID()}`

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db: 'mongo',
			collections: [
				{ slug: 'media', upload: true, fields: [] },
				{ slug: 'private-files', upload: true, fields: [] },
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: publicZone(),
						collections: { media: { prefix, disablePayloadAccessControl: true } },
					}),
					bunnyStorage({
						storage: privateZone(),
						collections: {
							'private-files': { prefix, disablePayloadAccessControl: true, signedUrls: true },
						},
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	it('uploads, serves from the CDN with ranges, and deletes', async () => {
		const doc = await booted.payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: { data: bytes, mimetype: 'text/plain', name: 'live check.txt', size: bytes.length },
		})
		const url = doc.url ?? ''
		expect(url.startsWith(`https://${env('BUNNY_STORAGE_HOSTNAME')}/`)).toBe(true)

		const full = await fetchSettled(url)
		expect(full.status).toBe(200)
		expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true)

		const partial = await fetch(url, { headers: { Range: 'bytes=0-6' } })
		expect(partial.status).toBe(206)
		expect(await partial.text()).toBe('storage')

		const api = createStorageApi(normalizeOptions({ storage: publicZone(), collections: {} }).zone)
		const key = decodeURIComponent(new URL(url).pathname.slice(1))
		const direct = await api.get(key, new Headers({ Range: 'bytes=0-6' }))
		console.info(
			`[storage-bunny live] Storage API: status ${direct.status}, ETag ${direct.headers.get('ETag') ?? 'none'}, Content-Range ${direct.headers.get('Content-Range') ?? 'none'}, Content-Type ${direct.headers.get('Content-Type') ?? 'none'}`
		)
		await direct.body?.cancel()
		expect([200, 206]).toContain(direct.status)

		await booted.payload.delete({ collection: 'media', id: doc.id, overrideAccess: true })
		const gone = await api.get(key)
		await gone.body?.cancel()
		expect(gone.status).toBe(404)
	})

	it('accepts a signed private URL and rejects a tampered token', async () => {
		const doc = await booted.payload.create({
			collection: 'private-files',
			data: {},
			overrideAccess: true,
			file: { data: bytes, mimetype: 'text/plain', name: 'secret.txt', size: bytes.length },
		})
		const url = doc.url ?? ''
		expect(url).toContain('token=')

		const signed = await fetchSettled(url)
		expect(signed.status).toBe(200)
		expect(Buffer.from(await signed.arrayBuffer()).equals(bytes)).toBe(true)

		const tampered = new URL(url)
		const token = tampered.searchParams.get('token') ?? ''
		tampered.searchParams.set('token', `${token.slice(0, -2)}xx`)
		const rejected = await fetch(tampered)
		await rejected.body?.cancel()
		expect(rejected.status).toBe(403)

		await booted.payload.delete({ collection: 'private-files', id: doc.id, overrideAccess: true })
	})
})
