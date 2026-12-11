---
'@10x-media/conversations': patch
---

The SSE client stops reconnecting when the stream answers 401, until the keys are watched again with fresh tokens. A tab left open after its user signed out used to retry every 30 seconds for the life of the page, and each try logged a 401 on the server.
