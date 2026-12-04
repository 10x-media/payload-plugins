import { describe, expect, it } from 'vitest'

import { createResumeStore, fingerprintOf } from './resumeStore'

const memoryStorage = () => {
	const items = new Map<string, string>()
	return {
		items,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => {
			items.set(key, value)
		},
		removeItem: (key: string) => {
			items.delete(key)
		},
	}
}

const file = { name: 'take.mp4', size: 1000, type: 'video/mp4', lastModified: 1_700_000_000_000 }

describe('fingerprintOf', () => {
	it('tells files apart by collection, name, size, type and modification time', () => {
		const base = fingerprintOf('clips', file)
		expect(fingerprintOf('clips', { ...file })).toBe(base)
		expect(fingerprintOf('reels', file)).not.toBe(base)
		expect(fingerprintOf('clips', { ...file, name: 'other.mp4' })).not.toBe(base)
		expect(fingerprintOf('clips', { ...file, size: 1001 })).not.toBe(base)
		expect(fingerprintOf('clips', { ...file, type: 'video/webm' })).not.toBe(base)
		expect(fingerprintOf('clips', { ...file, lastModified: 1 })).not.toBe(base)
	})
})

describe('createResumeStore', () => {
	it('remembers the video of an upload until it is forgotten', () => {
		const storage = memoryStorage()
		const store = createResumeStore(storage, () => 1_000)
		store.remember('key', { videoId: 'video-1', until: 2_000 })
		expect(store.read('key')).toEqual({ videoId: 'video-1' })
		store.forget('key')
		expect(store.read('key')).toBeUndefined()
	})

	it('remembers the upload URL the browser created, once it has one', () => {
		const store = createResumeStore(memoryStorage(), () => 1_000)
		store.remember('key', { videoId: 'video-1', until: 2_000 })
		store.remember('key', {
			videoId: 'video-1',
			uploadUrl: 'https://video.bunnycdn.com/tusupload/abc',
			until: 2_000,
		})
		expect(store.read('key')).toEqual({
			videoId: 'video-1',
			uploadUrl: 'https://video.bunnycdn.com/tusupload/abc',
		})
	})

	it('drops an entry once the server may have cleaned its upload up', () => {
		const storage = memoryStorage()
		createResumeStore(storage, () => 0).remember('key', { videoId: 'video-1', until: 5_000 })
		expect(createResumeStore(storage, () => 4_999).read('key')).toEqual({ videoId: 'video-1' })
		expect(createResumeStore(storage, () => 5_000).read('key')).toBeUndefined()
		expect(storage.items.size).toBe(0)
	})

	it('drops an entry it cannot read', () => {
		const storage = memoryStorage()
		storage.setItem('key', 'not json')
		expect(createResumeStore(storage).read('key')).toBeUndefined()
		expect(storage.items.size).toBe(0)
	})

	it('works without storage, and when storage throws', () => {
		const none = createResumeStore(undefined)
		none.remember('key', { videoId: 'video-1', until: Number.MAX_SAFE_INTEGER })
		expect(none.read('key')).toBeUndefined()

		const failing = createResumeStore({
			getItem: () => {
				throw new Error('denied')
			},
			setItem: () => {
				throw new Error('denied')
			},
			removeItem: () => {
				throw new Error('denied')
			},
		})
		failing.remember('key', { videoId: 'video-1', until: Number.MAX_SAFE_INTEGER })
		expect(failing.read('key')).toBeUndefined()
		failing.forget('key')
	})
})
