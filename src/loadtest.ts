/**
 * Keep-alive load test against the Fastify server.
 *
 * Sends batches of requests over persistent HTTP/1.1 connections and prints
 * memory stats between batches after forcing GC.
 *
 * Env vars:
 *   BATCHES      number of rounds                (default 10)
 *   BATCH_SIZE   requests per round              (default 100)
 *   CONCURRENCY  parallel keep-alive connections (default 10)
 */

import http from "http";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const BATCHES = Number(process.env.BATCHES ?? 10);
const BATCH_SIZE = Number(process.env.BATCH_SIZE ?? 100);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 10);

const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY });

function get(path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(path, BASE);
    http
      .get(
        { hostname: u.hostname, port: u.port, path: u.pathname, agent },
        (res) => {
          let len = 0;
          res.on("data", (c: Buffer) => (len += c.length));
          res.on("end", () => resolve(len));
        },
      )
      .on("error", reject);
  });
}

function getJson(path: string): Promise<Record<string, number>> {
  return new Promise((resolve, reject) => {
    const u = new URL(path, BASE);
    http
      .get(
        { hostname: u.hostname, port: u.port, path: u.pathname, agent },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve(JSON.parse(Buffer.concat(chunks).toString())),
          );
        },
      )
      .on("error", reject);
  });
}

async function runBatch(): Promise<void> {
  const pending: Promise<number>[] = [];
  for (let i = 0; i < BATCH_SIZE; i++) {
    if (pending.length >= CONCURRENCY) await Promise.race(pending);
    const p = get("/data").then((n) => {
      pending.splice(pending.indexOf(p), 1);
      return n;
    });
    pending.push(p);
  }
  await Promise.all(pending);
}

async function gcAndMeasure(): Promise<Record<string, number>> {
  await getJson("/gc");
  await new Promise((r) => setTimeout(r, 500));
  await getJson("/gc");
  await new Promise((r) => setTimeout(r, 500));
  return getJson("/memory");
}

async function main(): Promise<void> {
  console.log(
    `Load test: ${BATCHES} batches × ${BATCH_SIZE} reqs, concurrency ${CONCURRENCY}, keep-alive ON\n`,
  );

  const baseline = await gcAndMeasure();
  const heapHistory: number[] = [baseline.heapUsed_mb];
  console.log(
    `Baseline  heap ${baseline.heapUsed_mb} MB  rss ${baseline.rss_mb} MB`,
  );

  for (let b = 1; b <= BATCHES; b++) {
    process.stdout.write(`Batch ${b}/${BATCHES} …`);
    await runBatch();
    await new Promise((r) => setTimeout(r, 2000));
    const m = await gcAndMeasure();
    const delta = +(
      m.heapUsed_mb - heapHistory[heapHistory.length - 1]
    ).toFixed(1);
    heapHistory.push(m.heapUsed_mb);
    console.log(
      ` heap ${m.heapUsed_mb} MB  rss ${m.rss_mb} MB  (${delta >= 0 ? "+" : ""}${delta})`,
    );
  }

  console.log(
    `\nHeap trend (MB): ${heapHistory.map((v) => v.toFixed(1)).join(" → ")}`,
  );
  const growth = +(
    heapHistory[heapHistory.length - 1] - heapHistory[0]
  ).toFixed(1);
  console.log(`Total heap change: ${growth >= 0 ? "+" : ""}${growth} MB`);

  console.log("\nKeep-alive connections still open — press Ctrl-C to exit.");
  await new Promise((r) => setTimeout(r, 120_000));
  agent.destroy();
}

main();
