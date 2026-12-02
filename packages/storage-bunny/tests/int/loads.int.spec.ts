import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { createClientConfig, getLocalI18n } from 'payload'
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
				storage: [
					bunnyStorage({
						storage: {
							zoneName: 'zone',
							apiKey: 'secret-api-key',
							hostname: 'cdn.example.com',
							tokenSecurityKey: 'secret-token-key',
						},
						accountApiKey: 'secret-account-key',
						collections: { media: true },
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted.stop()
	})

	it('boots with bunnyStorage in config.storage', () => {
		expect(booted.payload.config.storage.map((adapter) => adapter.name)).toContain('bunny')
	})

	it('keeps zone secrets out of the client config', async () => {
		const { config } = booted.payload
		const clientConfig = createClientConfig({
			config,
			i18n: await getLocalI18n({ config, language: 'en' }),
			importMap: {},
			user: true,
		})
		const serialized = JSON.stringify(clientConfig)
		expect(serialized).not.toContain('secret-api-key')
		expect(serialized).not.toContain('secret-token-key')
		expect(serialized).not.toContain('secret-account-key')
	})
})
