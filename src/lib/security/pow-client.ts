import {
  POW_CHALLENGE_HEADER,
  POW_NONCE_HEADER,
  type PowChallengeResponse,
  type PowPurpose,
  solvePowChallenge,
} from "@/lib/security/pow-shared";
import type { PowWorkerOutput } from "@/workers/pow-solver.worker";

function solveInDedicatedWorker(
  challenge: string,
  difficultyBits: number,
): Promise<string> {
  if (typeof Worker === "undefined") {
    return solvePowChallenge(challenge, difficultyBits);
  }

  return new Promise<string>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(
        new URL("../../workers/pow-solver.worker.ts", import.meta.url),
        { type: "module" },
      );
    } catch {
      void solvePowChallenge(challenge, difficultyBits).then(resolve, reject);
      return;
    }

    const cleanup = () => {
      worker.terminate();
    };

    worker.addEventListener("message", (event: MessageEvent<PowWorkerOutput>) => {
      cleanup();
      if (event.data.ok) {
        resolve(event.data.nonce);
      } else {
        reject(new Error(event.data.error));
      }
    });

    worker.addEventListener("error", () => {
      cleanup();
      reject(new Error("Browser Proof-of-Work worker failed."));
    });

    worker.postMessage({ challenge, difficultyBits });
  });
}

/**
 * Fetches a stateless PoW challenge for `purpose` and solves it off the main thread
 * in a Baseline Dedicated Web Worker (`pow-solver.worker.ts`) using native Web Crypto.
 */
export async function buildPowHeaders(
  purpose: PowPurpose,
): Promise<Record<string, string>> {
  const challengeRes = await fetch(
    `/api/security/pow-challenge?purpose=${encodeURIComponent(purpose)}`,
    {
      method: "GET",
      cache: "no-store",
    },
  );
  if (!challengeRes.ok) {
    const err = (await challengeRes.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      err?.error ?? "Unable to obtain security Proof-of-Work challenge.",
    );
  }

  const data = (await challengeRes.json()) as PowChallengeResponse;
  if (data.difficulty_bits <= 0) {
    return {};
  }

  const nonce = await solveInDedicatedWorker(
    data.challenge,
    data.difficulty_bits,
  );
  return {
    [POW_CHALLENGE_HEADER]: data.challenge,
    [POW_NONCE_HEADER]: nonce,
  };
}
