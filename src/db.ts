import { Pool, type Pool as PgPool } from "pg";
import { newDb } from "pg-mem";

/**
 * Returns a pg Pool.
 *
 * - If `DATABASE_URL` is set, connects to a real Postgres over TCP. This
 *   exercises pg's `Connection` with a real `Socket` whose `_events`
 *   accumulate the Sentry/OTel listeners seen in the original memlab trace:
 *
 *       Socket → Connection._events → reportStreamError → callback → contextWrapper
 *
 *   Use `docker compose up -d` to start the bundled Postgres.
 *
 * - Otherwise falls back to `pg-mem` (in-memory). This keeps the repro
 *   runnable without Docker but bypasses pg's wire protocol, so the pg-side
 *   socket retention chain above cannot be reproduced with it.
 *
 * Either way, the pool seeds a `users` table with 6 000 rows on startup to
 * match the original workload (~6 MB per `SELECT *`).
 */
export async function createPgPool(): Promise<PgPool> {
  const pool = process.env.DATABASE_URL
    ? createRealPool(process.env.DATABASE_URL)
    : createInMemoryPool();

  await seed(pool);
  return pool;
}

function createRealPool(connectionString: string): PgPool {
  console.log(`[db] connecting to Postgres: ${connectionString}`);
  return new Pool({ connectionString, max: 10 });
}

function createInMemoryPool(): PgPool {
  console.log(
    "[db] DATABASE_URL unset — using pg-mem (in-memory). " +
      "The pg-over-TCP retention chain cannot reproduce in this mode.",
  );
  const db = newDb({ autoCreateForeignKeyIndices: true });
  const { Pool: MemPool } = db.adapters.createPg();
  return new MemPool() as PgPool;
}

async function seed(pool: PgPool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id          INTEGER,
      name        TEXT,
      email       TEXT,
      bio         TEXT,
      created_at  TEXT,
      updated_at  TEXT,
      metadata    JSONB
    );
  `);

  const { rows } = await pool.query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM users",
  );
  if (Number(rows[0]?.count ?? 0) >= 6_000) {
    console.log("[db] users table already seeded");
    return;
  }

  console.log("[db] seeding 6 000 users …");
  const now = new Date().toISOString();
  const bio = "x".repeat(800);
  const metadata = JSON.stringify({
    role: "member",
    preferences: { theme: "dark", lang: "en" },
  });

  for (let i = 0; i < 6_000; i++) {
    await pool.query(`INSERT INTO users VALUES ($1, $2, $3, $4, $5, $6, $7);`, [
      i,
      `user_${i}`,
      `user_${i}@example.com`,
      bio,
      now,
      now,
      metadata,
    ]);
  }
  console.log("[db] seed complete");
}
