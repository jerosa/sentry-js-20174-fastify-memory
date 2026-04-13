# Reproduction — sentry-javascript#20174

Memory leak when using `@sentry/node` with Fastify v5 and `setupFastifyErrorHandler`.

Reproduction of: https://github.com/getsentry/sentry-javascript/issues/20174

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

`/data` simulates a pg/Kysely query returning ~6 000 rows. This mimics a database call.
