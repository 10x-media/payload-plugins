import { createHmac } from 'node:crypto'
import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { handleEndpoints, type PayloadRequest, type UploadCollectionSlug } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { bunnyStorage, createStreamPointer } from '../../src/index'
import { STATUS_SYNC_TASK, syncStatuses } from '../../src/stream/tasks'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const box = (type: string, content = Buffer.alloc(0)): Buffer => {
	const header = Buffer.alloc(8)
	header.writeUInt32BE(content.length + 8)
	header.write(type, 4, 4, 'latin1')
	return Buffer.concat([header, content])
}

/** A small MP4 that passes Payload's ISO base media check: `ftyp`, then `mdat`. */
const MP4 = Buffer.concat([
	box('ftyp', Buffer.concat([Buffer.from('mp42'), Buffer.alloc(4), Buffer.from('mp42')])),
	box('mdat', Buffer.from('frames')),
])

const videoFile = (name: string) => ({ data: MP4, mimetype: 'video/mp4', name, size: MP4.length })
const textFile = (name: string) => ({
	data: Buffer.from('plain words'),
	mimetype: 'text/plain',
	name,
	size: 11,
})

const LIBRARY = { libraryId: 42, apiKey: 'library-key', hostname: 'vz-abc.b-cdn.net' }
const WEBHOOK_SECRET = 'read-only-key'

type StreamDoc = {
	id: number | string
	url?: string
	thumbnailURL?: string | null
	filename?: string
	bunny?: { videoId?: string | null; status?: string | null }
}

