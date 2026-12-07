---
"@10x-media/jobs": minor
---

**New: `createWorker` runs each queue in its own loop.** Payload runs a batch of jobs to its end before claiming the next, so one long job used to hold up every queue the worker ran. Now a long job only holds up its own queue, as with an `autoRun` entry per queue. `queues` also takes batch sizes per queue, with `'*'` for every queue not named: `createWorker({ queues: { reports: 1, '*': 10 } })`. Without `queues` the worker runs as before, one loop for every queue. A `queues` list now runs its queues side by side instead of one after the other, each with `runLimit`.
