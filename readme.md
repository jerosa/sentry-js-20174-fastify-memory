# Reproduction — sentry-javascript#20174

Memory leak when using `@sentry/node` with Fastify v5 and `setupFastifyErrorHandler`.

## Setup

```bash
npm install
npm run build
```

## Reproduce

### 1. Start the server

```bash
npm run server
```

### 2. Run the load test (separate terminal)

```bash
npm run loadtest
```

Uses HTTP/1.1 keep-alive connections. Default: 10 batches × 100 requests, 10 concurrent connections.

Override with env vars:

```bash
BATCHES=20 BATCH_SIZE=200 CONCURRENCY=20 npm run loadtest
```

### 3. Take heap snapshots

While the load test runs (or between batches), take 3 snapshots over ~10 minutes:

```bash
npm run snapshot   # snapshot 1
# wait ~5 min
npm run snapshot   # snapshot 2
# wait ~5 min
npm run snapshot   # snapshot 3
```

Snapshots land in `./snapshots/`.

### 4. Analyze with memlab

```bash
npx memlab find-leaks --snapshot-dir ./snapshots
```

### Helper endpoints

| Endpoint     | Description                            |
| ------------ | -------------------------------------- |
| `/data`      | Returns ~6 000 rows (~6 MB per request)|
| `/memory`    | Current RSS / heap stats               |
| `/gc`        | Force garbage collection               |
| `/snapshot`  | Write a V8 heap snapshot               |

## What happens

`/data` simulates a pg/Kysely query returning ~6 000 rows. This stands in for a real database — no external DB required.

With Sentry + `setupFastifyErrorHandler`, memory grows steadily under sustained keep-alive load.

### Retention chain (from memlab)

```
TCPSocketWrap (alive — HTTP keep-alive)
  → Socket → _httpMessage → ServerResponse [23.6 MB]
    → _events.close → [contextWrapper]        ← added by Sentry/OTel
      → context → callback chain
        → fulfilled → Promise → PromiseReaction
          → Generator (suspended async function) [23.6 MB]
            → parameters_and_registers          ← local variables (query results)
```

Sentry's OTel HTTP instrumentation binds a `contextWrapper` to the `close` event on `ServerResponse`. With HTTP/1.1 keep-alive, the socket outlives individual responses, keeping the entire async context — including large query result arrays held in generator locals — pinned until the socket finally closes.