describeForDb('bunnyStorage streams videos', {}, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [
				{ slug: 'videos', upload: true, fields: [] },
				{ slug: 'private-videos', upload: true, access: { read: () => true }, fields: [] },
				{ slug: 'versioned-videos', upload: true, versions: true, fields: [] },
				{ slug: 'synced-videos', upload: true, fields: [] },
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone-a', apiKey: 'key-a', hostname: 'cdn-a.example.com' },
						stream: {
							...LIBRARY,
							tokenSecurityKey: 'stream-token-key',
							webhookSecret: WEBHOOK_SECRET,
						},
						collections: {
							videos: { disablePayloadAccessControl: true, stream: true },
							'private-videos': { stream: { thumbnailTime: 1500 } },
							'versioned-videos': { disablePayloadAccessControl: true, stream: true },
							'synced-videos': { disablePayloadAccessControl: true, stream: { statusSync: true } },
						},
					}),
				],
			},
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	const create = async (collection: string, file: ReturnType<typeof videoFile>) =>
		(await booted.payload.create({
			collection,
			data: {},
			overrideAccess: true,
			file,
		})) as unknown as StreamDoc

	const pointerKeys = () =>
		[...bunny.files.keys()].filter(
			(key) => key.startsWith('/zone-a/') && !key.includes('_storage-bunny')
		)

	describe('server uploads', () => {
		it('sends a video to the Stream library and records it on the document', async () => {
			const doc = await create('videos', videoFile('clip.mp4'))

			expect(doc.bunny).toEqual({ videoId: expect.stringMatching(/^video-/), status: 'processing' })
			const video = bunny.videos.get(`42/${doc.bunny?.videoId}`)
			expect(video?.bytes).toBe(MP4.length)
			const createRequest = bunny.seen.find((request) => request.pathname === '/library/42/videos')
			expect(createRequest?.headers.get('AccessKey')).toBe('library-key')
			expect(JSON.parse(createRequest?.body.toString() ?? '{}')).toEqual({ title: 'clip.mp4' })
		})

		it("asks Bunny for the poster frame at the collection's moment", async () => {
			await create('private-videos', videoFile('poster.mp4'))
			const createRequest = bunny.seen.find((request) => request.pathname === '/library/42/videos')
			expect(JSON.parse(createRequest?.body.toString() ?? '{}')).toEqual({
				title: 'poster.mp4',
				thumbnailTime: 1500,
			})
		})

		it('keeps a pointer to the video at the file key instead of the bytes', async () => {
			const doc = await create('videos', videoFile('pointed.mp4'))
			const key = pointerKeys().find((candidate) => candidate.endsWith('/pointed.mp4'))
			const stored = JSON.parse(bunny.files.get(key ?? '')?.body.toString() ?? '{}')
			expect(stored).toMatchObject({ libraryId: 42, videoId: doc.bunny?.videoId })
		})

		it('puts a file that is not a video into the Storage zone', async () => {
			const doc = await create('videos', textFile('notes.txt'))
			expect(doc.bunny?.videoId ?? null).toBeNull()
			const key = pointerKeys().find((candidate) => candidate.endsWith('/notes.txt'))
			expect(bunny.files.get(key ?? '')?.body.toString()).toBe('plain words')
		})

		it('clears the video when the file is replaced by one that is not a video', async () => {
			const doc = await create('videos', videoFile('replaced.mp4'))
			const updated = (await booted.payload.update({
				collection: 'videos',
				id: doc.id,
				data: {},
				overrideAccess: true,
				file: textFile('replacement.txt'),
			})) as unknown as StreamDoc
			expect(updated.bunny?.videoId ?? null).toBeNull()
			expect(updated.bunny?.status ?? null).toBeNull()
		})
	})

	describe('what clients may write', () => {
		it('ignores a videoId or status sent with the data', async () => {
			const doc = await create('videos', videoFile('guarded.mp4'))
			const updated = (await booted.payload.update({
				collection: 'videos',
				id: doc.id,
				data: { bunny: { videoId: 'someone-else', status: 'ready' } },
				overrideAccess: true,
			})) as unknown as StreamDoc
			expect(updated.bunny).toEqual(doc.bunny)

			const created = (await booted.payload.create({
				collection: 'videos',
				data: { bunny: { videoId: 'someone-else', status: 'ready' } },
				overrideAccess: true,
				file: textFile('claim.txt'),
			})) as unknown as StreamDoc
			expect(created.bunny?.videoId ?? null).toBeNull()
		})

		it('refuses to duplicate a document with a video, before writing anything', async () => {
			const doc = await create('videos', videoFile('original.mp4'))
			const videosBefore = bunny.videos.size
			const docsBefore = (
				await booted.payload.count({ collection: 'videos', overrideAccess: true })
			).totalDocs

			await expect(
				booted.payload.duplicate({ collection: 'videos', id: doc.id, overrideAccess: true })
			).rejects.toThrow('cannot be duplicated')

			expect(bunny.videos.size).toBe(videosBefore)
			expect(
				(await booted.payload.count({ collection: 'videos', overrideAccess: true })).totalDocs
			).toBe(docsBefore)
		})
	})

	describe('URLs', () => {
		it('points url at the signed playlist when the CDN serves the collection', async () => {
			const doc = await create('videos', videoFile('direct.mp4'))
			const url = new URL(doc.url ?? '')
			expect(url.host).toBe('vz-abc.b-cdn.net')
			expect(url.pathname).toMatch(
				new RegExp(`^/bcdn_token=[^/]+/${doc.bunny?.videoId}/playlist\\.m3u8$`)
			)
			expect(doc.thumbnailURL).toMatch(
				new RegExp(
					`^https://vz-abc\\.b-cdn\\.net/bcdn_token=[^/]+/${doc.bunny?.videoId}/thumbnail\\.jpg$`
				)
			)
		})

		it('gives audio no Stream thumbnail, since Bunny answers with a generic glyph', () => {
			const thumbnail = booted.payload.collections.videos?.config.upload.adminThumbnail
			if (typeof thumbnail !== 'function') {
				throw new Error('expected an adminThumbnail function')
			}
			const bunny = { videoId: 'video-1', status: 'ready' }
			expect(thumbnail({ doc: { mimeType: 'audio/mpeg', bunny } })).toBeNull()
			expect(thumbnail({ doc: { mimeType: 'video/mp4', bunny } })).toMatch(
				/^https:\/\/vz-abc\.b-cdn\.net\/bcdn_token=[^/]+\/video-1\/thumbnail\.jpg$/
			)
		})

		it('redirects a reader of an access-controlled video to its signed playlist', async () => {
			const doc = await create('private-videos', videoFile('private.mp4'))
			const response = await handleEndpoints({
				config: booted.payload.config,
				payloadInstanceCacheKey: booted.cacheKey,
				request: new Request(
					`http://localhost:3000/api/private-videos/file/${encodeURIComponent(doc.filename ?? '')}`
				),
			})
			expect(response.status).toBe(302)
			expect(response.headers.get('Cache-Control')).toBe('no-store')
			expect(response.headers.get('Location')).toMatch(
				new RegExp(
					`^https://vz-abc\\.b-cdn\\.net/bcdn_token=[^/]+/${doc.bunny?.videoId}/playlist\\.m3u8$`
				)
			)
		})

		it('signs the thumbnail of an access-controlled video for a reader of the document', async () => {
			const doc = await create('private-videos', videoFile('private-thumb.mp4'))
			expect(doc.url).toMatch(/^\/api\/private-videos\/file\//)
			expect(doc.thumbnailURL).toMatch(
				new RegExp(
					`^https://vz-abc\\.b-cdn\\.net/bcdn_token=[^/]+/${doc.bunny?.videoId}/thumbnail\\.jpg$`
				)
			)
		})
	})

	describe('replacing', () => {
		const replace = async (collection: string, id: number | string, name: string) =>
			(await booted.payload.update({
				collection,
				id,
				data: {},
				overrideAccess: true,
				file: videoFile(name),
			})) as unknown as StreamDoc

		it('keeps the old video while a version still uses it', async () => {
			const doc = await create('versioned-videos', videoFile('kept.mp4'))
			const updated = await replace('versioned-videos', doc.id, 'newer.mp4')

			expect(updated.bunny?.videoId).not.toBe(doc.bunny?.videoId)
			expect(bunny.videos.has(`42/${doc.bunny?.videoId}`)).toBe(true)
		})
	})

	describe('status webhook', () => {
		const webhook = (event: Record<string, unknown>, secret = WEBHOOK_SECRET) => {
			const body = JSON.stringify(event)
			return handleEndpoints({
				config: booted.payload.config,
				payloadInstanceCacheKey: booted.cacheKey,
				request: new Request('http://localhost:3000/api/bunny-storage/stream/webhook', {
					method: 'POST',
					body,
					headers: {
						'Content-Type': 'application/json',
						'X-BunnyStream-Signature-Version': 'v1',
						'X-BunnyStream-Signature-Algorithm': 'hmac-sha256',
						'X-BunnyStream-Signature': createHmac('sha256', secret).update(body).digest('hex'),
					},
				}),
			})
		}

		const read = async (collection: string, id: number | string) =>
			(await booted.payload.findByID({
				collection,
				id,
				overrideAccess: true,
			})) as unknown as StreamDoc & { updatedAt: string }

		it('refuses an event signed with another key', async () => {
			const doc = await create('videos', videoFile('unsigned.mp4'))
			const response = await webhook(
				{ VideoLibraryId: 42, VideoGuid: doc.bunny?.videoId, Status: 3 },
				'someone-else'
			)
			expect(response.status).toBe(401)
			expect((await read('videos', doc.id)).bunny?.status).toBe('processing')
		})

		it('records a finished video without touching updatedAt', async () => {
			const doc = await create('videos', videoFile('finished.mp4'))
			const before = await read('videos', doc.id)
			const response = await webhook({
				VideoLibraryId: 42,
				VideoGuid: doc.bunny?.videoId,
				Status: 3,
			})
			expect(response.status).toBe(200)
			const after = await read('videos', doc.id)
			expect(after.bunny?.status).toBe('ready')
			expect(after.updatedAt).toBe(before.updatedAt)
		})

		it('keeps an outcome when a late processing event arrives', async () => {
			const doc = await create('videos', videoFile('late.mp4'))
			await webhook({ VideoLibraryId: 42, VideoGuid: doc.bunny?.videoId, Status: 5 })
			await webhook({ VideoLibraryId: 42, VideoGuid: doc.bunny?.videoId, Status: 1 })
			expect((await read('videos', doc.id)).bunny?.status).toBe('failed')
		})

		it('asks Bunny to retry when no document records the video yet', async () => {
			const response = await webhook({ VideoLibraryId: 42, VideoGuid: 'not-saved-yet', Status: 3 })
			expect(response.status).toBe(503)
		})

		it('writes the status into the versions that record the video', async () => {
			const doc = await create('versioned-videos', videoFile('versioned.mp4'))
			await webhook({ VideoLibraryId: 42, VideoGuid: doc.bunny?.videoId, Status: 3 })
			const versions = await booted.payload.findVersions({
				collection: 'versioned-videos',
				where: { parent: { equals: doc.id } },
				overrideAccess: true,
			})
			const statuses = versions.docs.map(
				(row) => (row.version as unknown as StreamDoc).bunny?.status
			)
			expect(statuses.length).toBeGreaterThan(0)
			expect(new Set(statuses)).toEqual(new Set(['ready']))
		})
	})

	describe('admin preview', () => {
		it('plays the MIME types it sends to Stream in the file preview', () => {
			const upload = booted.payload.collections.videos?.config.upload
			expect(upload?.admin?.components?.filePreview).toEqual({
				'video/*': '@10x-media/storage-bunny/client#BunnyStreamPreview',
				'audio/*': '@10x-media/storage-bunny/client#BunnyStreamPreview',
			})
		})

		it('leaves the group out of the edit view and shows the status as a list badge', () => {
			const group = booted.payload.collections.videos?.config.fields.find(
				(field) => 'name' in field && field.name === 'bunny'
			)
			if (group?.type !== 'group' || !('name' in group)) {
				throw new Error('expected the bunny group')
			}
			expect(group.admin?.condition?.({ bunny: { status: 'ready' } }, {}, {} as never)).toBe(false)
			const [videoId, status] = group.fields
			expect(videoId?.admin).toMatchObject({ hidden: true })
			expect(status?.type).toBe('select')
			expect(status?.admin?.components).toEqual({
				Cell: '@10x-media/storage-bunny/client#BunnyStreamStatusCell',
			})
		})

		it('turns off cache tags where the admin shows signed URLs', () => {
			expect(booted.payload.collections['private-videos']?.config.upload.cacheTags).toBe(false)
			expect(booted.payload.collections.videos?.config.upload.cacheTags).toBe(false)
		})
	})

	describe('status sync', () => {
		it('registers its task when a collection asks for it', () => {
			const slugs = booted.payload.config.jobs.tasks?.map((task) => task.slug)
			expect(slugs).toContain(STATUS_SYNC_TASK)
		})

		it('records videos Bunny finished or lost', async () => {
			const finished = await create('synced-videos', videoFile('done.mp4'))
			const lost = await create('synced-videos', videoFile('lost.mp4'))
			const video = bunny.videos.get(`42/${finished.bunny?.videoId}`)
			if (video) {
				video.status = 4
			}
			bunny.videos.delete(`42/${lost.bunny?.videoId}`)

			await syncStatuses(booted.payload)

			const read = (id: number | string) =>
				booted.payload.findByID({ collection: 'synced-videos', id, overrideAccess: true })
			expect(((await read(finished.id)) as unknown as StreamDoc).bunny?.status).toBe('ready')
			expect(((await read(lost.id)) as unknown as StreamDoc).bunny?.status).toBe('failed')
		})

		it('checks every processing video, however many there are', async () => {
			const before = await syncStatuses(booted.payload)
			const count = 55
			for (let index = 0; index < count; index++) {
				await create('synced-videos', videoFile(`many-${index}.mp4`))
			}
			const result = await syncStatuses(booted.payload)
			expect(result.checked).toBe(before.checked + count)
		})

		it('leaves a video alone once it was last saved longer ago than maxAge', async () => {
			const before = await syncStatuses(booted.payload)
			await create('synced-videos', videoFile('stuck.mp4'))
			const anHour = 60 * 60 * 1000
			await expect(
				syncStatuses(booted.payload, { maxAge: 60, now: Date.now() + anHour })
			).resolves.toEqual({ checked: 0, stoppedByRateLimit: false })
			const result = await syncStatuses(booted.payload)
			expect(result.checked).toBe(before.checked + 1)
		})

		it('stops at the first rate limit answer', async () => {
			await create('synced-videos', videoFile('limited.mp4'))
			bunny.setOverride((request) =>
				request.method === 'GET' && new URL(request.url).host === 'video.bunnycdn.com'
					? new Response(null, { status: 429 })
					: undefined
			)
			await expect(syncStatuses(booted.payload)).resolves.toEqual({
				checked: 0,
				stoppedByRateLimit: true,
			})
		})
	})

	describe('status endpoint', () => {
		const statusOf = (collection: string, id: number | string) =>
			handleEndpoints({
				config: booted.payload.config,
				payloadInstanceCacheKey: booted.cacheKey,
				request: new Request(
					`http://localhost:3000/api/bunny-storage/stream/status?collection=${collection}&id=${id}`
				),
			})
		const stored = async (collection: string, id: number | string) =>
			(
				(await booted.payload.findByID({
					collection,
					id,
					overrideAccess: true,
				})) as unknown as StreamDoc
			).bunny?.status

		it('asks Bunny about a processing video and records what it answers', async () => {
			const doc = await create('private-videos', videoFile('asked.mp4'))
			const response = await statusOf('private-videos', doc.id)
			expect(response.status).toBe(200)
			expect(await response.json()).toEqual({ status: 'processing' })

			const video = bunny.videos.get(`42/${doc.bunny?.videoId}`)
			if (video) {
				video.status = 4
			}
			expect(await (await statusOf('private-videos', doc.id)).json()).toEqual({ status: 'ready' })
			expect(await stored('private-videos', doc.id)).toBe('ready')
		})

		it('answers a final status without asking Bunny', async () => {
			const doc = await create('private-videos', videoFile('final.mp4'))
			bunny.videos.delete(`42/${doc.bunny?.videoId}`)
			expect(await (await statusOf('private-videos', doc.id)).json()).toEqual({ status: 'failed' })

			const asked = bunny.seen.length
			expect(await (await statusOf('private-videos', doc.id)).json()).toEqual({ status: 'failed' })
			expect(bunny.seen.length).toBe(asked)
		})

		it('answers the stored status when Bunny rate limits it', async () => {
			const doc = await create('private-videos', videoFile('throttled.mp4'))
			bunny.setOverride((request) =>
				request.method === 'GET' && new URL(request.url).host === 'video.bunnycdn.com'
					? new Response(null, { status: 429 })
					: undefined
			)
			const response = await statusOf('private-videos', doc.id)
			expect(response.status).toBe(200)
			expect(await response.json()).toEqual({ status: 'processing' })
		})

		it("runs the collection's read access", async () => {
			const doc = await create('videos', videoFile('guarded.mp4'))
			expect((await statusOf('videos', doc.id)).status).toBe(403)
		})

		it('refuses a collection that does not stream', async () => {
			expect((await statusOf('users', 1)).status).toBe(404)
		})
	})

	describe('deleting', () => {
		it('keeps the video until the last key pointing at it is deleted', async () => {
			const doc = await create('videos', videoFile('copied.mp4'))
			const key = pointerKeys()
				.find((candidate) => candidate.endsWith('/copied.mp4'))
				?.replace(/^\/zone-a\//, '')
			const operations = booted.payload.collections.videos?.config.upload.fileOperations
			const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
			const videoKey = `42/${doc.bunny?.videoId}`

			await operations?.copy({
				from: key ?? '',
				to: 'restored/copied.mp4',
				req,
				trackStagedObject: () => undefined,
			})
			await expect(
				operations?.copy({
					from: key ?? '',
					to: 'restored/copied.mp4',
					req,
					trackStagedObject: () => undefined,
				})
			).rejects.toThrow('already exists')

			await operations?.delete({ key: key ?? '', req })
			expect(bunny.videos.has(videoKey)).toBe(true)
			await operations?.delete({ key: 'restored/copied.mp4', req })
			expect(bunny.videos.has(videoKey)).toBe(false)
		})

		it('deletes a video a migration brought in, once it has its pointer', async () => {
			bunny.videos.set('42/legacy-1', { guid: 'legacy-1', status: 4, bytes: 10, metaTags: [] })
			const doc = await booted.payload.db.create({
				collection: 'videos',
				data: {
					filename: 'legacy.mp4',
					mimeType: 'video/mp4',
					filesize: 10,
					bunny: { videoId: 'legacy-1', status: 'ready' },
				},
			})

			const key = await createStreamPointer({
				payload: booted.payload,
				collection: 'videos' as UploadCollectionSlug,
				doc: { filename: 'legacy.mp4' },
				videoId: 'legacy-1',
			})
			expect(key).toBe('legacy.mp4')
			expect(bunny.files.has('/zone-a/legacy.mp4')).toBe(true)

			await booted.payload.delete({ collection: 'videos', id: doc.id, overrideAccess: true })
			expect(bunny.videos.has('42/legacy-1')).toBe(false)
			expect(bunny.files.has('/zone-a/legacy.mp4')).toBe(false)
		})

		it('refuses a pointer for a collection that does not stream', async () => {
			await expect(
				createStreamPointer({
					payload: booted.payload,
					collection: 'nope' as UploadCollectionSlug,
					doc: { filename: 'a.mp4' },
					videoId: 'legacy-1',
				})
			).rejects.toThrow(
				'[@10x-media/storage-bunny] collection "nope" does not send videos to a Stream library'
			)
		})

		it('deletes the video and its pointer with the document', async () => {
			const doc = await create('videos', videoFile('gone.mp4'))
			const videoKey = `42/${doc.bunny?.videoId}`
			expect(bunny.videos.has(videoKey)).toBe(true)

			await booted.payload.delete({ collection: 'videos', id: doc.id, overrideAccess: true })

			expect(bunny.videos.has(videoKey)).toBe(false)
			expect(pointerKeys().some((key) => key.endsWith('/gone.mp4'))).toBe(false)
			expect([...bunny.files.keys()].some((key) => key.includes(String(doc.bunny?.videoId)))).toBe(
				false
			)
		})
	})
})
