import { describe, expect, it } from 'vitest'

import { playbackPath } from './playbackPath'

describe('playbackPath', () => {
	it('picks hls.js wherever Media Source exists, even when the browser claims native HLS', () => {
		expect(playbackPath({ hasMediaSource: true, canPlayNatively: true })).toBe('hls.js')
		expect(playbackPath({ hasMediaSource: true, canPlayNatively: false })).toBe('hls.js')
	})

	it('plays natively only without Media Source', () => {
		expect(playbackPath({ hasMediaSource: false, canPlayNatively: true })).toBe('native')
	})

	it('has no path without Media Source or native HLS', () => {
		expect(playbackPath({ hasMediaSource: false, canPlayNatively: false })).toBe('none')
	})
})
