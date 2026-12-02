// biome-ignore-all lint/plugin/noProcessEnv: dev app env boundary
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { buildConfig, type CollectionConfig } from 'payload'
import { type BunnyZoneOptions, bunnyStorage, type StorageRegion } from '../src/index'
import { startMemoryMongo } from './helpers/memoryDb'
import { seedDev } from './helpers/seed'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const migrationDir = path.resolve(dirname, 'migrations')

const envFile = path.resolve(dirname, '.env')
if (existsSync(envFile)) {
	process.loadEnvFile(envFile)
}

const useDb = process.env.DEV_DB === 'postgres' ? 'postgres' : 'mongo'
const autoGenerate = process.env.PAYLOAD_SKIP_AUTOGEN !== '1'

/**
 * A zone from `BUNNY_<group>_*` env vars, or `undefined` (logging what is missing) when a
 * required one is unset, so the dev app still boots without Bunny keys.
 */
const zoneFromEnv = (
	group: 'STORAGE' | 'PRIVATE',
	required: string[] = []
): BunnyZoneOptions | undefined => {
	const names = [
		`BUNNY_${group}_ZONE_NAME`,
		`BUNNY_${group}_API_KEY`,
		`BUNNY_${group}_HOSTNAME`,
		...required,
	]
	const missing = names.filter((name) => !process.env[name])
	if (missing.length > 0) {
		console.info(`[storage-bunny dev] Bunny is off, missing: ${missing.join(', ')}`)
		return undefined
	}
	const region = process.env[`BUNNY_${group}_REGION`]
	const tokenSecurityKey = process.env[`BUNNY_${group}_TOKEN_SECURITY_KEY`]
	return {
		zoneName: process.env[`BUNNY_${group}_ZONE_NAME`] ?? '',
		apiKey: process.env[`BUNNY_${group}_API_KEY`] ?? '',
		hostname: process.env[`BUNNY_${group}_HOSTNAME`] ?? '',
		...(region ? { region: region as StorageRegion } : {}),
		...(tokenSecurityKey ? { tokenSecurityKey } : {}),
	}
}

const publicZone = zoneFromEnv('STORAGE')
const privateZone = zoneFromEnv('PRIVATE', ['BUNNY_PRIVATE_TOKEN_SECURITY_KEY'])
const accountApiKey = process.env.BUNNY_ACCOUNT_API_KEY
const offZone: BunnyZoneOptions = { zoneName: '', apiKey: '', hostname: '' }

const users: CollectionConfig = {
	slug: 'users',
	auth: true,
	admin: { useAsTitle: 'email' },
	fields: [],
}

/** Public images, served straight from the CDN with a thumbnail variant. */
const media: CollectionConfig = {
	slug: 'media',
	upload: { staticDir: path.resolve(dirname, 'uploads/media') },
	access: { read: () => true },
	fields: [{ name: 'alt', type: 'text' }],
}

/** Files only signed-in users may read: Payload checks access, then redirects to a signed URL. */
const privateFiles: CollectionConfig = {
	slug: 'private-files',
	upload: { staticDir: path.resolve(dirname, 'uploads/private-files') },
	access: { read: ({ req }) => Boolean(req.user) },
	fields: [],
}

const db =
	useDb === 'postgres'
		? postgresAdapter({
				migrationDir,
				pool: {
					connectionString:
						process.env.DATABASE_URI_POSTGRES ??
						'postgres://e2e:e2e@localhost:35432/storage-bunny_e2e',
				},
			})
		: mongooseAdapter({
				ensureIndexes: true,
				migrationDir,
				url: process.env.DATABASE_URI_MONGO ?? (await startMemoryMongo()),
			})

export default buildConfig({
	secret: process.env.PAYLOAD_SECRET ?? 'dev-secret-not-for-prod',
	db,
	collections: [users, media, privateFiles],
	storage: [
		bunnyStorage({
			storage: publicZone ?? offZone,
			...(accountApiKey ? { accountApiKey } : {}),
			collections: {
				media: {
					disablePayloadAccessControl: true,
					thumbnail: { sizeName: 'thumbnail' },
					purge: Boolean(accountApiKey),
				},
			},
			disabled: !publicZone,
		}),
		bunnyStorage({
			storage: privateZone ?? offZone,
			collections: { 'private-files': { signedUrls: true } },
			disabled: !privateZone,
		}),
	],
	upload: {
		transformers: [
			sharpTransformer({
				collections: { media: { variants: [{ name: 'thumbnail', width: 400 }] } },
			}),
		],
	},
	telemetry: false,
	onInit: async (payload) => {
		await seedDev(payload)
	},
	typescript: { autoGenerate },
	admin: {
		importMap: {
			autoGenerate,
			baseDir: path.resolve(dirname),
		},
	},
})
