# @10x-media/storage-bunny

> [!IMPORTANT]
> **Payload 4 only.** This adapter targets Payload `4.0.0-beta` on Next.js and TanStack Start and is released under the `alpha` tag (`pnpm add @10x-media/storage-bunny@alpha`). There is no Payload 3 version.
>
> Found a problem? Please [open an issue](https://github.com/10x-media/payload-plugins/issues/new?labels=v4) with the **`v4`** label.

A [Bunny.net](https://bunny.net) storage adapter for Payload. Upload collections keep their files in a Bunny storage zone and serve them through its pull zone, straight from the CDN or through Payload's access control with signed redirects.

[![npm](https://img.shields.io/npm/v/@10x-media/storage-bunny/alpha?style=flat-square)](https://www.npmjs.com/package/@10x-media/storage-bunny)

Part of the [@10x-media Payload plugins](https://github.com/10x-media/payload-plugins) collection. In alpha on this branch: published under the `alpha` dist-tag until Payload 4 is stable.

## Features

- **Bunny Storage** for any upload collection: uploads (streamed from disk for spooled files), deletes, copies, and moves, in any storage region.
- **CDN URLs** with `disablePayloadAccessControl`, rebuilt on every read, with a `urlTransform` hook and image variants as admin thumbnails.
- **Payload's file route** with range requests, `ETag`, the document's content type, and a script-blocking policy on SVG.
- **Signed URLs** with Bunny token authentication: a `302` to a short-lived CDN link after Payload's access check, or signed links stored on the document.
- **Cache purge** on delete, with the account API key.
- **Bunny Stream** for a collection's videos: signed HLS behind Payload's access check, encoding status from a webhook or a scheduled sync, an HLS player in the admin and for your frontend.
- **Browser uploads** straight to Bunny: videos to Stream over resumable TUS, other files to S3 zones with multipart and progress.
- **Several zones** in one app, one `bunnyStorage()` call each, for example a public zone and a token-protected one.

## Quick start

```bash
pnpm add @10x-media/storage-bunny@alpha @payloadcms/plugin-cloud-storage
```

```ts
// payload.config.ts
import { buildConfig } from 'payload'
import { bunnyStorage } from '@10x-media/storage-bunny'

export default buildConfig({
  storage: [
    bunnyStorage({
      storage: {
        zoneName: process.env.BUNNY_STORAGE_ZONE_NAME!,
        apiKey: process.env.BUNNY_STORAGE_API_KEY!, // storage zone password
        hostname: process.env.BUNNY_STORAGE_HOSTNAME!, // my-zone.b-cdn.net
      },
      collections: {
        media: { prefix: 'media', disablePayloadAccessControl: true },
      },
    }),
  ],
})
```

`bunnyStorage()` returns a Payload `StorageAdapter` for the `storage` array, like Payload's `s3Storage()`, rather than a plugin built with `definePlugin` as the other `@10x-media` packages are. Storage adapters are initialised before plugins, and an app may register several of them; `definePlugin` keys plugins by slug, so a second zone would replace the first.

## Documentation

Full documentation at [docs.10xmedia.de](https://docs.10xmedia.de/storage-bunny):

- [Overview](https://docs.10xmedia.de/storage-bunny)
- [Quick start](https://docs.10xmedia.de/storage-bunny/quick-start)
- [Storage](https://docs.10xmedia.de/storage-bunny/storage)
- [Signed URLs](https://docs.10xmedia.de/storage-bunny/signed-urls)
- [Stream](https://docs.10xmedia.de/storage-bunny/stream)
- [Browser uploads](https://docs.10xmedia.de/storage-bunny/client-uploads)
- [Multiple instances](https://docs.10xmedia.de/storage-bunny/multiple-instances)
- [Known issues](https://docs.10xmedia.de/storage-bunny/known-issues)

## License

[MIT](./LICENSE). Copyright 10x Media GmbH.
