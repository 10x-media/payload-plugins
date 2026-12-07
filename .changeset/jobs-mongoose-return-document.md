---
"@10x-media/jobs": patch
---

**Fixed: no more Mongoose deprecation warning every few seconds.** The Mongo lease store passed `new: true` to `findOneAndUpdate`, which Mongoose 9 deprecates and warns about on every call, so a worker holding the scheduler lease wrote the warning to stderr on each renewal (every 10 seconds by default). It now passes `returnDocument: 'after'`, with the same result.
