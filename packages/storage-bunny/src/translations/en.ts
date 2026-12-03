import { keys, type TranslationKey } from './keys'

/**
 * English values, keyed by the typed constants in `keys.ts` so the two stay in
 * lockstep. The `Record<TranslationKey, string>` annotation makes a missing or
 * unknown key a type error. `translations/index.ts` nests these for Payload.
 */
export const en: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]: 'Bunny is encoding this video. The preview appears when it is ready.',
	[keys.streamFailed]: 'Bunny could not encode this video. Upload it again or check the file.',
	[keys.streamPlaybackFailed]: 'The video could not be played here.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Status',
	[keys.statusProcessing]: 'Processing',
	[keys.statusReady]: 'Ready',
	[keys.statusFailed]: 'Failed',
}
