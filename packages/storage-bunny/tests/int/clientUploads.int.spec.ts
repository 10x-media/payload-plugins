import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { handleEndpoints, type PayloadRequest, type UploadInstructions } from 'payload'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { bunnyStorage } from '../../src/index'
import { SESSIONS_SLUG } from '../../src/stream/sessions'
import { CLEANUP_TASK, cleanUpSessions } from '../../src/stream/tasks'
import type { UploadDispatchData } from '../../src/stream/uploadDispatch'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const open = () => true

type StreamDoc = {
	id: number | string
	bunny?: { videoId?: null | string; status?: null | string }
}

describeForDb('bunnyStorage uploads from the browser', { dbs: ['mongo'] }, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [
				{
					slug: 'clips',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone-a', apiKey: 'key-a', hostname: 'cdn-a.example.com' },
						stream: { libraryId: 42, apiKey: 'library-key', hostname: 'vz-abc.b-cdn.net' },
						collections: {
							clips: { disablePayloadAccessControl: true, stream: true, clientUploads: true },
						},
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	const request = (path: string, init?: RequestInit) =>
		handleEndpoints({
			config: booted.payload.config,
			payloadInstanceCacheKey: booted.cacheKey,
			request: new Request(`http://localhost:3000/api${path}`, init),
		})

	const instructionsFor = async (filename: string, mimeType: string, filesize: number) => {
		const generate = booted.payload.collections.clips?.config.upload.uploadInstructions?.generate
		const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
		const instructions = (await generate?.({
			collectionSlug: 'clips',
			filename,
			filesize,
			mimeType,
			overrideAccess: true,
			req,
		})) as UploadInstructions & { type: 'dispatch'; data: UploadDispatchData }
		return instructions
	}

	/** Saves a document the way the admin does after a browser upload. */
	const save = (file: UploadInstructions['file']) => {
		const form = new FormData()
		form.set('file', JSON.stringify(file))
		form.set('_payload', '{}')
		return request('/clips', { method: 'POST', body: form })
	}

	it('opens a TUS upload for a video and signs its id into the receipt', async () => {
		const instructions = await instructionsFor('big clip.mp4', 'video/mp4', 1000)
		expect(instructions.type).toBe('dispatch')
		expect(instructions.name).toBe('bunny-storage')
		const data = instructions.data
		if (data.kind !== 'tus') {
			throw new Error('expected a TUS upload')
		}
		expect(data.uploadUrl).toMatch(/^https:\/\/video\.bunnycdn\.com\/tusupload\//)
		expect(data.headers.LibraryId).toBe('42')
		expect(JSON.stringify(data)).not.toContain('library-key')
		expect(bunny.videos.has(`42/${data.headers.VideoId}`)).toBe(true)
		expect(instructions.file.uploadReference.signedReceipt).toBeTruthy()
	})

	it('refuses to save a video whose upload has not finished, then saves it once it has', async () => {
		const instructions = await instructionsFor('clip.mp4', 'video/mp4', 1000)
		const videoId = instructions.data.kind === 'tus' ? instructions.data.headers.VideoId : ''

		const early = await save(instructions.file)
		expect(early.status).toBe(400)
		expect(await early.text()).toContain('Uploaded source is not readable')

		bunny.finishTusUpload(42, videoId)
		const saved = await save(instructions.file)
		expect(saved.status).toBe(201)
		const { doc } = (await saved.json()) as { doc: StreamDoc }
		expect(doc.bunny).toEqual({ videoId, status: 'processing' })
	})

	const sessionsFor = async (videoId: string) =>
		(
			await booted.payload.find({
				collection: SESSIONS_SLUG,
				where: { videoId: { equals: videoId } },
				overrideAccess: true,
			})
		).docs

	const videoIdOf = (instructions: { data: UploadDispatchData }) =>
		instructions.data.kind === 'tus' ? instructions.data.headers.VideoId : ''

	it('keeps a session for a video until a document records it', async () => {
		const instructions = await instructionsFor('session.mp4', 'video/mp4', 1000)
		const videoId = videoIdOf(instructions)
		expect(await sessionsFor(videoId)).toHaveLength(1)

		bunny.finishTusUpload(42, videoId)
		expect((await save(instructions.file)).status).toBe(201)
		expect(await sessionsFor(videoId)).toHaveLength(0)
	})

	it('deletes the video and pointer of an upload no document saved, once it is old', async () => {
		const instructions = await instructionsFor('abandoned.mp4', 'video/mp4', 1000)
		const videoId = videoIdOf(instructions)

		await cleanUpSessions(booted.payload)
		expect(bunny.videos.has(`42/${videoId}`)).toBe(true)

		const result = await cleanUpSessions(booted.payload, Date.now() + 49 * 60 * 60 * 1000)
		expect(result.removedVideos).toBeGreaterThanOrEqual(1)
		expect(bunny.videos.has(`42/${videoId}`)).toBe(false)
		expect([...bunny.files.keys()].some((key) => key.endsWith('/abandoned.mp4'))).toBe(false)
		expect(await sessionsFor(videoId)).toHaveLength(0)
	})

	it('keeps a video a document records, even with a stale session', async () => {
		const instructions = await instructionsFor('recorded.mp4', 'video/mp4', 1000)
		const videoId = videoIdOf(instructions)
		bunny.finishTusUpload(42, videoId)
		expect((await save(instructions.file)).status).toBe(201)
		await booted.payload.create({
			collection: SESSIONS_SLUG,
			data: { libraryId: 42, videoId, key: 'stale/recorded.mp4' },
			overrideAccess: true,
		})

		await cleanUpSessions(booted.payload, Date.now() + 49 * 60 * 60 * 1000)
		expect(bunny.videos.has(`42/${videoId}`)).toBe(true)
		expect(await sessionsFor(videoId)).toHaveLength(0)
	})

	it('schedules the cleanup task on the default queue', () => {
		const task = booted.payload.config.jobs.tasks?.find(
			(candidate) => candidate.slug === CLEANUP_TASK
		)
		expect(task?.schedule?.[0]?.queue).toBe('default')
	})

	it('relays a file that is not a video to Storage with a one-time token', async () => {
		const body = 'plain words'
		const instructions = await instructionsFor('notes.txt', 'text/plain', body.length)
		if (instructions.data.kind !== 'relay') {
			throw new Error('expected a relay upload')
		}
		const relay = (token: string) =>
			request('/bunny-storage/relay', {
				method: 'POST',
				body,
				headers: {
					'Content-Type': 'text/plain',
					'Content-Length': String(body.length),
					'X-Bunny-Storage-Token': token,
				},
			})

		expect((await relay('forged.token')).status).toBe(403)
		expect((await relay(instructions.data.token)).status).toBe(204)
		expect((await relay(instructions.data.token)).status).toBe(409)
		const stored = [...bunny.files.entries()].find(([key]) => key.endsWith('/notes.txt'))
		expect(stored?.[1].body.toString()).toBe(body)

		const saved = await save(instructions.file)
		expect(saved.status).toBe(201)
		const { doc } = (await saved.json()) as { doc: StreamDoc }
		expect(doc.bunny?.videoId ?? null).toBeNull()
	})
})
