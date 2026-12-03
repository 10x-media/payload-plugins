import type { Config } from 'payload'

import { configError } from './options/errors'
import type { NormalizedInstance } from './options/normalize'

/** Key of the registry in the root `config.custom`, which Payload keeps out of the client config. */
export const REGISTRY_KEY = '@10x-media/storage-bunny'

export type Registry = { instances: NormalizedInstance[] }

const registryOf = (config: Pick<Config, 'custom'>): Registry | undefined =>
	config.custom?.[REGISTRY_KEY] as Registry | undefined

/**
 * Adds an adapter instance to the config's registry, so shared endpoints and tasks can find
 * the instance for a collection. `isFirst` tells the caller to register what is shared.
 */
export const registerInstance = (
	config: Config,
	instance: NormalizedInstance
): { config: Config; isFirst: boolean } => {
	const existing = registryOf(config)?.instances ?? []
	for (const slug of instance.collections.keys()) {
		const owner = existing.find((candidate) => candidate.collections.has(slug))
		if (owner) {
			throw configError(
				`collection "${slug}" is configured in two bunnyStorage instances (zones "${owner.zone.zoneName}" and "${instance.zone.zoneName}")`
			)
		}
	}
	const registry: Registry = { instances: [...existing, instance] }
	return {
		config: { ...config, custom: { ...config.custom, [REGISTRY_KEY]: registry } },
		isFirst: existing.length === 0,
	}
}

/** The registered instance that stores `slug`, if any. */
export const findInstanceForCollection = (
	config: Pick<Config, 'custom'>,
	slug: string
): NormalizedInstance | undefined =>
	registryOf(config)?.instances.find((instance) => instance.collections.has(slug))
