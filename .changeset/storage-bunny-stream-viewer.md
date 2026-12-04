---
'@10x-media/storage-bunny': minor
---

Add `BunnyStreamViewer` to `@10x-media/storage-bunny/client`: the Stream preview for a document it is given, such as a list row in a drawer, rather than the open form. It shows the same player, encoding notice and failure notice as the edit view's preview, and asks the status endpoint while Bunny encodes only while it is mounted. Its props match `@10x-media/document-preview`'s viewer props, so it can be registered as that plugin's `video/*` viewer, which then also covers the edit view, where the document preview plugin sets `filePreview` itself.
