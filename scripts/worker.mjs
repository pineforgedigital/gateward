#!/usr/bin/env node
import fs from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const srcRoot = path.join(repoRoot, "src");
const srcRootUrl = pathToFileURL(srcRoot).href;

function resolveTsCandidate(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.mts`,
    `${basePath}.mjs`,
    `${basePath}.js`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.tsx"),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return pathToFileURL(candidate).href;
      }
    } catch {
      // continue scanning candidates
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const resolved = resolveTsCandidate(path.join(srcRoot, specifier.slice(2)));
      if (resolved) {
        return { url: resolved, shortCircuit: true };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith(srcRootUrl)
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const resolved = resolveTsCandidate(path.resolve(parentDir, specifier));
      if (resolved) {
        return { url: resolved, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },
});

if (!process.env.DATABASE_POOL_MAX?.trim()) {
  process.env.DATABASE_POOL_MAX = "3";
}

const dbMod = await import(
  pathToFileURL(path.join(srcRoot, "lib", "db", "index.ts")).href
);
const workerMod = await import(
  pathToFileURL(path.join(srcRoot, "lib", "jobs", "worker.ts")).href
);
const envCheckMod = await import(
  pathToFileURL(path.join(srcRoot, "lib", "config", "env-check.ts")).href
);

const { closePool } = dbMod;
const { enqueuePeriodicJobIfAbsent, generateWorkerId, processJobBatch } = workerMod;
const { assertProductionEnv, shouldEnforceProductionBootCheck } = envCheckMod;

if (shouldEnforceProductionBootCheck(process.env)) {
  assertProductionEnv(process.env);
}

function parseBoundedInt(raw, fallback, min, max) {
  if (!raw) return fallback;
  const parsed = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

const POLL_INTERVAL_MS = parseBoundedInt(
  process.env.WORKER_POLL_INTERVAL_MS,
  2000,
  250,
  60_000,
);
const REAPER_INTERVAL_MS = parseBoundedInt(
  process.env.WORKER_REAPER_INTERVAL_MS,
  60_000,
  5000,
  3_600_000,
);
const WEBHOOKS_INTERVAL_MS = parseBoundedInt(
  process.env.WORKER_WEBHOOKS_INTERVAL_MS,
  15_000,
  2000,
  3_600_000,
);
const SENTINEL_INTERVAL_MS = parseBoundedInt(
  process.env.WORKER_SENTINEL_INTERVAL_MS,
  300_000,
  30_000,
  3_600_000,
);
const BATCH_LIMIT = parseBoundedInt(process.env.WORKER_BATCH_LIMIT, 20, 1, 100);

async function runSingleTick(state) {
  const nowMs = Date.now();
  if (nowMs - state.lastReaperEnqueueMs >= REAPER_INTERVAL_MS) {
    await enqueuePeriodicJobIfAbsent("reaper.sweep");
    state.lastReaperEnqueueMs = nowMs;
  }
  if (nowMs - state.lastWebhooksEnqueueMs >= WEBHOOKS_INTERVAL_MS) {
    await enqueuePeriodicJobIfAbsent("webhooks.dispatch");
    state.lastWebhooksEnqueueMs = nowMs;
  }
  if (nowMs - state.lastSentinelEnqueueMs >= SENTINEL_INTERVAL_MS) {
    await enqueuePeriodicJobIfAbsent("sentinel.sweep");
    state.lastSentinelEnqueueMs = nowMs;
  }
  return await processJobBatch({
    limit: BATCH_LIMIT,
    workerId: state.workerId,
    shouldStop: state.shouldStop,
  });
}

async function main() {
  const onceMode = process.argv.includes("--once");
  const workerId = generateWorkerId("daemon");
  let shuttingDown = false;
  const state = {
    workerId,
    lastReaperEnqueueMs: 0,
    lastWebhooksEnqueueMs: 0,
    lastSentinelEnqueueMs: 0,
    shouldStop: () => shuttingDown,
  };

  if (onceMode) {
    let totalCompleted = 0;
    let totalFailed = 0;
    let totalDeadLetter = 0;
    for (let i = 0; i < 5; i++) {
      const batch = await runSingleTick(state);
      totalCompleted += batch.completed;
      totalFailed += batch.failed;
      totalDeadLetter += batch.dead_letter;
      if (batch.claimed < BATCH_LIMIT) {
        break;
      }
    }
    process.stdout.write(
      `[gateward-worker] once complete completed=${totalCompleted} failed=${totalFailed} dead_letter=${totalDeadLetter}\n`,
    );
    await closePool();
    return;
  }

  let sleepTimer = null;
  let wakeSleep = null;

  function requestShutdown(signal) {
    if (shuttingDown) {
      process.stderr.write(`[gateward-worker] received second ${signal}, exiting immediately.\n`);
      process.exit(1);
    }
    shuttingDown = true;
    process.stdout.write(`[gateward-worker] received ${signal}, draining...\n`);
    if (sleepTimer) {
      clearTimeout(sleepTimer);
      sleepTimer = null;
    }
    if (wakeSleep) {
      wakeSleep();
      wakeSleep = null;
    }
  }

  process.on("SIGTERM", () => requestShutdown("SIGTERM"));
  process.on("SIGINT", () => requestShutdown("SIGINT"));

  process.stdout.write(
    `[gateward-worker] started id=${workerId} poll=${POLL_INTERVAL_MS}ms reaper=${REAPER_INTERVAL_MS}ms webhooks=${WEBHOOKS_INTERVAL_MS}ms sentinel=${SENTINEL_INTERVAL_MS}ms\n`,
  );

  while (!shuttingDown) {
    try {
      const batch = await runSingleTick(state);
      if (batch.claimed > 0) {
        process.stdout.write(
          `[gateward-worker] batch claimed=${batch.claimed} completed=${batch.completed} failed=${batch.failed} dead_letter=${batch.dead_letter}\n`,
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Worker tick failed cleanly.";
      process.stderr.write(`[gateward-worker] error: ${msg}\n`);
    }

    if (shuttingDown) break;

    await new Promise((resolve) => {
      wakeSleep = resolve;
      sleepTimer = setTimeout(() => {
        sleepTimer = null;
        wakeSleep = null;
        resolve();
      }, POLL_INTERVAL_MS);
    });
  }

  await closePool();
  process.stdout.write("[gateward-worker] drained and stopped.\n");
}

await main().catch(async (err) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`[gateward-worker] fatal: ${msg}\n`);
  await closePool().catch(() => undefined);
  process.exit(1);
});
