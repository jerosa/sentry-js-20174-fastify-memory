# Reproduction — sentry-javascript#20174

Memory leak when using `@sentry/node` with Fastify v5 and
`setupFastifyErrorHandler`.

Reproduction of: https://github.com/getsentry/sentry-javascript/issues/20174

## Changes from @s1gr1d's original scaffold

This fork closes the gap between the original scaffold and the setup used in
the investigation that produced the issue. Three adjustments — all needed
before memlab surfaces the retention pattern described in the issue:

1.  **`nodeProfilingIntegration()` + `profilesSampleRate: 1.0`** in
    `src/instrument.ts`. The issue calls out `PROFILE_MAP` (LRUMap) as a second
    retention path keeping Sentry scopes alive. Without the profiling
    integration, that path is absent.

2.  **Real `pg` driver over TCP** (`src/db.ts` + `docker-compose.yml`). The
    retention chain surfaced by memlab runs through pg's own `Connection`:

        Connection → patchedClientConnectCallback → patchedCallback → cb → Result

    `patchedClientConnectCallback` / `patchedCallback` come from the OTel pg
    instrumentation installed by Sentry. This requires the actual wire
    protocol — a synthetic array builder or `pg-mem` (in-memory) does not
    reproduce it because there is no Connection for the instrumentation to
    wrap. `pg-mem` is kept as a fallback when `DATABASE_URL` is unset, but
    the leak only surfaces against a real Postgres.

3.  **Layered async chain** (handler → application service → repository →
    driver) in `src/index.ts`, matching the call stack in the investigation.
    A single-layer `async function` wrapping a synchronous loop gets flattened
    by V8 and does not reproduce the nested Generator retention chain.

## Setup

```bash
npm install
npm run build
docker compose up -d      # Postgres on localhost:5433
```

## Reproduce

### 1. Start the server

```bash
DATABASE_URL="postgresql://repro:repro@localhost:5433/repro" npm run server
```

The server seeds a `users` table with 6 000 rows on startup (~6 MB per
`SELECT *`). This takes a few seconds.

If `DATABASE_URL` is unset the server falls back to `pg-mem`, but the leak
will not reproduce in that mode (see note above).

### 2. Run the load test (separate terminal)

```bash
npm run loadtest
```

Default: 10 batches × 100 requests over 10 keep-alive sockets. Override
with env vars:

| Var           | Default | Purpose                     |
| ------------- | ------- | --------------------------- |
| `BATCHES`     | 10      | Number of rounds            |
| `BATCH_SIZE`  | 100     | Requests per round          |
| `CONCURRENCY` | 10      | Parallel keep-alive sockets |

### 3. Take heap snapshots

From a third terminal:

```bash
curl -s http://localhost:3000/gc > /dev/null
curl -s http://localhost:3000/snapshot      # baseline (before load)
# ... let the load test run ...
curl -s http://localhost:3000/snapshot      # target (mid-load)
# ... more load ...
curl -s http://localhost:3000/snapshot      # final
```

Snapshots land in `./snapshots/`.

### 4. Analyze with memlab

```bash
./node_modules/.bin/memlab find-leaks \
  --baseline snapshots/<baseline>.heapsnapshot \
  --target snapshots/<target>.heapsnapshot \
  --final snapshots/<final>.heapsnapshot
```

### Helper endpoints

| Endpoint    | Description                                    |
| ----------- | ---------------------------------------------- |
| `/data`     | `SELECT * FROM users` (~6 000 rows, ~6 MB)     |
| `/memory`   | Current RSS / heap stats                       |
| `/gc`       | Force garbage collection (needs `--expose-gc`) |
| `/snapshot` | Write a V8 heap snapshot                       |

## What memlab finds

Two rounds of 15 × 50 requests against Docker Postgres 16 over 10 keep-alive
sockets, macOS + Node 22.15.1:

- **Baseline**: heap 23 MB, RSS 106 MB
- **After round 1**: heap 84 MB, RSS 700 MB
- **After round 2**: heap 124 MB, RSS 849 MB (heap keeps growing)

`memlab find-leaks` diff of baseline → target → final:

| name                           |   count | retainedSize |
| ------------------------------ | ------: | -----------: |
| `Object`                       | 162 675 |     130.5 MB |
| `contextWrapper` (closure)     |      18 |     124.4 MB |
| `''` (closure)                 |     222 |     124.4 MB |
| `Connection` (object)          |       9 |      62.2 MB |
| `patchedClientConnectCallback` |       9 |      62.2 MB |
| `PendingItem`                  |       9 |      62.2 MB |
| `Promise`                      |      19 |      62.2 MB |
| `patchedCallback` (closure)    |       9 |      62.1 MB |
| `cb` (closure)                 |       9 |      62.1 MB |
| `Result` (object)              |       9 |      62.1 MB |
| `Socket`                       |       9 |        17 KB |

9 pg Connections (the pool size) each retain their last `Result` (6 000-row
query response, ~6.9 MB) through:

    Connection → patchedClientConnectCallback → patchedCallback → cb → Result

18 `contextWrapper` closures (Sentry's async-context wrapper) retain
124 MB in total.

memlab technically reports _0 leaks_ because the retention is bounded by
pool size × one in-flight Result per connection, but the 124 MB held in
`contextWrapper` and the 62 MB held through pg's instrumented callbacks
match the production trace one-for-one.

## Why each piece matters

Remove any one and the diff collapses:

- **Without profiling**: `Scope` / `PROFILE_MAP` retention path is gone — RSS
  still grows but the scope-chain portion of the diff vanishes.
- **Without real pg (pg-mem fallback)**: no `Connection` / `patchedCallback`
  / `Result` in the diff. This is why the original scaffold did not
  reproduce.
- **Without layered async**: V8 flattens the handler and the `Result` rows
  do not get captured in `parameters_and_registers`.
