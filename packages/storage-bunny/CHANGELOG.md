# @10x-media/storage-bunny

## 4.0.0-alpha.3

### Minor Changes

- Add `BunnyStreamViewer` to `@10x-media/storage-bunny/client`: the Stream preview for a document it is given, such as a list row in a drawer, rather than the open form. It shows the same player, encoding notice and failure notice as the edit view's preview, and asks the status endpoint while Bunny encodes only while it is mounted. Its props match `@10x-media/document-preview`'s viewer props, so it can be registered as that plugin's `video/*` viewer, which then also covers the edit view, where the document preview plugin sets `filePreview` itself.

## 4.0.0-alpha.2

### Patch Changes

- A collection with `thumbnail: { sizeName }` no longer gives files that are not images a `thumbnailURL` pointing at the file itself. Without the variant, the adapter fell back to the document's own URL whatever its type, so every PDF, spreadsheet or archive showed as a broken image instead of its file type icon, and previews that pick an icon when `thumbnailURL` is empty never got the chance. The original is now the fallback only for `image/*`; any other file gets `null`. A Stream collection gives only `video/*` documents Bunny's poster frame: for audio Bunny answers with a generic glyph, so audio now falls back the same way as other files.

- Browser uploads of Stream videos no longer fail with a 404 when the server and the browser reach different Bunny API nodes. Bunny keeps a TUS upload only on the node that created it, and `video.bunnycdn.com` resolves to different nodes for different resolvers, so an upload the server opened could be unknown to the node the browser sent its bytes to. The server now only creates the video and signs the TUS headers; the browser opens the upload itself at `endpoint`, and remembers its upload URL in `localStorage` to resume after a reload. When a node no longer knows an upload, mid-upload or on resume, the browser opens a new one for the same video. The server checks that an upload finished by the video's status, which Bunny moves past `0` only once the last byte has arrived. The `tus` upload instructions now carry `endpoint` and `metadata` instead of `uploadUrl`, and the resume endpoint no longer answers with `uploadUrl`; a frontend of your own passes `endpoint`, `headers` and `metadata` to `tus-js-client`.

## 4.0.0-alpha.1

### Minor Changes

- Add the Bunny Storage adapter: files, CDN URLs, signed URLs, purge, several zones, Bunny Stream videos, and browser uploads: videos to Stream over TUS, other files to S3 zones.
