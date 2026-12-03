import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'

import { expiresAtFrom, signCdnUrl } from './tokenAuth'

const KEY = 'test-security-key'

/** Bunny's token formula, spelled out independently of the implementation. */
const rawToken = (hashable: string) =>
	createHash('sha256').update(hashable).digest('base64url').replace(/=+$/, '')

describe('signCdnUrl', () => {
	it('signs a plain URL in query form', () => {
		expect(signCdnUrl('https://cdn.example.com/file.jpg', KEY, { expiresAt: 1700000000 })).toBe(
			'https://cdn.example.com/file.jpg?token=-UDRI8YaL5AmYgvcAaAfm2dJqCOTm0bcqtXm3mCUjMA&expires=1700000000'
		)
	})

	it('signs a directory in path form so the token covers every file under it', () => {
		expect(
			signCdnUrl('https://stream.example.com/vid123/playlist.m3u8', KEY, {
				expiresAt: 1700000000,
				tokenPath: '/vid123/',
			})
		).toBe(
			'https://stream.example.com/bcdn_token=FxF2m08_mzkcT5O12FB_R23oWkIUDkr6EpPGB2E7Qnc&token_path=%2Fvid123%2F&expires=1700000000/vid123/playlist.m3u8'
		)
	})

	it('keeps existing query parameters and signs them in sorted order', () => {
		const signed = signCdnUrl('https://cdn.example.com/file.jpg?v=abc&a=1', KEY, {
			expiresAt: 1700000000,
		})
		const token = rawToken(`${KEY}/file.jpg1700000000a=1&v=abc`)
		expect(signed).toBe(
			`https://cdn.example.com/file.jpg?v=abc&a=1&token=${token}&expires=1700000000`
		)
	})

	it('signs the decoded path of an encoded URL', () => {
		const signed = signCdnUrl('https://cdn.example.com/a%20b.png', KEY, { expiresAt: 1700000000 })
		const token = rawToken(`${KEY}/a b.png1700000000`)
		expect(signed).toBe(`https://cdn.example.com/a%20b.png?token=${token}&expires=1700000000`)
	})
})

describe('expiresAtFrom', () => {
	it('adds the lifetime to the current second', () => {
		expect(expiresAtFrom(7200, 1_700_000_000_500)).toBe(1700007200)
	})
})
