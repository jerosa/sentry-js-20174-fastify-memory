import * as Sentry from "@sentry/node";

Sentry.init({
  dsn: "https://examplePublicKey@o0.ingest.sentry.io/0",
  tracesSampleRate: 0.1,
});

import { fastify } from "fastify";
import { writeHeapSnapshot } from "v8";
import { mkdirSync } from "fs";
import { join } from "path";

const app = fastify({ logger: false });

Sentry.setupFastifyErrorHandler(app);

/**
 * Stand-in for a pg/Kysely query returning ~6 000 rows (~6 MB).
 * No external database needed — the shape and size match the real workload.
 */
async function queryDatabase(): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (let i = 0; i < 6_000; i++) {
    rows.push({
      id: i,
      name: `user_${i}`,
      email: `user_${i}@example.com`,
      bio: "x".repeat(800),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      metadata: { role: "member", preferences: { theme: "dark", lang: "en" } },
    });
  }
  return rows;
}

app.get("/data", async (_req, _reply) => {
  const rows = await queryDatabase();
  return rows;
});

app.get("/memory", async () => {
  const m = process.memoryUsage();
  return {
    rss_mb: +(m.rss / 1024 / 1024).toFixed(1),
    heapUsed_mb: +(m.heapUsed / 1024 / 1024).toFixed(1),
    heapTotal_mb: +(m.heapTotal / 1024 / 1024).toFixed(1),
    external_mb: +(m.external / 1024 / 1024).toFixed(1),
  };
});

app.get("/gc", async () => {
  if (!global.gc) return { error: "start with --expose-gc" };
  global.gc();
  return { ok: true };
});

app.get("/snapshot", async () => {
  const dir = join(process.cwd(), "snapshots");
  mkdirSync(dir, { recursive: true });
  const file = writeHeapSnapshot(join(dir, `heap-${Date.now()}.heapsnapshot`));
  return { file };
});

app.listen({ port: 3000 }, (err) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  console.log(`Server listening on http://localhost:3000  (node ${process.version})`);
});
