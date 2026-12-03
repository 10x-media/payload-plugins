import { describe, expect, it } from 'vitest'

import type { StorageApi } from '../bunny/storageApi'
import { createPointers } from './pointers'

/** A storage zone in memory, enough for the pointer store. */
const memoryStorage = () => {
	const files = new Map<string, Buffer>()
	const api: StorageApi = {
		put: async (path, body) => {
			files.set(
				path,
				Buffer.isBuffer(body) ? body : Buffer.from(await new Response(body).arrayBuffer())
			)
		},
		get: async (path) => {
			const file = files.get(path)
			return file ? new Response(new Uint8Array(file)) : new Response(null, { status: 404 })
		},
		remove: async (path) => {
			for (const key of [...files.keys()]) {
				if (key === path || (path.endsWith('/') && key.startsWith(path))) {
					files.delete(key)
				}
			}
		},
		list: async (directory) =>
			[...files.keys()]
				.filter((key) => key.startsWith(`${directory}/`))
				.map((key) => key.slice(directory.length + 1))
				.filter((name) => !name.includes('/')),
		copy: async (from, to) => {
			const file = files.get(from)
			if (file) {
				files.set(to, file)
			}
		},
	}
	return { api, files }
}

const pointer = { libraryId: 42, videoId: 'video-1' }

describe('createPointers', () => {
	it('writes a pointer at the key and reads it back', async () => {
		const { api } = memoryStorage()
		const pointers = createPointers(api)
		await pointers.write('media/clip.mp4', pointer)
		await expect(pointers.read('media/clip.mp4')).resolves.toEqual(pointer)
	})

	it('reads an ordinary file, or a missing key, as no pointer', async () => {
		const { api, files } = memoryStorage()
		files.set('media/notes.json', Buffer.from('{"videoId":"x","libraryId":1}'))
		files.set('media/big.bin', Buffer.alloc(4096, 1))
		const pointers = createPointers(api)
		await expect(pointers.read('media/notes.json')).resolves.toBeUndefined()
		await expect(pointers.read('media/big.bin')).resolves.toBeUndefined()
		await expect(pointers.read('media/missing.mp4')).resolves.toBeUndefined()
	})

	it('keeps the video while another key still points at it', async () => {
		const { api } = memoryStorage()
		const pointers = createPointers(api)
		await pointers.write('media/clip.mp4', pointer)
		await pointers.write('media/archived-clip.mp4', pointer)

		await expect(pointers.release('media/clip.mp4', pointer)).resolves.toBe(false)
		await expect(pointers.read('media/clip.mp4')).resolves.toBeUndefined()
		await expect(pointers.release('media/archived-clip.mp4', pointer)).resolves.toBe(true)
	})

	it('counts a key once, however often it is written', async () => {
		const { api } = memoryStorage()
		const pointers = createPointers(api)
		await pointers.write('media/clip.mp4', pointer)
		await pointers.write('media/clip.mp4', pointer)
		await expect(pointers.release('media/clip.mp4', pointer)).resolves.toBe(true)
	})

	it('treats a pointer without references as the last one', async () => {
		const { api, files } = memoryStorage()
		const pointers = createPointers(api)
		await pointers.write('media/clip.mp4', pointer)
		for (const key of [...files.keys()].filter((key) => key.startsWith('_storage-bunny/'))) {
			files.delete(key)
		}
		await expect(pointers.release('media/clip.mp4', pointer)).resolves.toBe(true)
	})

	it('counts every key when several are written at once', async () => {
		const { api } = memoryStorage()
		const pointers = createPointers(api)
		const keys = ['media/a.mp4', 'media/b.mp4', 'media/c.mp4']
		await Promise.all(keys.map((key) => pointers.write(key, pointer)))

		const released = await Promise.all(
			keys.slice(0, 2).map((key) => pointers.release(key, pointer))
		)
		expect(released).toEqual([false, false])
		await expect(pointers.release('media/c.mp4', pointer)).resolves.toBe(true)
	})

	it('leaves nothing behind once the last key is released', async () => {
		const { api, files } = memoryStorage()
		const pointers = createPointers(api)
		await pointers.write('media/clip.mp4', pointer)
		await pointers.release('media/clip.mp4', pointer)
		expect([...files.keys()]).toEqual([])
	})
})
