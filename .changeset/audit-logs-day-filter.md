---
'@10x-media/audit-logs': patch
---

The From and To dates of the audit log's Date filter cover the whole day they name, in the viewer's timezone. Both used to stand for about noon UTC, so the same day in From and To usually matched nothing, and a longer range did not cover whole days.
