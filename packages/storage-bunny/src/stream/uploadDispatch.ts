import type { TusHeaders } from '../bunny/streamApi'

/** The name of the plugin's browser upload, the `payload:upload:<name>` event its handler takes. */
export const UPLOAD_DISPATCH_NAME = 'bunny-storage'

/** The header that carries a relay token. */
export const RELAY_TOKEN_HEADER = 'X-Bunny-Storage-Token'

/** What the browser handler receives with the instructions. */
export type UploadDispatchData =
	| { kind: 'tus'; uploadUrl: string; headers: TusHeaders }
	| { kind: 'relay'; token: string }
