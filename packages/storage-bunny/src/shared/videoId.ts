/** The Stream video a document records, if any. */
export const videoIdOf = (doc: unknown): string | undefined => {
	const bunny = (doc as { bunny?: { videoId?: unknown } | null } | null | undefined)?.bunny
	return typeof bunny?.videoId === 'string' && bunny.videoId ? bunny.videoId : undefined
}
