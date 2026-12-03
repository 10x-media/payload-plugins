import { createHash, createHmac } from 'node:crypto'

const ALGORITHM = 'AWS4-HMAC-SHA256'
const SERVICE = 's3'
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'

type Credentials = {
	accessKeyId: string
	secretAccessKey: string
	region: string
	/** Clock in milliseconds. */
	now?: number
}

type SignArgs = Credentials & {
	method: 'DELETE' | 'GET' | 'HEAD' | 'POST' | 'PUT'
	/** The request URL, path segments already encoded and query parameters included. */
	url: string
	/** Headers the request sends and the signature covers. */
	headers?: Record<string, string>
}

const sha256Hex = (data: string | Uint8Array): string =>
	createHash('sha256').update(data).digest('hex')

const hmac = (key: string | Buffer, data: string): Buffer =>
	createHmac('sha256', key).update(data, 'utf8').digest()

/** RFC 3986 encoding, as SigV4 wants it: everything but unreserved characters. */
const encodeRfc3986 = (value: string): string =>
	encodeURIComponent(value).replace(
		/[!'()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	)

/** `20130524T000000Z` and `20130524`. */
const timestamps = (now: number): { amzDate: string; dateStamp: string } => {
	const amzDate = new Date(now).toISOString().replace(/[:-]|\.\d{3}/g, '')
	return { amzDate, dateStamp: amzDate.slice(0, 8) }
}

/** The path as S3 signs it: each segment decoded once, then encoded again. */
const canonicalPath = (pathname: string): string =>
	pathname
		.split('/')
		.map((segment) => encodeRfc3986(decodeURIComponent(segment)))
		.join('/')

const canonicalQuery = (params: [string, string][]): string =>
	params
		.map(([key, value]) => [encodeRfc3986(key), encodeRfc3986(value)] as const)
		.sort(([a, av], [b, bv]) => (a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1))
		.map(([key, value]) => `${key}=${value}`)
		.join('&')

type Canonical = { signedHeaders: string; canonicalHeaders: string }

const canonicalHeaders = (host: string, headers: Record<string, string>): Canonical => {
	const entries = new Map<string, string>([['host', host]])
	for (const [name, value] of Object.entries(headers)) {
		entries.set(name.toLowerCase(), value.trim().replace(/\s+/g, ' '))
	}
	const names = [...entries.keys()].sort()
	return {
		signedHeaders: names.join(';'),
		canonicalHeaders: names.map((name) => `${name}:${entries.get(name)}\n`).join(''),
	}
}

const signature = (
	credentials: Credentials,
	{ amzDate, dateStamp }: { amzDate: string; dateStamp: string },
	canonicalRequest: string
): string => {
	const scope = `${dateStamp}/${credentials.region}/${SERVICE}/aws4_request`
	const stringToSign = [ALGORITHM, amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
	const dateKey = hmac(`AWS4${credentials.secretAccessKey}`, dateStamp)
	const signingKey = hmac(hmac(hmac(dateKey, credentials.region), SERVICE), 'aws4_request')
	return createHmac('sha256', signingKey).update(stringToSign, 'utf8').digest('hex')
}

/**
 * A presigned URL (SigV4 query authentication) for an S3 request. Headers passed here are signed,
 * so the client has to send them with exactly these values.
 */
export const presignUrl = ({
	method,
	url,
	headers = {},
	expiresIn,
	...credentials
}: SignArgs & { expiresIn: number }): string => {
	const target = new URL(url)
	const { amzDate, dateStamp } = timestamps(credentials.now ?? Date.now())
	const scope = `${dateStamp}/${credentials.region}/${SERVICE}/aws4_request`
	const { signedHeaders, canonicalHeaders: headerBlock } = canonicalHeaders(target.host, headers)
	const params: [string, string][] = [
		...target.searchParams.entries(),
		['X-Amz-Algorithm', ALGORITHM],
		['X-Amz-Credential', `${credentials.accessKeyId}/${scope}`],
		['X-Amz-Date', amzDate],
		['X-Amz-Expires', String(expiresIn)],
		['X-Amz-SignedHeaders', signedHeaders],
	]
	const query = canonicalQuery(params)
	const canonicalRequest = [
		method,
		canonicalPath(target.pathname),
		query,
		headerBlock,
		signedHeaders,
		UNSIGNED_PAYLOAD,
	].join('\n')
	const signed = signature(credentials, { amzDate, dateStamp }, canonicalRequest)
	return `${target.origin}${canonicalPath(target.pathname)}?${query}&X-Amz-Signature=${signed}`
}

/**
 * The headers that authenticate a server-side S3 request (SigV4 header authentication), merged
 * with the headers passed in. The body is hashed into `x-amz-content-sha256`.
 */
export const signRequest = ({
	method,
	url,
	headers = {},
	body = '',
	...credentials
}: SignArgs & { body?: string | Uint8Array }): Record<string, string> => {
	const target = new URL(url)
	const { amzDate, dateStamp } = timestamps(credentials.now ?? Date.now())
	const all = {
		...headers,
		'x-amz-content-sha256': sha256Hex(body),
		'x-amz-date': amzDate,
	}
	const { signedHeaders, canonicalHeaders: headerBlock } = canonicalHeaders(target.host, all)
	const canonicalRequest = [
		method,
		canonicalPath(target.pathname),
		canonicalQuery([...target.searchParams.entries()]),
		headerBlock,
		signedHeaders,
		all['x-amz-content-sha256'],
	].join('\n')
	const signed = signature(credentials, { amzDate, dateStamp }, canonicalRequest)
	const scope = `${dateStamp}/${credentials.region}/${SERVICE}/aws4_request`
	return {
		...all,
		Authorization: `${ALGORITHM} Credential=${credentials.accessKeyId}/${scope},SignedHeaders=${signedHeaders},Signature=${signed}`,
	}
}
