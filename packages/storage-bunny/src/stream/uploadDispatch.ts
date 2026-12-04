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
			/**
			 * Where the browser creates its TUS upload. The server never creates one: Bunny keeps an
			 * upload only on the API node that created it, and the browser may reach another node.
			 */
			endpoint: string
			headers: TusHeaders
			/** The TUS `Upload-Metadata` Bunny reads: the file's type and the video's title. */
			metadata: { filetype: string; title: string }
			/** Lets the browser trade this upload for its own earlier one of the same file. */
			resumeToken: string
			/** When cleanup may delete the video if no document saved it, in milliseconds since the epoch. */
			resumeUntil: number
	  }
	| { kind: 'relay'; token: string }

/** What the browser sends to {@link RESUME_PATH}. */
export type ResumeRequest = { token: string; previousVideoId: string }

/**
 * The earlier upload, with a receipt that names its video, as {@link RESUME_PATH} answers. The
 * browser resumes at the TUS upload URL it remembered, since only it knows the node that holds it.
 */
export type ResumedUpload = {
	headers: TusHeaders
	filename: string
	uploadReference: Record<string, unknown>
	/** The earlier upload's new deadline: resuming renews it. */
	resumeUntil: number
}
