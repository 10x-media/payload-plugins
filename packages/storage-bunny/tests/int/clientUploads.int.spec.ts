import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { handleEndpoints, type PayloadRequest, type UploadInstructions } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { bunnyStorage } from '../../src/index'
import { SESSIONS_SLUG } from '../../src/stream/sessions'
import { CLEANUP_TASK, cleanUpSessions } from '../../src/stream/tasks'
import type { UploadDispatchData } from '../../src/stream/uploadDispatch'
import { RESUME_PATH } from '../../src/stream/uploadDispatch'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const open = () => true

/** The cleanup age these tests configure, in seconds. */
const MAX_AGE = 2 * 60 * 60
const pastMaxAge = () => Date.now() + (MAX_AGE + 60) * 1000

type StreamDoc = {
	id: number | string
	bunny?: { videoId?: null | string; status?: null | string }
}

describeForDb('bunnyStorage uploads from the browser', {}, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [
				{ slug: 'users', auth: true, fields: [] },
				{
					slug: 'clips',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
				{
					slug: 'tenant-clips',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone-a', apiKey: 'key-a', hostname: 'cdn-a.example.com' },
						stream: {
							libraryId: 42,
							apiKey: 'library-key',
							hostname: 'vz-abc.b-cdn.net',
							thumbnailTime: 3000,
						},
						tasks: { cleanup: { schedule: '30 4 * * *', maxAge: MAX_AGE } },
						collections: {
							clips: { disablePayloadAccessControl: true, stream: true, clientUploads: true },
							'tenant-clips': {
								disablePayloadAccessControl: true,
								stream: true,
								clientUploads: true,
								prefix: ({ data, req }) =>
									data ? 'from-data' : `tenants/${String(req.context.tenant)}`,
							},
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

	type InstructionsRequest = {
		filename: string
		mimeType: string
		filesize: number
		context?: object
		docPrefix?: string
	}

	const generateFor = async (
		collectionSlug: 'clips' | 'tenant-clips',
		{ filename, mimeType, filesize, context = {}, docPrefix }: InstructionsRequest
	) => {
		const generate =
			booted.payload.collections[collectionSlug]?.config.upload.uploadInstructions?.generate
		const req = { payload: booted.payload, context } as unknown as PayloadRequest
		return (await generate?.({
			collectionSlug,
			...(docPrefix === undefined ? {} : { docPrefix }),
			filename,
			filesize,
			mimeType,
			overrideAccess: true,
			req,
		})) as UploadInstructions & { type: 'dispatch'; data: UploadDispatchData }
	}

	const instructionsFor = (filename: string, mimeType: string, filesize: number) =>
		generateFor('clips', { filename, mimeType, filesize })

	/** Saves a document the way the admin does after a browser upload. */
	const save = (file: UploadInstructions['file']) => {
		const form = new FormData()
		form.set('file', JSON.stringify(file))
		form.set('_payload', '{}')
		return request('/clips', { method: 'POST', body: form })
	}

	it('signs TUS headers for a video and its id into the receipt, and leaves the upload to the browser', async () => {
		const instructions = await instructionsFor('big clip.mp4', 'video/mp4', 1000)
		expect(instructions.type).toBe('dispatch')
		expect(instructions.name).toBe('bunny-storage')
		const data = instructions.data
		if (data.kind !== 'tus') {
			throw new Error('expected a TUS upload')
		}
		expect(data.endpoint).toBe('https://video.bunnycdn.com/tusupload')
		expect(data.metadata).toEqual({ filetype: 'video/mp4', title: 'big clip.mp4' })
		expect(data.headers.LibraryId).toBe('42')
		expect(bunny.seen.some((request) => request.pathname.startsWith('/tusupload'))).toBe(false)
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

		await cleanUpSessions(booted.payload, { maxAge: MAX_AGE })
		expect(bunny.videos.has(`42/${videoId}`)).toBe(true)

		const result = await cleanUpSessions(booted.payload, { maxAge: MAX_AGE, now: pastMaxAge() })
		expect(result.removedVideos).toBeGreaterThanOrEqual(1)
		expect(bunny.videos.has(`42/${videoId}`)).toBe(false)
		expect([...bunny.files.keys()].some((key) => key.endsWith('/abandoned.mp4'))).toBe(false)
		expect(await sessionsFor(videoId)).toHaveLength(0)
	})

	it('carries on past a session whose video Bunny refuses to delete', async () => {
		const stuck = videoIdOf(await instructionsFor('stuck.mp4', 'video/mp4', 1000))
		const others: string[] = []
		for (let index = 0; index < 51; index++) {
			others.push(videoIdOf(await instructionsFor(`left-${index}.mp4`, 'video/mp4', 1000)))
		}
		bunny.setOverride((request) =>
			request.method === 'DELETE' && request.url.endsWith(`/videos/${stuck}`)
				? new Response(null, { status: 500 })
				: undefined
		)

		const result = await cleanUpSessions(booted.payload, { maxAge: MAX_AGE, now: pastMaxAge() })
		expect(result.failedSessions).toBe(1)
		expect(result.removedVideos).toBeGreaterThanOrEqual(others.length)
		expect(others.filter((videoId) => bunny.videos.has(`42/${videoId}`))).toEqual([])
		expect(await sessionsFor(stuck)).toHaveLength(1)

		bunny.setOverride(undefined)
		await cleanUpSessions(booted.payload, { maxAge: MAX_AGE, now: pastMaxAge() })
		expect(bunny.videos.has(`42/${stuck}`)).toBe(false)
		expect(await sessionsFor(stuck)).toHaveLength(0)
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

		await cleanUpSessions(booted.payload, { maxAge: MAX_AGE, now: pastMaxAge() })
		expect(bunny.videos.has(`42/${videoId}`)).toBe(true)
		expect(await sessionsFor(videoId)).toHaveLength(0)
	})

	it('schedules the cleanup task as the options say, on the default queue', () => {
		const task = booted.payload.config.jobs.tasks?.find(
			(candidate) => candidate.slug === CLEANUP_TASK
		)
		expect(task?.schedule?.[0]).toEqual({ cron: '30 4 * * *', queue: 'default' })
	})

	it("asks Bunny for the poster frame at the library's moment", async () => {
		await instructionsFor('poster.mp4', 'video/mp4', 1000)
		const createRequest = bunny.seen.find((request) => request.pathname === '/library/42/videos')
		expect(JSON.parse(createRequest?.body.toString() ?? '{}')).toEqual({
			title: 'poster.mp4',
			thumbnailTime: 3000,
		})
	})

	it('tells the browser how long it may offer a TUS upload back', async () => {
		const before = Date.now()
		const instructions = await instructionsFor('deadline.mp4', 'video/mp4', 1000)
		if (instructions.data.kind !== 'tus') {
			throw new Error('expected a TUS upload')
		}
		expect(instructions.data.resumeUntil).toBeGreaterThanOrEqual(before + MAX_AGE * 1000)
		expect(instructions.data.resumeUntil).toBeLessThanOrEqual(Date.now() + MAX_AGE * 1000)
	})

	it("signs the folder a collection's prefix function picks into a browser upload", async () => {
		const context = { tenant: 'acme' }
		const video = await generateFor('tenant-clips', {
			filename: 'take.mp4',
			mimeType: 'video/mp4',
			filesize: 1000,
			context,
		})
		expect(video.file.uploadReference.prefix).toBe('tenants/acme')
		const pointer = [...bunny.files.keys()].find((key) => key.endsWith('/take.mp4'))
		expect(pointer).toMatch(/^\/zone-a\/tenants\/acme\/[^/]+\/take\.mp4$/)

		const notes = await generateFor('tenant-clips', {
			filename: 'notes.txt',
			mimeType: 'text/plain',
			filesize: 10,
			context,
		})
		expect(notes.file.uploadReference.prefix).toBe('tenants/acme')

		const given = await generateFor('tenant-clips', {
			filename: 'given.mp4',
			mimeType: 'video/mp4',
			filesize: 1000,
			context,
			docPrefix: 'tenants/globex',
		})
		expect(given.file.uploadReference.prefix).toBe('tenants/globex')
	})

	it('saves a browser upload under the folder its receipt names', async () => {
		const instructions = await generateFor('tenant-clips', {
			filename: 'saved take.mp4',
			mimeType: 'video/mp4',
			filesize: 1000,
			context: { tenant: 'acme' },
		})
		bunny.finishTusUpload(42, videoIdOf(instructions))
		const form = new FormData()
		form.set('file', JSON.stringify(instructions.file))
		form.set('_payload', '{}')
		const response = await request('/tenant-clips', { method: 'POST', body: form })
		expect(response.status).toBe(201)
		const { doc } = (await response.json()) as { doc: { prefix?: string } }
		expect(doc.prefix).toBe('tenants/acme')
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

	describe('resuming a TUS upload after a reload', () => {
		type Account = { token: string; user: Record<string, unknown> }
		const accounts: Record<string, Account> = {}

		beforeAll(async () => {
			for (const name of ['alice', 'bob']) {
				const email = `${name}@example.com`
				await booted.payload.create({
					collection: 'users',
					data: { email, password: 'secret-password' },
					overrideAccess: true,
				})
				const { token, user } = await booted.payload.login({
					collection: 'users',
					data: { email, password: 'secret-password' },
				})
				accounts[name] = {
					token: token ?? '',
					user: { ...(user as unknown as Record<string, unknown>), collection: 'users' },
				}
			}
		})

		const account = (name: string): Account => {
			const found = accounts[name]
			if (!found) {
				throw new Error(`no account ${name}`)
			}
			return found
		}

		/** Upload instructions as the admin asks for them, on behalf of a signed-in user. */
		const instructionsAs = async (name: string, filename: string, filesize: number) => {
			const generate = booted.payload.collections.clips?.config.upload.uploadInstructions?.generate
			const req = {
				payload: booted.payload,
				context: {},
				user: account(name).user,
			} as unknown as PayloadRequest
			const instructions = (await generate?.({
				collectionSlug: 'clips',
				filename,
				filesize,
				mimeType: 'video/mp4',
				req,
			})) as UploadInstructions & { type: 'dispatch'; data: UploadDispatchData }
			if (instructions.data.kind !== 'tus') {
				throw new Error('expected a TUS upload')
			}
			return { ...instructions, data: instructions.data }
		}

		const resume = (name: string, body: Record<string, unknown>) =>
			request(RESUME_PATH, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Cookie: `payload-token=${account(name).token}`,
				},
				body: JSON.stringify(body),
			})

		const saveAs = (name: string, file: UploadInstructions['file']) => {
			const form = new FormData()
			form.set('file', JSON.stringify(file))
			form.set('_payload', '{}')
			return request('/clips', {
				method: 'POST',
				body: form,
				headers: { Cookie: `payload-token=${account(name).token}` },
			})
		}

		it('hands the browser the earlier upload of the same file and drops the new video', async () => {
			const first = await instructionsAs('alice', 'long take.mp4', 1000)
			const previous = first.data.headers.VideoId
			const second = await instructionsAs('alice', 'long take.mp4', 1000)
			const fresh = second.data.headers.VideoId

			const response = await resume('alice', {
				token: second.data.resumeToken,
				previousVideoId: previous,
			})
			expect(response.status).toBe(200)
			const resumed = (await response.json()) as {
				headers: Record<string, string>
				filename: string
				uploadReference: Record<string, unknown>
				resumeUntil: number
			}
			expect(resumed.resumeUntil).toBeGreaterThanOrEqual(first.data.resumeUntil)
			expect(resumed.headers.VideoId).toBe(previous)
			expect(JSON.stringify(resumed)).not.toContain('library-key')

			expect(bunny.videos.has(`42/${fresh}`)).toBe(false)
			expect(await sessionsFor(fresh)).toHaveLength(0)
			expect(await sessionsFor(previous)).toHaveLength(1)

			bunny.finishTusUpload(42, previous)
			const saved = await saveAs('alice', {
				...second.file,
				filename: resumed.filename,
				uploadReference: resumed.uploadReference as UploadInstructions['file']['uploadReference'],
			})
			expect(saved.status).toBe(201)
			const { doc } = (await saved.json()) as { doc: StreamDoc }
			expect(doc.bunny?.videoId).toBe(previous)
			expect(await sessionsFor(previous)).toHaveLength(0)

			const pointers = [...bunny.files.keys()].filter(
				(key) => key.endsWith('/long take.mp4') || key.endsWith('/long%20take.mp4')
			)
			expect(pointers).toHaveLength(1)
		})

		it('refuses an upload cleanup may already have deleted, and renews one it resumes', async () => {
			const first = await instructionsAs('alice', 'old take.mp4', 1000)
			const previous = first.data.headers.VideoId
			const [session] = await sessionsFor(previous)
			const aged = new Date(Date.now() - (MAX_AGE + 60) * 1000).toISOString()
			await booted.payload.db.updateOne({
				collection: SESSIONS_SLUG,
				id: session?.id as number | string,
				data: { createdAt: aged },
				returning: false,
			})
			const second = await instructionsAs('alice', 'old take.mp4', 1000)
			const refused = await resume('alice', {
				token: second.data.resumeToken,
				previousVideoId: previous,
			})
			expect(refused.status).toBe(404)

			const recent = new Date(Date.now() - (MAX_AGE - 60) * 1000).toISOString()
			await booted.payload.db.updateOne({
				collection: SESSIONS_SLUG,
				id: session?.id as number | string,
				data: { createdAt: recent },
				returning: false,
			})
			const third = await instructionsAs('alice', 'old take.mp4', 1000)
			const resumed = await resume('alice', {
				token: third.data.resumeToken,
				previousVideoId: previous,
			})
			expect(resumed.status).toBe(200)
			const [renewed] = await sessionsFor(previous)
			expect(Date.parse(String(renewed?.createdAt))).toBeGreaterThan(Date.parse(recent) + 30_000)
		})

		it("refuses another user's upload", async () => {
			const first = await instructionsAs('alice', 'private.mp4', 1000)
			const second = await instructionsAs('bob', 'private.mp4', 1000)
			const response = await resume('bob', {
				token: second.data.resumeToken,
				previousVideoId: first.data.headers.VideoId,
			})
			expect(response.status).toBe(404)
			expect(bunny.videos.has(`42/${second.data.headers.VideoId}`)).toBe(true)
		})

		it('refuses a video a document already records', async () => {
			const first = await instructionsAs('alice', 'saved.mp4', 1000)
			bunny.finishTusUpload(42, first.data.headers.VideoId)
			expect((await saveAs('alice', first.file)).status).toBe(201)

			const second = await instructionsAs('alice', 'saved.mp4', 1000)
			const response = await resume('alice', {
				token: second.data.resumeToken,
				previousVideoId: first.data.headers.VideoId,
			})
			expect(response.status).toBe(404)
		})

		it('refuses an upload of another size', async () => {
			const first = await instructionsAs('alice', 'trimmed.mp4', 1000)
			const second = await instructionsAs('alice', 'trimmed.mp4', 2000)
			const response = await resume('alice', {
				token: second.data.resumeToken,
				previousVideoId: first.data.headers.VideoId,
			})
			expect(response.status).toBe(409)
		})

		it('refuses a forged token or a request without a user', async () => {
			const first = await instructionsAs('alice', 'forged.mp4', 1000)
			const second = await instructionsAs('alice', 'forged.mp4', 1000)
			const body = { token: second.data.resumeToken, previousVideoId: first.data.headers.VideoId }
			expect((await resume('alice', { ...body, token: 'forged.token' })).status).toBe(403)
			const anonymous = await request(RESUME_PATH, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
			})
			expect(anonymous.status).toBe(403)
		})
	})
})
