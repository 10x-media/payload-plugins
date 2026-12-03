import { keys, type TranslationKey } from './keys'

/**
 * Spanish values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const es: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'Bunny está codificando este vídeo. La vista previa aparecerá cuando esté listo.',
	[keys.streamFailed]: 'Bunny no pudo codificar este vídeo. Vuelve a subirlo o revisa el archivo.',
	[keys.streamPlaybackFailed]: 'No se pudo reproducir el vídeo aquí.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Estado',
	[keys.statusProcessing]: 'Procesando',
	[keys.statusReady]: 'Listo',
	[keys.statusFailed]: 'Error',
}
