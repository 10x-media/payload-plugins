/**
 * Typed translation keys. Lookups must go through these constants, not string
 * literals (enforced by requireI18nKeysTyped.grit). Every key here must have a
 * value in every locale (`en.ts`), or it is a type error.
 */
export const keys = {
	pluginName: 'storageBunny:pluginName',
	streamProcessing: 'storageBunny:streamProcessing',
	streamFailed: 'storageBunny:streamFailed',
	streamPlaybackFailed: 'storageBunny:streamPlaybackFailed',
	streamGroup: 'storageBunny:streamGroup',
	status: 'storageBunny:status',
	statusProcessing: 'storageBunny:statusProcessing',
	statusReady: 'storageBunny:statusReady',
	statusFailed: 'storageBunny:statusFailed',
} as const

export type TranslationKey = (typeof keys)[keyof typeof keys]
