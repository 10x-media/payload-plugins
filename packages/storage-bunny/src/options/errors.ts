/** A configuration error, prefixed with the package name. Never put a key in `message`. */
export const configError = (message: string): Error =>
	new Error(`[@10x-media/storage-bunny] ${message}`)
