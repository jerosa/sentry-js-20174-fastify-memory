import Sentry from "@sentry/node";

import { fastify } from "fastify";
import type { Pool } from "pg";
import { writeHeapSnapshot } from "v8";
import { mkdirSync } from "fs";
import { join } from "path";

import { createPgPool } from "./db.js";

const app = fastify({ logger: false });

Sentry.setupFastifyErrorHandler(app);

interface Row {
  id: number;
  name: string;
  email: string;
  bio: string;
  created_at: string;
  updated_at: string;
  metadata: { role: string; preferences: { theme: string; lang: string } };
}

let pool: Pool;

/**
 * Deepest layer — runs the real pg query.
 *
 * `SELECT * FROM users` returns ~6 000 rows (~6 MB) through the pg driver.
 * The retention chain reported by memlab runs through each pg `Connection`
 * in the pool:
 *
 *   Connection → patchedClientConnectCallback → patchedCallback → cb → Result
 *
 * `patchedClientConnectCallback` / `patchedCallback` come from the OTel pg
 * instrumentation installed by Sentry. Each Connection in the pool holds its
 * last query's `Result` alive through that callback chain.
 */
async function driverLayer(): Promise<Row[]> {
  const result = await pool.query<Row>("SELECT * FROM users");
  return result.rows;
}

/** Stands in for the Kysely repository layer. */
async function repositoryLayer(): Promise<Row[]> {
  const rows = await driverLayer();
  return rows;
}

/** Stands in for the application service layer. */
async function applicationServiceLayer(): Promise<Row[]> {
  const rows = await repositoryLayer();
  return rows;
}

app.get("/data", async (_req, _reply) => {
  const rows = await applicationServiceLayer();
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

async function start(): Promise<void> {
  pool = await createPgPool();

  app.listen({ port: 3000 }, (err) => {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    console.log(
      `Server listening on http://localhost:3000  (node ${process.version})`,
    );
  });
}

void start();
