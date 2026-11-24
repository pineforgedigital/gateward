import Link from "next/link";
import { redirect } from "next/navigation";
import { AppNav, VaultStatusPill } from "@/components/app/AppNav";
import {
  type UserVaultKeyVersion,
  VaultKeyProvider,
  type VaultPrfPasskey,
} from "@/components/app/VaultKeyProvider";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface UserVaultKeyRow {
  kdf_salt: Buffer | null;
  encrypted_private_key: Buffer;
}

interface PrfPasskeyRow {
  id: string;
  label: string | null;
  transports: string[] | null;
  prf_salt: Buffer;
  prf_wrapped_vault_key: Buffer;
}

interface UserKeyVersionRow {
  version: number;
  status: string;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  created_at: Date;
  rotated_at: Date | null;
}

export default async function AuthenticatedAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }

  const [keyRes, prfRes, keyVersionsRes] = await Promise.all([
    query<UserVaultKeyRow>(
      `SELECT kdf_salt, encrypted_private_key
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<PrfPasskeyRow>(
      `SELECT id, label, transports, prf_salt, prf_wrapped_vault_key
       FROM passkeys
       WHERE user_id = $1
         AND prf_salt IS NOT NULL
         AND prf_wrapped_vault_key IS NOT NULL
       ORDER BY prf_enrolled_at DESC NULLS LAST, created_at DESC`,
      [session.user.id],
    ),
    query<UserKeyVersionRow>(
      `SELECT version, status, public_key, encrypted_private_key, created_at, rotated_at
       FROM user_keys
       WHERE user_id = $1
         AND status IN ('active', 'decrypt_only')
       ORDER BY version DESC`,
      [session.user.id],
    ),
  ]);

  const keyRow = keyRes.rows[0];
  const accountKeys = keyRow
    ? {
        kdfSalt: keyRow.kdf_salt
          ? encodeBase64Url(new Uint8Array(keyRow.kdf_salt))
          : null,
        encryptedPrivateKey: encodeBase64Url(
          new Uint8Array(keyRow.encrypted_private_key),
        ),
      }
    : null;

  const prfPasskeys: VaultPrfPasskey[] = prfRes.rows.map((row) => ({
    id: row.id,
    label: row.label,
    transports: row.transports,
    prfSalt: encodeBase64Url(new Uint8Array(row.prf_salt)),
    prfWrappedVaultKey: encodeBase64Url(
      new Uint8Array(row.prf_wrapped_vault_key),
    ),
  }));

  const initialKeyVersions: UserVaultKeyVersion[] = keyVersionsRes.rows.map(
    (row) => ({
      version: row.version,
      status: row.status === "active" ? "active" : "decrypt_only",
      publicKey: encodeBase64Url(new Uint8Array(row.public_key)),
      encryptedPrivateKey: encodeBase64Url(
        new Uint8Array(row.encrypted_private_key),
      ),
      createdAt: row.created_at.toISOString(),
      rotatedAt: row.rotated_at ? row.rotated_at.toISOString() : null,
    }),
  );

  return (
    <VaultKeyProvider
      userId={session.user.id}
      accountKeys={accountKeys}
      initialPrfPasskeys={prfPasskeys}
      initialKeyVersions={initialKeyVersions}
    >
      <div className="flex min-h-screen flex-col bg-canvas md:flex-row">
        <AppNav userEmail={session.user.email} planTier={session.user.planTier} />

        <div className="flex min-w-0 flex-1 flex-col justify-between">
          <div>
            <header className="hidden border-b border-border bg-surface/60 px-8 py-3 md:flex md:items-center md:justify-between">
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-muted uppercase">
                  Zero-Knowledge Workspace
                </span>
                <Link
                  href="/app/billing"
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase transition-colors ${
                    session.user.planTier === "free"
                      ? "border-border bg-elevated text-zinc-300 hover:border-accent/60 hover:text-accent"
                      : "border-accent/40 bg-accent/10 text-accent"
                  }`}
                >
                  {session.user.planTier} Plan
                </Link>
              </div>

              <div className="flex items-center gap-3">
                <VaultStatusPill />
                <Link
                  href="/app/send"
                  className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400"
                >
                  + New Transfer
                </Link>
              </div>
            </header>

            <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
              {children}
            </main>
          </div>

          <footer className="border-t border-border px-4 py-5 text-xs text-muted sm:px-8">
            <div className="mx-auto flex w-full max-w-6xl items-center justify-between">
              <span>Gateward — A Pineforge Digital product</span>
              <span className="hidden font-mono text-[11px] sm:inline">
                Native Web Crypto · Zero-Knowledge Boundary
              </span>
            </div>
          </footer>
        </div>
      </div>
    </VaultKeyProvider>
  );
}
