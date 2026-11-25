import {
  countLeadingZeroBits,
  solvePowChallenge,
} from "@/lib/security/pow-shared";

interface PowWorkerInput {
  readonly challenge: string;
  readonly difficultyBits: number;
}

export type PowWorkerOutput =
  | { readonly ok: true; readonly nonce: string }
  | { readonly ok: false; readonly error: string };

const workerScope = globalThis as unknown as {
  addEventListener: (
    type: "message",
    listener: (event: MessageEvent<PowWorkerInput>) => void,
  ) => void;
  postMessage: (message: PowWorkerOutput) => void;
};

void countLeadingZeroBits;

workerScope.addEventListener("message", (event: MessageEvent<PowWorkerInput>) => {
  const { challenge, difficultyBits } = event.data;
  void solvePowChallenge(challenge, difficultyBits)
    .then((nonce) => {
      workerScope.postMessage({ ok: true, nonce });
    })
    .catch((err) => {
      workerScope.postMessage({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : "Proof-of-Work computation failed.",
      });
    });
});
