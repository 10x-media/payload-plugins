import { keys, type TranslationKey } from './keys'

/**
 * Indonesian values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const id: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]: 'Bunny sedang mengenkode video ini. Pratinjau akan muncul setelah siap.',
	[keys.streamFailed]: 'Bunny tidak dapat mengenkode video ini. Unggah ulang atau periksa filenya.',
	[keys.streamPlaybackFailed]: 'Video tidak dapat diputar di sini.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Status',
	[keys.statusProcessing]: 'Diproses',
	[keys.statusReady]: 'Siap',
	[keys.statusFailed]: 'Gagal',
}
