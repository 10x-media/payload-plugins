---
'@10x-media/storage-bunny': patch
---

A collection with `thumbnail: { sizeName }` no longer gives files that are not images a `thumbnailURL` pointing at the file itself. Without the variant, the adapter fell back to the document's own URL whatever its type, so every PDF, spreadsheet or archive showed as a broken image instead of its file type icon, and previews that pick an icon when `thumbnailURL` is empty never got the chance. The original is now the fallback only for `image/*`; any other file gets `null`. A Stream collection gives only `video/*` documents Bunny's poster frame: for audio Bunny answers with a generic glyph, so audio now falls back the same way as other files.
