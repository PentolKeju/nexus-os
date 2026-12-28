# Nexus OS · task queue for local AI

Nexus lets a user queue work from a browser while the computer that runs the model is offline. A Cloudflare Worker manages device pairing and task state. A D1 database stores the queue. Once a paired computer connects, the desktop client can request work and run the model through Ollama.

## Explore the backend

- Start with `schema.sql` to inspect the tables and indexes.
- Follow task transitions in `src/tasks.js` and device requests in `src/devices.js`.
- Inspect the local test harness in `tests/harness.mjs`. It provisions temporary credentials and a simulated D1 database.

## Run locally

Use Node.js 24 and npm. Run `npm ci` followed by `npm test` in this folder. The tests use Miniflare and do not require a Cloudflare account.

This portfolio extract includes the Worker, schema and tests. It excludes production configuration, desktop clients and the complete dashboard. In the full system the model runs locally, while task content and outputs travel through the hosted service.
