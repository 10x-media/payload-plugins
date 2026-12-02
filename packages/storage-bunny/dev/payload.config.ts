// biome-ignore-all lint/plugin/noProcessEnv: dev app env boundary
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { mongooseAdapter } from '@payloadcms/db-mongodb'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { buildConfig, type CollectionConfig } from 'payload'
import {
	type BunnyStreamOptions,
	type BunnyZoneOptions,
	bunnyStorage,
	type StorageRegion,
} from '../src/index'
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
	group: 'STORAGE' | 'PRIVATE' | 'S3',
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
		...(group === 'S3' ? { s3: true } : {}),
	}
}

const publicZone = zoneFromEnv('STORAGE')
const privateZone = zoneFromEnv('PRIVATE', ['BUNNY_PRIVATE_TOKEN_SECURITY_KEY'])
const s3Zone = zoneFromEnv('S3')
const accountApiKey = process.env.BUNNY_ACCOUNT_API_KEY

/** The Stream library from `BUNNY_STREAM_*` env vars, or `undefined` when one is unset. */
const streamFromEnv = (): BunnyStreamOptions | undefined => {
	const libraryId = Number(process.env.BUNNY_STREAM_LIBRARY_ID)
	const apiKey = process.env.BUNNY_STREAM_API_KEY
	const hostname = process.env.BUNNY_STREAM_HOSTNAME
	const tokenSecurityKey = process.env.BUNNY_STREAM_TOKEN_SECURITY_KEY
	if (!libraryId || !apiKey || !hostname || !tokenSecurityKey) {
		console.info('[storage-bunny dev] Stream is off, set the BUNNY_STREAM_* variables')
		return undefined
	}
	const webhookSecret = process.env.BUNNY_STREAM_WEBHOOK_SECRET
	return {
		libraryId,
		apiKey,
		hostname,
		tokenSecurityKey,
		...(webhookSecret ? { webhookSecret } : {}),
	}
}

const stream = publicZone ? streamFromEnv() : undefined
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

/**
 * Videos only signed-in users may watch: they upload from the browser straight to Stream over
 * TUS, and Payload redirects a reader to the signed playlist.
 */
const videos: CollectionConfig = {
	slug: 'videos',
	upload: { staticDir: path.resolve(dirname, 'uploads/videos') },
	access: { read: ({ req }) => Boolean(req.user) },
	fields: [{ name: 'title', type: 'text' }],
}

/**
 * Files that upload from the browser straight to a zone created with S3: one presigned PUT, or
 * S3 multipart with progress above 8 MB.
 */
const documents: CollectionConfig = {
	slug: 'documents',
	upload: {
		staticDir: path.resolve(dirname, 'uploads/documents'),
		transfer: { multipartThreshold: 8 * 1024 * 1024, preferredSegmentSize: 5 * 1024 * 1024 },
	},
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
	collections: [users, media, privateFiles, videos, documents],
	storage: [
		bunnyStorage({
			storage: publicZone ?? offZone,
			...(stream ? { stream } : {}),
			...(accountApiKey ? { accountApiKey } : {}),
			collections: {
				media: {
					disablePayloadAccessControl: true,
					thumbnail: { sizeName: 'thumbnail' },
					purge: Boolean(accountApiKey),
				},
				videos: stream ? { stream: { statusSync: true }, clientUploads: true } : true,
			},
			disabled: !publicZone,
		}),
		bunnyStorage({
			storage: privateZone ?? offZone,
			collections: { 'private-files': { signedUrls: true } },
			disabled: !privateZone,
		}),
		bunnyStorage({
			storage: s3Zone ?? offZone,
			collections: { documents: { clientUploads: true } },
			disabled: !s3Zone,
		}),
	],
	upload: {
		transformers: [
			sharpTransformer({
				collections: { media: { variants: [{ name: 'thumbnail', width: 400 }] } },
			}),
		],
	},
	jobs: { autoRun: [{ cron: '* * * * *', queue: 'default' }] },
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
