import type { Config } from 'payload'
import { describe, expect, it } from 'vitest'

import { bunnyStorage } from './index'
import { keys } from './translations'

const storage = { zoneName: 'zone', apiKey: 'key', hostname: 'cdn.example.com' }

const fakeConfig = () =>
	({ collections: [{ slug: 'media', upload: true, fields: [] }] }) as unknown as Config

describe('bunnyStorage factory', () => {
	it('returns a storage adapter named bunny for its collections', () => {
		const adapter = bunnyStorage({ storage, collections: { media: true } })
		expect(adapter.name).toBe('bunny')
		expect(adapter.collections).toEqual(['media'])
	})

	it('applies the translations option', async () => {
		const out = await bunnyStorage({
			storage,
			collections: { media: true },
			translations: { de: { [keys.pluginName]: 'Beispiel' } },
		}).init(fakeConfig())
		const i18n = out.i18n?.translations as Record<string, Record<string, Record<string, string>>>
		expect(i18n.de?.storageBunny?.pluginName).toBe('Beispiel')
		expect(i18n.en?.storageBunny?.pluginName).toBe('Storage Bunny')
	})
})
