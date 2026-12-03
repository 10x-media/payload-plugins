import { keys, type TranslationKey } from './keys'

/**
 * Arabic values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const ar: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]: 'يقوم Bunny بترميز هذا الفيديو. ستظهر المعاينة عند اكتمال المعالجة.',
	[keys.streamFailed]: 'تعذّر على Bunny ترميز هذا الفيديو. أعد رفعه أو تحقق من الملف.',
	[keys.streamPlaybackFailed]: 'تعذّر تشغيل الفيديو هنا.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: 'الحالة',
	[keys.statusProcessing]: 'قيد المعالجة',
	[keys.statusReady]: 'جاهز',
	[keys.statusFailed]: 'فشل',
}
