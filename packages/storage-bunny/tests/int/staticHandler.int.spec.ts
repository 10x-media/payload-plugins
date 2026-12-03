import { type BootedPayload, bootPayload, describeForDb } from '@10x-media/payload-test-harness'
import { HttpResponse } from 'msw'
import { handleEndpoints } from 'payload'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import { bunnyStorage } from '../../src/index'
import { createFakeBunny } from './fakeBunny'

const bunny = createFakeBunny()

beforeAll(() => bunny.server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => bunny.reset())
afterAll(() => bunny.server.close())

const PASSWORD = 'test-pass-1234'

const file = (name: string, mimetype: string, data = Buffer.from('abc')) => ({
	data,
	mimetype,
	name,
	size: data.length,
})

describeForDb('bunnyStorage serves files', { dbs: ['mongo'] }, (db) => {
	let booted: BootedPayload
	let token: string

	beforeAll(async () => {
		booted = await bootPayload({
			plugin: (config) => config,
			db,
			collections: [
				{ slug: 'users', auth: true, fields: [] },
				{ slug: 'media', upload: true, access: { read: () => true }, fields: [] },
				{
					slug: 'private-files',
					upload: true,
					access: { read: ({ req }) => Boolean(req.user) },
					fields: [],
				},
			],
			configOverrides: {
				storage: [
					bunnyStorage({
						storage: { zoneName: 'zone-a', apiKey: 'key-a', hostname: 'cdn-a.example.com' },
						collections: { media: true },
					}),
					bunnyStorage({
						storage: {
							zoneName: 'zone-b',
							apiKey: 'key-b',
							hostname: 'cdn-b.example.com',
							tokenSecurityKey: 'token-key-b',
						},
						collections: { 'private-files': { signedUrls: true } },
					}),
				],
			},
		})
		const { payload } = booted
		await payload.create({
			collection: 'users',
			data: { email: 'editor@example.com', password: PASSWORD },
			overrideAccess: true,
		})
		const login = await payload.login({
			collection: 'users',
			data: { email: 'editor@example.com', password: PASSWORD },
		})
		token = login.token ?? ''
		await payload.create({
			collection: 'private-files',
			data: {},
			overrideAccess: true,
			file: file('a.png', 'image/png'),
		})
		await payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: file('b.png', 'image/png'),
		})
		await payload.create({
			collection: 'media',
			data: {},
			overrideAccess: true,
			file: file(
				'logo.svg',
				'image/svg+xml',
				Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>')
			),
		})
	})

	afterAll(async () => {
		await booted?.stop()
	})

	const get = (path: string, init: { auth?: boolean; headers?: Record<string, string> } = {}) =>
		handleEndpoints({
			config: booted.payload.config,
			payloadInstanceCacheKey: booted.cacheKey,
			request: new Request(`http://localhost:3000/api${path}`, {
				headers: {
					...(init.auth ? { Authorization: `JWT ${token}` } : {}),
					...init.headers,
				},
			}),
		})

	it('redirects a reader with access to a signed CDN URL without touching storage', async () => {
		bunny.reset()
		const response = await get('/private-files/file/a.png', { auth: true })
		expect(response.status).toBe(302)
		expect(response.headers.get('Location')).toMatch(
			/^https:\/\/cdn-b\.example\.com\/[^?]+\/a\.png\?token=[\w-]+&expires=\d+$/
		)
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(bunny.seen).toHaveLength(0)
	})

	it('refuses a reader without access before asking Bunny', async () => {
		bunny.reset()
		const response = await get('/private-files/file/a.png')
		expect(response.status).toBe(403)
		expect(bunny.seen).toHaveLength(0)
	})

	it('passes a range through and returns the partial response', async () => {
		bunny.setOverride(
			(request) =>
				new HttpResponse('ab', {
					status: 206,
					headers: {
						'Content-Type': 'image/png',
						'Content-Length': '2',
						'Content-Range': 'bytes 0-1/3',
						'Accept-Ranges': 'bytes',
						ETag: '"etag-1"',
						...(request.headers.get('Range') === 'bytes=0-1' ? {} : { 'X-Range-Missing': '1' }),
					},
				})
		)
		const response = await get('/media/file/b.png', { headers: { Range: 'bytes=0-1' } })
		expect(response.status).toBe(206)
		expect(response.headers.get('Content-Range')).toBe('bytes 0-1/3')
		expect(response.headers.get('Content-Length')).toBe('2')
		expect(response.headers.get('ETag')).toBe('"etag-1"')
		expect(response.headers.get('X-Range-Missing')).toBeNull()
		expect(await response.text()).toBe('ab')
	})

	it.each([404, 416])('answers %i when Bunny does', async (status) => {
		bunny.setOverride(() => new HttpResponse(null, { status }))
		const response = await get('/media/file/b.png', { headers: { Range: 'bytes=10-20' } })
		expect(response.status).toBe(status)
	})

	it('serves the stored bytes with the document mime type', async () => {
		bunny.setOverride((request) =>
			request.method === 'GET'
				? new HttpResponse('abc', {
						headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '3' },
					})
				: undefined
		)
		const response = await get('/media/file/b.png')
		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Type')).toBe('image/png')
		expect(await response.text()).toBe('abc')
	})

	it('adds the upload content security policy to SVG', async () => {
		const response = await get('/media/file/logo.svg')
		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Security-Policy')).toBe(
			"script-src 'none'; frame-src 'none'; object-src 'none'"
		)
	})
})
