import { createHmac, timingSafeEqual } from 'node:crypto'
import type { PayloadHandler } from 'payload'

import { webhookVideoStateOf } from '../bunny/streamApi'
import { REGISTRY_KEY, type Registry } from '../registry'
import { writeVideoStatus } from './status'

export const WEBHOOK_PATH = '/bunny-storage/stream/webhook'

/**
 * Checks Bunny's webhook signature: lowercase hex HMAC-SHA256 of the raw body, keyed with the
 * library's read-only API key, version `v1`.
 */
export const isValidWebhookSignature = (
	headers: Headers,
	body: string,
	secret: string
): boolean => {
	if (
		headers.get('X-BunnyStream-Signature-Version') !== 'v1' ||
		headers.get('X-BunnyStream-Signature-Algorithm') !== 'hmac-sha256'
	) {
		return false
	}
	const given = Buffer.from(headers.get('X-BunnyStream-Signature') ?? '', 'utf8')
	const expected = Buffer.from(createHmac('sha256', secret).update(body, 'utf8').digest('hex'))
	return given.length === expected.length && timingSafeEqual(given, expected)
}

type WebhookEvent = { VideoLibraryId?: unknown; VideoGuid?: unknown; Status?: unknown }

const parse = (body: string): WebhookEvent | undefined => {
	try {
		const value = JSON.parse(body) as unknown
		return value && typeof value === 'object' ? (value as WebhookEvent) : undefined
	} catch {
		return undefined
	}
}

/**
 * Bunny's status webhook. It answers 503 when no document records the video yet, because a
 * webhook can beat the save that records it; Bunny retries 5xx answers for about four hours.
 */
export const webhookHandler: PayloadHandler = async (req) => {
	const body = (await req.text?.()) ?? ''
	const event = parse(body)
	const libraryId = Number(event?.VideoLibraryId)
	const videoId = typeof event?.VideoGuid === 'string' ? event.VideoGuid : ''
	const registry = req.payload.config.custom?.[REGISTRY_KEY] as Registry | undefined
	const library = registry?.instances.find(
		(instance) => instance.library?.libraryId === libraryId && instance.library.webhookSecret
	)?.library
	if (!library?.webhookSecret || !videoId) {
		return Response.json({ error: 'Unknown library' }, { status: 404 })
	}
	if (!isValidWebhookSignature(req.headers, body, library.webhookSecret)) {
		return Response.json({ error: 'Invalid signature' }, { status: 401 })
	}
	const state = webhookVideoStateOf(Number(event?.Status))
	if (!state) {
		return Response.json({ ignored: true })
	}
	const found = await writeVideoStatus({
		payload: req.payload,
		registry,
		libraryId,
		videoId,
		state,
		req,
	})
	if (!found) {
		return Response.json({ error: 'No document records this video yet' }, { status: 503 })
	}
	return Response.json({ ok: true })
}
