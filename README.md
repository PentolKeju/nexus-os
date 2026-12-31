# Nexus OS

**A task queue for a PC that might be asleep.** I wanted to send work from a browser, keep it in a queue and let one of my computers run a local model when it comes online.

[Task transitions](src/tasks.js) · [Device selection](src/devices.js) · [SQL schema](schema.sql) · [Integration tests](tests/worker.test.mjs)

## What if two machines ask for the same task?

A Cloudflare Worker handles approval and dispatch. D1 stores the task and its lease. A lease gives one paired device the right to submit a result for that attempt.

```mermaid
sequenceDiagram
    participant UI as Browser
    participant Q as Worker and D1
    participant PC as Desktop
    participant L as Laptop
    UI->>Q: Approve task
    PC->>Q: Poll for work
    L->>Q: Poll for work
    Q-->>PC: Task and lease
    Q-->>L: No task available
    PC->>Q: Result with current lease
    UI->>Q: Review result
```

The diagram shows one possible winner. If the lease expires, the task fails and waits for an explicit retry and approval. A delayed result from the old attempt cannot overwrite the new one.

## Run locally

Use Node.js 24 and npm. The [test harness](tests/harness.mjs) starts Miniflare with temporary credentials and a local D1 database. No Cloudflare account or model download is needed.

```sh
npm ci
npm test
```

| Scenario | What the test checks |
| --- | --- |
| Two simultaneous polls | Exactly one client receives the queued task. |
| A late result after a retry | The Worker rejects the old lease and accepts the new result. |
| A computer goes offline | Work waits for an eligible device. |
| A CSV spans two years | Entries sort by month and integer cents preserve a negative one-cent balance. |
| A journal entry is reversed twice | The second reversal is rejected and the accounts remain balanced. |

## What leaves the device?

The full desktop client runs models through Ollama. Task prompts and outputs pass through the hosted service. In the [cash summary tool](public/static/cash.js), the browser parses the source CSV locally and submits aggregate totals.

This repository contains the Worker, SQL schema, browser summary function and tests. The full dashboard, desktop clients and production settings are private.
