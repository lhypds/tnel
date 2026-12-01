# Good to know

- A published page is public. tnel checks the token of agents, not of visitors:
  anyone with the URL sees the page, and the list on the front page hands out
  every URL unless it is [locked](Locking%20the%20list.md). Publish only what may be seen.
- The local server sees `Host: localhost:8033` (so dev servers that only answer
  to their own name keep working) and the public one in `X-Forwarded-Host`.
- Redirects to `http://localhost:8033/…` are rewritten to the public URL.
- WebSockets to a published page pass through, hot reload included.
- `pnpm test` runs the end-to-end tests: a real local server, server and agent.
