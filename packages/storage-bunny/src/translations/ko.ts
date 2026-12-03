import { keys, type TranslationKey } from './keys'

/**
 * Korean values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const ko: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]:
		'Bunny가 이 동영상을 인코딩하는 중입니다. 준비되면 미리보기가 표시됩니다.',
	[keys.streamFailed]:
		'Bunny가 이 동영상을 인코딩하지 못했습니다. 다시 업로드하거나 파일을 확인하세요.',
	[keys.streamPlaybackFailed]: '여기에서 동영상을 재생할 수 없습니다.',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: '상태',
	[keys.statusProcessing]: '처리 중',
	[keys.statusReady]: '준비됨',
	[keys.statusFailed]: '실패',
}
