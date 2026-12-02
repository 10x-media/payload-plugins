import type { CollectionConfig } from 'payload'
import { describe, expect, it } from 'vitest'

import {
	type NormalizedCollection,
	type NormalizedInstance,
	normalizeOptions,
} from '../options/normalize'
import type { BunnyCollectionOptions } from '../types'
import { createGenerateURL } from './generateURL'

const collectionConfig = { slug: 'media', upload: true, fields: [] } as CollectionConfig

const setup = (options: BunnyCollectionOptions = {}) => {
	const instance: NormalizedInstance = normalizeOptions({
		storage: {
			zoneName: 'zone',
			apiKey: 'key',
			hostname: 'cdn.example.com',
			tokenSecurityKey: 'token-key',
		},
		collections: { media: options },
	})
	const collection = instance.collections.get('media') as NormalizedCollection
	return { instance, collection }
}

describe('createGenerateURL', () => {
	it('encodes each key segment under the pull zone host', async () => {
		const generateURL = createGenerateURL(setup())
		const url = await generateURL({
			collection: collectionConfig,
			data: {},
			filename: 'ü.jpg',
			prefix: 'media/a b',
		})
		expect(url).toBe('https://cdn.example.com/media/a%20b/%C3%BC.jpg')
	})

	it('uses the stored folder, which already starts with the collection prefix', async () => {
		const generateURL = createGenerateURL(setup({ prefix: 'uploads' }))
		const url = await generateURL({
			collection: collectionConfig,
			data: {},
			filename: 'a.png',
			prefix: 'uploads/abc123',
		})
		expect(url).toBe('https://cdn.example.com/uploads/abc123/a.png')
	})

	it('returns what urlTransform makes of the URL', async () => {
		const generateURL = createGenerateURL(
			setup({
				urlTransform: ({ url, data, filename }) => `${url}?v=${String(data.hash)}&f=${filename}`,
			})
		)
		const url = await generateURL({
			collection: collectionConfig,
			data: { hash: 'h1' },
			filename: 'a.png',
			prefix: 'x',
		})
		expect(url).toBe('https://cdn.example.com/x/a.png?v=h1&f=a.png')
	})

	it('signs the URL when the CDN serves the collection directly', async () => {
		const generateURL = createGenerateURL({
			...setup({ disablePayloadAccessControl: true, signedUrls: { expiresIn: 60 } }),
			now: () => 1_700_000_000_000,
		})
		const url = await generateURL({
			collection: collectionConfig,
			data: {},
			filename: 'a.png',
			prefix: 'x',
		})
		expect(url).toMatch(/^https:\/\/cdn\.example\.com\/x\/a\.png\?token=[\w-]+&expires=1700000060$/)
	})

	it('leaves signing to the file route when Payload checks access', async () => {
		const generateURL = createGenerateURL({
			...setup({ signedUrls: true }),
			now: () => 1_700_000_000_000,
		})
		const url = await generateURL({
			collection: collectionConfig,
			data: {},
			filename: 'a.png',
			prefix: 'x',
		})
		expect(url).toBe('https://cdn.example.com/x/a.png')
	})
})
