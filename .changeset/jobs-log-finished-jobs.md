---
"@10x-media/jobs": minor
---

**New: `logJobs` writes one line per finished job run.** `jobs({ logJobs: true })` logs `@10x-media/jobs: job finished` at `info` with the job's id, task or workflow slug, queue, outcome, how long the handler ran (`durationMs`), how long the job had been due before it started (`waitedMs`), the attempt and the process's resident memory. A workflow job logs once, not per task. Off by default; the fields are exported as `JobLogLine`.
