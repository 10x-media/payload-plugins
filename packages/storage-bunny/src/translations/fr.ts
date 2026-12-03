import { keys, type TranslationKey } from './keys'

/**
 * French values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const fr: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]: 'Bunny encode cette vidéo. L’aperçu apparaîtra lorsqu’elle sera prête.',
	[keys.streamFailed]:
		'Bunny n’a pas pu encoder cette vidéo. Importez-la à nouveau ou vérifiez le fichier.',
	[keys.streamPlaybackFailed]: 'La vidéo n’a pas pu être lue ici.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Statut',
	[keys.statusProcessing]: 'Traitement en cours',
	[keys.statusReady]: 'Prête',
	[keys.statusFailed]: 'Échec',
}
