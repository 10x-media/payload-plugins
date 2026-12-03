import type { Config } from 'payload'
import { describe, expect, it } from 'vitest'

import { normalizeOptions } from './options/normalize'
import { findInstanceForCollection, REGISTRY_KEY, registerInstance } from './registry'

const instanceFor = (zoneName: string, slugs: string[]) =>
	normalizeOptions({
		storage: { zoneName, apiKey: `${zoneName}-key`, hostname: `${zoneName}.b-cdn.net` },
		collections: Object.fromEntries(slugs.map((slug) => [slug, true])),
	})

describe('registerInstance', () => {
	it('marks only the first instance as first', () => {
		const first = registerInstance({} as Config, instanceFor('zone-a', ['media']))
		const second = registerInstance(first.config, instanceFor('zone-b', ['private-files']))
		expect(first.isFirst).toBe(true)
		expect(second.isFirst).toBe(false)
	})

	it('finds the instance serving each collection', () => {
		const a = instanceFor('zone-a', ['media'])
		const b = instanceFor('zone-b', ['private-files'])
		const { config } = registerInstance(registerInstance({} as Config, a).config, b)
		expect(findInstanceForCollection(config, 'media')).toBe(a)
		expect(findInstanceForCollection(config, 'private-files')).toBe(b)
		expect(findInstanceForCollection(config, 'users')).toBeUndefined()
	})

	it('rejects a collection served by two instances', () => {
		const { config } = registerInstance({} as Config, instanceFor('zone-a', ['media']))
		expect(() => registerInstance(config, instanceFor('zone-b', ['media']))).toThrow(
			'[@10x-media/storage-bunny] collection "media" is configured in two bunnyStorage instances (zones "zone-a" and "zone-b")'
		)
	})

	it('does not mutate the incoming config', () => {
		const incoming = { custom: { other: true } } as unknown as Config
		const { config } = registerInstance(incoming, instanceFor('zone-a', ['media']))
		expect(incoming).toEqual({ custom: { other: true } })
		expect(config.custom?.other).toBe(true)
		expect(config.custom?.[REGISTRY_KEY].instances).toHaveLength(1)
	})
})
