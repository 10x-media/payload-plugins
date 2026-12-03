import { createHash } from 'node:crypto'

export type SignOptions = {
	/** Unix time in seconds after which Bunny rejects the URL. */
	expiresAt: number
	/**
	 * Sign a directory instead of the file, such as `/videoId/`. The token then goes into the
	 * path, so relative URLs inside an HLS playlist inherit it.
	 */
	tokenPath?: string
}

const sha256Base64Url = (value: string): string =>
	createHash('sha256').update(value).digest('base64url').replace(/=+$/, '')

const byKey = ([a]: [string, string], [b]: [string, string]): number => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Signs a pull zone URL with Bunny's token authentication:
 * `base64url(sha256(key + signedPath + expires + sortedParams))`. Without `tokenPath` the token
 * goes into the query (`?token=&expires=`), with it into the path (`/bcdn_token=...&expires=.../`).
 */
export const signCdnUrl = (url: string, securityKey: string, options: SignOptions): string => {
	const parsed = new URL(url)
	const expires = String(Math.floor(options.expiresAt))
	const existing = [...parsed.searchParams.entries()]
	const signedParams: [string, string][] = options.tokenPath
		? [['token_path', options.tokenPath]]
		: []
	const sortedParams = [...existing, ...signedParams]
		.sort(byKey)
		.map(([key, value]) => `${key}=${value}`)
		.join('&')
	const signedPath = options.tokenPath ?? decodeURIComponent(parsed.pathname)
	const token = sha256Base64Url(`${securityKey}${signedPath}${expires}${sortedParams}`)

	if (options.tokenPath) {
		const pathToken = `bcdn_token=${token}&token_path=${encodeURIComponent(options.tokenPath)}&expires=${expires}`
		return `${parsed.origin}/${pathToken}${parsed.pathname}${parsed.search}`
	}
	parsed.searchParams.set('token', token)
	parsed.searchParams.set('expires', expires)
	return parsed.toString()
}

/** Unix time in seconds, `expiresIn` seconds from `now` (milliseconds). */
export const expiresAtFrom = (expiresIn: number, now: number = Date.now()): number =>
	Math.floor(now / 1000) + expiresIn
