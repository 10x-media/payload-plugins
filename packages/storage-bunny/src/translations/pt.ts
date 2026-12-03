import { keys, type TranslationKey } from './keys'

/**
 * Portuguese values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const pt: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'O Bunny está codificando este vídeo. A pré-visualização aparece quando ele estiver pronto.',
	[keys.streamFailed]:
		'O Bunny não conseguiu codificar este vídeo. Envie-o novamente ou verifique o arquivo.',
	[keys.streamPlaybackFailed]: 'Não foi possível reproduzir o vídeo aqui.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Status',
	[keys.statusProcessing]: 'Processando',
	[keys.statusReady]: 'Pronto',
	[keys.statusFailed]: 'Falhou',
}
