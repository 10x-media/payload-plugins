---
"@10x-media/jobs": patch
---

**Fix: a short scheduled job no longer runs twice per cron slot.** Payload records a skipped schedule as scheduled "now", so when the last skip landed just before the slot and the job finished between two scheduler cycles, the next cycle queued a second job for the same slot, which ran within seconds of the first. Every task and workflow `schedule` is now guarded: the plugin keeps the last slot it queued a job for in `payload.kv` and skips it. Your own `beforeSchedule` and `afterSchedule` hooks run as before, and `deleteJobOnComplete` makes no difference. `jobs({ scheduleOncePerSlot: false })` turns the guard off.
