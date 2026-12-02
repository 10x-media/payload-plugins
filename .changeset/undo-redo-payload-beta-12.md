---
'@10x-media/undo-redo': patch
---

Requires Payload 4.0.0-beta.12. Payload removed the per-field `isModified` flag in that release and now drops a stale autosave or form-state response on its own, by form revision. Undo and redo no longer set the flag on restored fields, and the peers on `payload` and `@payloadcms/ui` move to `^4.0.0-beta.12`: on an earlier beta a slow autosave response could again overwrite a value undo had just restored.
