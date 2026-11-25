import { headers } from "next/headers";
import { type PasskeySummary } from "@/components/settings/PasskeyManager";
import { SettingsConsole } from "@/components/settings/SettingsConsole";
import {
  Card,
  CardContent,
  CopyButton,
  SectionHeader,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { computePublicKeyFingerprint, decodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  buildBrandAccentCss,
  sanitizeStoredBranding,
} from "@/lib/settings/branding";

export const dynamic = "force-dynamic";

interface PasskeyRow {
  id: string;
  label: string | null;
  prf_supported: boolean;
  prf_enrolled_at: Date | null;
  created_at: Date;
  last_used_at: Date | null;
}

interface BrandingRow {
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
  has_password_slot: boolean;
}

export default async function SettingsPage() {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const nonce = (await headers()).get("x-nonce") ?? undefined;

  const fingerprint = await computePublicKeyFingerprint(
    decodeBase64Url(session.user.publicKeyBase64Url),
  );

  const [passkeysResult, brandingResult] = await Promise.all([
    query<PasskeyRow>(
      `SELECT id, label, prf_supported, prf_enrolled_at, created_at, last_used_at
       FROM passkeys
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [session.user.id],
    ),
    query<BrandingRow>(
      `SELECT
         org_name,
         brand_logo_url,
         brand_accent_hex,
         (password_verifier_hash IS NOT NULL AND kdf_salt IS NOT NULL) AS has_password_slot
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user.id],
    ),
  ]);

  const initialPasskeys: PasskeySummary[] = passkeysResult.rows.map((row) => ({
    id: row.id,
    label: row.label,
    prfSupported: row.prf_supported,
    prfEnrolled: row.prf_enrolled_at !== null,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
  }));

  const brandingRow = brandingResult.rows[0];
  const initialBranding = brandingRow
    ? sanitizeStoredBranding(brandingRow)
    : { orgName: null, brandLogoUrl: null, brandAccentHex: null };
  const canChangePassword = brandingRow?.has_password_slot ?? false;

  const previewAccentCss = buildBrandAccentCss(
    initialBranding.brandAccentHex,
    ".brand-preview-scope",
  );

  return (
    <div className="space-y-8">
      {previewAccentCss && <style nonce={nonce}>{previewAccentCss}</style>}

      <SectionHeader
        as="h1"
        eyebrow="Account & Identity Keys"
        title="Zero-Knowledge Account Settings"
        description="Manage hardware passkeys, WebAuthn PRF vault unlock, key rotation, active sessions, and custom client portal branding."
      />

      <Card>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2">
            <div>
              <dt className="font-mono text-xs text-muted uppercase">Email</dt>
              <dd className="mt-1 font-mono text-sm text-fg">
                {session.user.email}
              </dd>
            </div>
            <div>
              <dt className="font-mono text-xs text-muted uppercase">
                Account Created
              </dt>
              <dd className="mt-1 font-mono text-sm text-fg">
                {new Date(session.user.createdAt).toLocaleDateString()}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <dt className="font-mono text-xs text-muted uppercase">
                  X25519 Public Key Fingerprint (SHA-256)
                </dt>
                <CopyButton
                  value={fingerprint}
                  label="Copy Fingerprint"
                  copiedLabel="Copied"
                  size="sm"
                />
              </div>
              <dd className="mt-1.5 rounded-md border border-border bg-canvas px-3 py-2 font-mono text-xs break-all text-accent">
                {fingerprint}
              </dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <SettingsConsole
        initialPasskeys={initialPasskeys}
        initialBranding={initialBranding}
        canChangePassword={canChangePassword}
        planTier={session.user.planTier}
      />
    </div>
  );
}
