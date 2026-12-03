import { keys, type TranslationKey } from './keys'

/**
 * Chinese values, keyed by the typed constants in `keys.ts`. The
 * `Record<TranslationKey, string>` annotation makes a missing or unknown key a
 * type error. `translations/index.ts` nests these for Payload.
 */
export const zh: Record<TranslationKey, string> = {
	[keys.pluginName]: 'Storage Bunny',
	[keys.streamProcessing]: 'Bunny 正在对此视频进行编码，准备就绪后将显示预览。',
	[keys.streamFailed]: 'Bunny 无法对此视频进行编码。请重新上传或检查文件。',
	[keys.streamPlaybackFailed]: '无法在此处播放该视频。',
	[keys.streamGroup]: 'Bunny Stream',
	[keys.status]: '状态',
	[keys.statusProcessing]: '处理中',
	[keys.statusReady]: '已就绪',
	[keys.statusFailed]: '失败',
}
