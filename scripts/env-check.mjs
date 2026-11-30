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

const envCheckMod = await import(
  pathToFileURL(path.join(srcRoot, "lib", "config", "env-check.ts")).href
);
const { validateProductionEnv } = envCheckMod;

const strictMode =
  process.argv.includes("--strict") ||
  process.argv.includes("--production") ||
  process.env.NODE_ENV === "production";

const result = validateProductionEnv(process.env);

if (strictMode) {
  for (const warning of result.warnings) {
    process.stdout.write(`[env:check] WARN [${warning.code}] ${warning.field}: ${warning.message}\n`);
  }
  for (const error of result.errors) {
    process.stderr.write(`[env:check] ERROR [${error.code}] ${error.field}: ${error.message}\n`);
  }
  if (!result.ok) {
    process.stderr.write(
      `[env:check] Production validation FAILED (${result.errors.length} error(s), ${result.warnings.length} warning(s)).\n`,
    );
    process.exit(1);
  }
  process.stdout.write(
    `[env:check] Production validation PASSED (${result.warnings.length} warning(s)).\n`,
  );
  process.exit(0);
}

process.stdout.write(
  `[env:check] Non-production mode (NODE_ENV=${process.env.NODE_ENV ?? "unset"}). Advisory production readiness: ${result.errors.length} error(s), ${result.warnings.length} warning(s). Pass --strict or NODE_ENV=production to enforce.\n`,
);
process.exit(0);
