import {
  assertProductionEnv,
  shouldEnforceProductionBootCheck,
} from "@/lib/config/env-check";

/**
 * Enforces fail-fast production environment validation on Node.js server boot.
 */
export function runProductionBootEnvCheck(): void {
  if (!shouldEnforceProductionBootCheck(process.env)) {
    return;
  }
  try {
    assertProductionEnv(process.env);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[gateward] ${msg}\n`);
    process.exit(1);
  }
}
