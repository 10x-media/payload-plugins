/** A failed Bunny API call. `message` names the zone and operation, never a key. */
export class BunnyApiError extends Error {
	readonly status: number

	constructor(message: string, status: number) {
		super(`[@10x-media/storage-bunny] ${message}`)
		this.name = 'BunnyApiError'
		this.status = status
	}
}
