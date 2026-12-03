import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import { HttpResponse } from 'msw'
import {
	APIError,
	handleEndpoints,
	type PayloadRequest,
	type ReservedObject,
	type UploadInstructions,
} from 'payload'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { bunnyStorage } from '../../src/index'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const open = () => true
const S3_HOST = 'de-s3.storage.bunnycdn.com'

/** An 8x8 RGB PNG, so the sharp transformer can make a real variant. */
const PNG_8X8 = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAaUlEQVR4nAXBgQAAAAgDwZGMJJJIIokkkgl9d0LCokSLEStORELGpkybMWvOxEKFiyq6mGKLK1JCjZtquplmm2vSQoOHGnqYYYcbMkKLl1p6mWWXW7JCh486+phjjztyQsGhQocJGy4kD0MvdEGxwD80AAAAAElFTkSuQmCC',
	'base64'
)

type HttpInstructions = Extract<UploadInstructions, { type: 'http' }>

describeForDb('bunnyStorage uploads from the browser over S3', {}, (db) => {
	let booted: BootedPayload

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [
				{
					slug: 'files',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
				{
					slug: 'pictures',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
				{
					slug: 'reels',
					upload: true,
					access: { create: open, read: open, update: open },
					fields: [],
				},
			],
			configOverrides: {
				upload: {
					transformers: [
						sharpTransformer({
							collections: { pictures: { variants: [{ name: 'thumbnail', width: 4 }] } },
						}),
					],
				},
				storage: [
					bunnyStorage({
						storage: {
							zoneName: 'zone-s3',
							apiKey: 'key-s3',
							hostname: 'cdn-s3.example.com',
							s3: true,
						},
						stream: { libraryId: 42, apiKey: 'library-key', hostname: 'vz-abc.b-cdn.net' },
						collections: {
							files: { clientUploads: true },
							pictures: { clientUploads: true },
							reels: { disablePayloadAccessControl: true, stream: true, clientUploads: true },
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

	const uploadConfig = (slug: string) => booted.payload.collections[slug]?.config.upload

	const instructionsFor = async ({
		collectionSlug,
		filename,
		mimeType,
		filesize,
	}: {
		collectionSlug: string
		filename: string
		mimeType: string
		filesize: number
	}) => {
		const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
		return (await uploadConfig(collectionSlug)?.uploadInstructions?.generate({
			collectionSlug,
			filename,
			filesize,
			mimeType,
			overrideAccess: true,
			req,
		})) as UploadInstructions
	}

	const save = (collection: string, file: UploadInstructions['file']) => {
		const form = new FormData()
		form.set('file', JSON.stringify(file))
		form.set('_payload', '{}')
		return request(`/${collection}`, { method: 'POST', body: form })
	}

	/** Sends the bytes the way the admin does for `http` instructions. */
	const put = (instructions: HttpInstructions, body: Buffer) =>
		fetch(instructions.request.url, {
			method: instructions.request.method,
			headers: instructions.request.headers,
			body: new Uint8Array(body),
		})

	it('presigns a PUT to the zone, with the type and size signed', async () => {
		const instructions = await instructionsFor({
			collectionSlug: 'files',
			filename: 'report.txt',
			mimeType: 'text/plain',
			filesize: 11,
		})
		expect(instructions.type).toBe('http')
		const { request: http } = instructions as HttpInstructions
		const url = new URL(http.url)
		expect(url.host).toBe(S3_HOST)
		expect(url.pathname.startsWith('/zone-s3/')).toBe(true)
		expect(url.pathname.endsWith('/report.txt')).toBe(true)
		expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
		expect(http.headers).toEqual({ 'Content-Type': 'text/plain', 'Content-Length': '11' })
		expect(url.searchParams.get('X-Amz-Credential')?.startsWith('zone-s3/')).toBe(true)
		expect(http.url).not.toContain('key-s3')
		expect(instructions.file.uploadReference.signedReceipt).toBeTruthy()
	})

	it('makes the image variants of a browser upload from the bytes in the zone', async () => {
		const instructions = (await instructionsFor({
			collectionSlug: 'pictures',
			filename: 'photo.png',
			mimeType: 'image/png',
			filesize: PNG_8X8.length,
		})) as HttpInstructions
		expect((await put(instructions, PNG_8X8)).status).toBe(200)

		const saved = await save('pictures', instructions.file)
		expect(saved.status).toBe(201)
		const { doc } = (await saved.json()) as {
			doc: {
				width?: number
				variants?: { thumbnail?: { filename?: string; width?: number; filesize?: number } }
			}
		}
		expect(doc.width).toBe(8)
		expect(doc.variants?.thumbnail?.width).toBe(4)

		const variant = [...bunny.files.entries()].find(([key]) =>
			key.endsWith(`/${doc.variants?.thumbnail?.filename}`)
		)
		expect(variant?.[0].startsWith('/zone-s3/')).toBe(true)
		expect(variant?.[1].body.length).toBe(doc.variants?.thumbnail?.filesize)
		expect(variant?.[1].body.subarray(1, 4).toString()).toBe('PNG')
	})

	it('saves a file only once its bytes are in the zone, then serves it', async () => {
		const instructions = (await instructionsFor({
			collectionSlug: 'files',
			filename: 'notes.txt',
			mimeType: 'text/plain',
			filesize: 11,
		})) as HttpInstructions

		const early = await save('files', instructions.file)
		expect(early.status).toBe(400)

		expect((await put(instructions, Buffer.from('hello world'))).status).toBe(200)
		const saved = await save('files', instructions.file)
		expect(saved.status).toBe(201)
		const { doc } = (await saved.json()) as { doc: { url: string } }

		const served = await request(doc.url.replace('/api', ''))
		expect(await served.text()).toBe('hello world')
	})

	it('sends files that are not videos in a Stream collection over S3, and videos over TUS', async () => {
		const image = await instructionsFor({
			collectionSlug: 'reels',
			filename: 'poster.png',
			mimeType: 'image/png',
			filesize: 10,
		})
		expect(image.type).toBe('http')
		const video = await instructionsFor({
			collectionSlug: 'reels',
			filename: 'clip.mp4',
			mimeType: 'video/mp4',
			filesize: 1000,
		})
		expect(video.type).toBe('dispatch')
	})

	it('offers multipart uploads only to collections without Stream', () => {
		expect(uploadConfig('files')?.uploadInstructions?.segmented).toBeDefined()
		expect(uploadConfig('reels')?.uploadInstructions?.segmented).toBeUndefined()
	})

	it('joins the parts the browser sent to presigned URLs', async () => {
		const segmented = uploadConfig('files')?.uploadInstructions?.segmented
		if (!segmented) {
			throw new Error('expected segmented uploads')
		}
		const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
		const { object, providerState } = await segmented.initiate({
			collectionSlug: 'files',
			filename: 'big.bin',
			mimeType: 'application/octet-stream',
			req,
		})
		const bytes = Buffer.from('first-part|second-part')
		const segments = [
			{ number: 1, start: 0, end: 11 },
			{ number: 2, start: 11, end: bytes.length },
		]
		const requests = await segmented.getSegmentRequests({
			collectionSlug: 'files',
			expiresIn: 600,
			mimeType: 'application/octet-stream',
			object,
			providerState,
			req,
			segments,
		})
		for (const [index, part] of requests.entries()) {
			const segment = segments[index] as (typeof segments)[number]
			expect(new URL(part.url).searchParams.get('partNumber')).toBe(String(segment.number))
			const response = await fetch(part.url, {
				method: part.method,
				body: new Uint8Array(bytes.subarray(segment.start, segment.end)),
			})
			expect(response.ok).toBe(true)
		}

		expect(await segmented.reconcile({ object, providerState, req })).toEqual([
			{ number: 1, size: 11 },
			{ number: 2, size: 11 },
		])
		const reconciled = [
			{ number: 1, size: 11 },
			{ number: 2, size: 11 },
		]
		await expect(
			segmented.complete({ object, providerState, req, segments: reconciled })
		).resolves.toEqual({ size: bytes.length })
		const stored = [...bunny.files.entries()].find(([key]) => key.endsWith('/big.bin'))
		expect(stored?.[1].body.toString()).toBe(bytes.toString())

		// A retry after a lost response finds the upload gone and the object in place.
		await expect(
			segmented.complete({ object, providerState, req, segments: reconciled })
		).resolves.toEqual({ size: bytes.length })
	})

	it('fails a multipart upload Bunny refuses for good, and lets Payload retry the rest', async () => {
		const segmented = uploadConfig('files')?.uploadInstructions?.segmented
		if (!segmented) {
			throw new Error('expected segmented uploads')
		}
		const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
		const initiateAnswering = (status: number) => {
			bunny.setOverride((request) =>
				new URL(request.url).searchParams.has('uploads')
					? new HttpResponse('<Error><Code>Refused</Code></Error>', { status })
					: undefined
			)
			return segmented
				.initiate({ collectionSlug: 'files', filename: 'big.bin', mimeType: 'text/plain', req })
				.then(
					() => undefined,
					(error: unknown) => error
				)
		}

		const refused = await initiateAnswering(403)
		expect(refused).toBeInstanceOf(APIError)
		expect((refused as APIError).status).toBe(403)

		for (const status of [429, 503]) {
			const error = await initiateAnswering(status)
			expect(error).toBeInstanceOf(Error)
			expect(error).not.toBeInstanceOf(APIError)
		}
	})

	it('aborts an unclaimed multipart upload and removes what it stored', async () => {
		const segmented = uploadConfig('files')?.uploadInstructions?.segmented
		if (!segmented) {
			throw new Error('expected segmented uploads')
		}
		const req = { payload: booted.payload, context: {} } as unknown as PayloadRequest
		const { object, providerState } = await segmented.initiate({
			collectionSlug: 'files',
			filename: 'dropped.bin',
			mimeType: 'application/octet-stream',
			req,
		})
		expect(bunny.multiparts.size).toBeGreaterThan(0)
		await segmented.abort({ object: object as ReservedObject, providerState, req })
		expect(bunny.multiparts.size).toBe(0)
		expect([...bunny.files.keys()].some((key) => key.endsWith('/dropped.bin'))).toBe(false)
	})
})
