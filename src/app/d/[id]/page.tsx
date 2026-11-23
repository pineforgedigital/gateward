import Link from "next/link";
import { RevealTransferClient } from "@/components/reveal/RevealTransferClient";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { transferIdSchema } from "@/lib/transfers/validation";

export const dynamic = "force-dynamic";

interface AvailabilityRow {
  burn_after_view: boolean;
  pin_salt: Buffer | null;
  pin_required: boolean;
}

export default async function RevealPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  let initialAvailable = false;
  let initialBurnAfterView = false;
  let initialPinRequired = false;
  let initialPinSalt: string | null = null;

  if (transferIdSchema.safeParse(id).success) {
    // Bot-proof read-only availability check: never fetches ciphertext or alters counters.
    const result = await query<AvailabilityRow>(
      `SELECT
         burn_after_view,
         pin_salt,
         (pin_verifier_hash IS NOT NULL AND pin_salt IS NOT NULL) AS pin_required
       FROM transfers
       WHERE id = $1
         AND status = 'active'
         AND expires_at > NOW()
       LIMIT 1`,
      [id],
    );
    const row = result.rows[0];
    if (row) {
      initialAvailable = true;
      initialBurnAfterView = row.burn_after_view;
      initialPinRequired = row.pin_required;
      initialPinSalt = row.pin_salt
        ? encodeBase64Url(new Uint8Array(row.pin_salt))
        : null;
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-between bg-canvas px-6 py-10">
      <header className="mx-auto flex w-full max-w-3xl items-center justify-between border-b border-border pb-6">
        <Link href="/" className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="inline-block h-2.5 w-2.5 rounded-full bg-accent"
          />
          <span className="font-mono text-sm font-semibold tracking-wider text-zinc-100 uppercase">
            Gateward
          </span>
        </Link>
        <span className="font-mono text-xs text-muted">
          ACCOUNTLESS REVEAL
        </span>
      </header>

      <main className="mx-auto my-12 w-full max-w-3xl">
        <RevealTransferClient
          transferId={id}
          initialAvailable={initialAvailable}
          initialBurnAfterView={initialBurnAfterView}
          initialPinRequired={initialPinRequired}
          initialPinSalt={initialPinSalt}
        />
      </main>

      <footer className="mx-auto w-full max-w-3xl border-t border-border pt-6 text-xs text-muted">
        Gateward — A Pineforge Digital product
      </footer>
    </div>
  );
}
