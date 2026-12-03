import { describe, expect, it } from 'vitest'

import { getStreamUrls } from './streamUrls'

describe('getStreamUrls', () => {
	const urls = getStreamUrls({ hostname: 'vz-abc.b-cdn.net', libraryId: 42, videoId: 'video-1' })

	it('builds the CDN URLs of a video', () => {
		expect(urls.playlist).toBe('https://vz-abc.b-cdn.net/video-1/playlist.m3u8')
		expect(urls.thumbnail).toBe('https://vz-abc.b-cdn.net/video-1/thumbnail.jpg')
		expect(urls.preview).toBe('https://vz-abc.b-cdn.net/video-1/preview.webp')
		expect(urls.mp4(720)).toBe('https://vz-abc.b-cdn.net/video-1/play_720p.mp4')
	})

	it('builds the embed URL of the Bunny player', () => {
		expect(urls.embed).toBe('https://player.mediadelivery.net/embed/42/video-1')
	})

	it('encodes the video id and strips a protocol from the hostname', () => {
		const odd = getStreamUrls({
			hostname: 'https://vz-abc.b-cdn.net/',
			libraryId: 1,
			videoId: 'a b',
		})
		expect(odd.playlist).toBe('https://vz-abc.b-cdn.net/a%20b/playlist.m3u8')
	})
})
