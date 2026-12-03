import { BunnyApiError } from './errors'
import { bunnyFetch } from './request'

/** Purges a CDN URL (a trailing `*` purges every URL under it). Needs the account API key. */
export const purgeCdnUrl = async ({
	accountApiKey,
	url,
}: {
	accountApiKey: string
	url: string
}): Promise<void> => {
	const response = await bunnyFetch(
		`https://api.bunny.net/purge?url=${encodeURIComponent(url)}&async=true`,
		{ method: 'POST', headers: { AccessKey: accountApiKey } }
	)
	void response.body?.cancel().catch(() => undefined)
	if (!response.ok) {
		throw new BunnyApiError(`purge ${url} failed: ${response.status}`, response.status)
	}
}
