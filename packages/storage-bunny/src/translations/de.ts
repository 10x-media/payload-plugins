import { keys, type TranslationKey } from './keys'

/**
 * German values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const de: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'Bunny kodiert dieses Video. Die Vorschau erscheint, sobald es fertig ist.',
	[keys.streamFailed]:
		'Bunny konnte dieses Video nicht kodieren. Laden Sie es erneut hoch oder prüfen Sie die Datei.',
	[keys.streamPlaybackFailed]: 'Das Video konnte hier nicht abgespielt werden.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Status',
	[keys.statusProcessing]: 'Wird verarbeitet',
	[keys.statusReady]: 'Bereit',
	[keys.statusFailed]: 'Fehlgeschlagen',
}
