import { BunnyApiError } from './errors'

/** Milliseconds Bunny has to answer a call that carries no file. */
export const REQUEST_TIMEOUT_MS = 30_000

/**
 * `fetch` that gives up when Bunny has not answered within `timeoutMs`, so a connection that
 * hangs cannot hold a request or a job forever. The time runs until the response headers arrive,
 * which for an upload includes sending the file; reading a response body is not timed, so a large
 * download can take as long as it needs. A timeout throws a `BunnyApiError` with status 504.
 *
 * The request always carries a signal. Next dedupes a GET without one by teeing its body: the copy
 * it keeps buffers the whole file, and cancelling the half it returns never settles, which hangs
 * Payload's upload check.
 */
export const bunnyFetch = async (
	url: string,
	init: RequestInit = {},
	timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<Response> => {
	const timeout = new AbortController()
	const timer = setTimeout(() => timeout.abort(), timeoutMs)
	const signal = init.signal ? AbortSignal.any([init.signal, timeout.signal]) : timeout.signal
	try {
		return await fetch(url, { ...init, signal })
	} catch (error) {
		if (timeout.signal.aborted) {
			throw new BunnyApiError(`${new URL(url).host} did not answer within ${timeoutMs} ms`, 504)
		}
		throw error
	} finally {
		clearTimeout(timer)
	}
}
