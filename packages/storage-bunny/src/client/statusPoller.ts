export type StreamStatus = 'processing' | 'ready' | 'failed'

/** The status a value names, or `undefined` for anything else. */
export const streamStatusOf = (value: unknown): StreamStatus | undefined =>
	value === 'processing' || value === 'ready' || value === 'failed' ? value : undefined

type Listener = (status: StreamStatus) => void

type Watch = { listeners: Set<Listener>; stop: () => void }

/**
 * Asks a status URL once, then every `every` milliseconds, for as long as anyone listens and the
 * answer is still `processing`. Listeners of the same URL share one request per tick, so the
 * preview and the status field of one document do not double the calls. Listeners hear only a
 * final status, after which the URL is no longer polled.
 */
export const createStatusPoller = ({
	fetchStatus,
	every,
}: {
	fetchStatus: (url: string) => Promise<StreamStatus | undefined>
	every: number
}) => {
	const watches = new Map<string, Watch>()

	const start = (url: string): Watch => {
		const watch: Watch = { listeners: new Set(), stop: () => undefined }
		const check = () => {
			void fetchStatus(url)
				.catch(() => undefined)
				.then((status) => {
					if (!status || status === 'processing' || watches.get(url) !== watch) {
						return
					}
					watch.stop()
					for (const listener of watch.listeners) {
						listener(status)
					}
				})
		}
		const timer = setInterval(check, every)
		watch.stop = () => {
			clearInterval(timer)
			watches.delete(url)
		}
		watches.set(url, watch)
		check()
		return watch
	}

	return {
		/** Listens for a URL's final status. Returns the function that stops listening. */
		watch: (url: string, listener: Listener): (() => void) => {
			const watch = watches.get(url) ?? start(url)
			watch.listeners.add(listener)
			return () => {
				watch.listeners.delete(listener)
				if (watch.listeners.size === 0) {
					watch.stop()
				}
			}
		},
	}
}
