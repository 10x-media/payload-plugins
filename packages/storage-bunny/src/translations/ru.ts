import { keys, type TranslationKey } from './keys'

/**
 * Russian values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const ru: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'Bunny кодирует это видео. Предпросмотр появится, когда оно будет готово.',
	[keys.streamFailed]:
		'Bunny не удалось закодировать это видео. Загрузите его снова или проверьте файл.',
	[keys.streamPlaybackFailed]: 'Не удалось воспроизвести видео здесь.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Статус',
	[keys.statusProcessing]: 'Обработка',
	[keys.statusReady]: 'Готово',
	[keys.statusFailed]: 'Ошибка',
}
