import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { bunnyStorage } from '../../src/index'

describeForDb('bunnyStorage loads', { dbs: ['mongo'] }, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [{ slug: 'media', upload: true, fields: [] }],
			configOverrides: {
				storage: [bunnyStorage({ collections: { media: true } })],
			},
		})
	})

	afterAll(async () => {
		await booted.stop()
	})

	it('boots with bunnyStorage in config.storage', () => {
		expect(booted.payload.config.storage.map((adapter) => adapter.name)).toContain('bunny')
	})
})
