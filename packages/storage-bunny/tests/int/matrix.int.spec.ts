import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { bunnyStorage } from '../../src/index'

describeForDb('bunnyStorage cross-db', {}, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [{ slug: 'media', upload: true, fields: [] }],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone', apiKey: 'key', hostname: 'cdn.example.com' },
						collections: { media: true },
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted.stop()
	})

	it(`boots against ${db}`, () => {
		expect(booted.payload).toBeDefined()
		expect(booted.db).toBe(db)
	})
})
