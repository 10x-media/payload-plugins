import { keys, type TranslationKey } from './keys'

/**
 * Ukrainian values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const uk: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'Bunny кодує це відео. Попередній перегляд з’явиться, коли воно буде готове.',
	[keys.streamFailed]:
		'Bunny не вдалося закодувати це відео. Завантажте його ще раз або перевірте файл.',
	[keys.streamPlaybackFailed]: 'Не вдалося відтворити відео тут.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'Статус',
	[keys.statusProcessing]: 'Обробка',
	[keys.statusReady]: 'Готово',
	[keys.statusFailed]: 'Помилка',
}
