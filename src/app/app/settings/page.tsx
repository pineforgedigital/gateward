import {
  PasskeyManager,
  type PasskeySummary,
} from "@/components/settings/PasskeyManager";
import { getCurrentSession } from "@/lib/auth/session";
import { computePublicKeyFingerprint, decodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface PasskeyRow {
  id: string;
  label: string | null;
  prf_supported: boolean;
  created_at: Date;
  last_used_at: Date | null;
}

export default async function SettingsPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const fingerprint = await computePublicKeyFingerprint(
    decodeBase64Url(session.user.publicKeyBase64Url),
  );

  const passkeysResult = await query<PasskeyRow>(
    `SELECT id, label, prf_supported, created_at, last_used_at
     FROM passkeys
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [session.user.id],
  );

  const initialPasskeys: PasskeySummary[] = passkeysResult.rows.map((row) => ({
    id: row.id,
    label: row.label,
    prfSupported: row.prf_supported,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
  }));

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Account &amp; Identity Keys
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Zero-Knowledge Account Settings
        </h1>

        <dl className="mt-6 grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
          <div>
            <dt className="font-mono text-xs text-muted uppercase">Email</dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              {session.user.email}
            </dd>
          </div>
          <div>
            <dt className="font-mono text-xs text-muted uppercase">
              Account Created
            </dt>
            <dd className="mt-1 font-mono text-sm text-zinc-100">
              {new Date(session.user.createdAt).toLocaleDateString()}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="font-mono text-xs text-muted uppercase">
              X25519 Public Key Fingerprint (SHA-256)
            </dt>
            <dd className="mt-1 rounded border border-border bg-canvas px-3 py-2 font-mono text-xs break-all text-accent">
              {fingerprint}
            </dd>
          </div>
        </dl>
      </section>

      <PasskeyManager initialPasskeys={initialPasskeys} />
    </div>
  );
}
