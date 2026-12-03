import type { TusHeaders } from '../bunny/streamApi'

/** The name of the plugin's browser upload, the `payload:upload:<name>` event its handler takes. */
export const UPLOAD_DISPATCH_NAME = 'bunny-storage'

/** The header that carries a relay token. */
export const RELAY_TOKEN_HEADER = 'X-Bunny-Storage-Token'

/** The endpoint, under Payload's API route, that hands a browser back an earlier TUS upload. */
export const RESUME_PATH = '/bunny-storage/stream/resume'

/** What the browser handler receives with the instructions. */
export type UploadDispatchData =
	| {
			kind: 'tus'
			uploadUrl: string
			headers: TusHeaders
			/** Lets the browser trade this upload for its own earlier one of the same file. */
			resumeToken: string
			/** When cleanup may delete the video if no document saved it, in milliseconds since the epoch. */
			resumeUntil: number
	  }
	| { kind: 'relay'; token: string }

/** What the browser sends to {@link RESUME_PATH}. */
export type ResumeRequest = { token: string; previousVideoId: string }

/** The earlier upload, with a receipt that names its video, as {@link RESUME_PATH} answers. */
export type ResumedUpload = {
	uploadUrl: string
	headers: TusHeaders
	filename: string
	uploadReference: Record<string, unknown>
	/** The earlier upload's new deadline: resuming renews it. */
	resumeUntil: number
}
