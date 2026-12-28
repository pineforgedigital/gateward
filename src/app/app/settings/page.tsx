import { headers } from "next/headers";
import { type VaultAutoLockMinutes } from "@/components/app/VaultKeyProvider";
import {
  type AccountPreferencesState,
  type SoleOwnedOrgSummary,
} from "@/components/settings/AccountPreferencesPanel";
import { type PasskeySummary } from "@/components/settings/PasskeyManager";
import {
  SettingsConsole,
  type SettingsTabId,
} from "@/components/settings/SettingsConsole";
import { type TotpMfaInitialState } from "@/components/settings/TotpMfaCard";
import {
  Card,
  CardContent,
  CopyButton,
  HelpTip,
  PageGuide,
  SectionHeader,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";
import { computePublicKeyFingerprint, decodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { isOperatorEmail } from "@/lib/operator/allowlist";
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

interface AccountSettingsRow {
  org_name: string | null;
  brand_logo_url: string | null;
  brand_accent_hex: string | null;
  has_password_slot: boolean;
  vault_auto_lock_minutes: number | null;
  notify_on_transfer_viewed: boolean;
  notify_on_transfer_burned: boolean;
  notify_on_dropbox_submission: boolean;
  notify_on_attestation_completed: boolean;
  notify_on_room_item: boolean;
  notify_on_expiry_summary: boolean;
  emergency_kit_saved_at: Date | null;
  recovery_key_rotated_at: Date | null;
}

interface SoleOwnedOrgRow {
  id: string;
  name: string;
}

const VALID_TABS = new Set<SettingsTabId>([
  "preferences",
  "passkeys",
  "security",
  "sessions",
  "branding",
]);

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; action?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const [resolvedSearchParams, nonce] = await Promise.all([
    searchParams,
    headers().then((h) => h.get("x-nonce") ?? undefined),
  ]);

  const rawTab = resolvedSearchParams.tab ?? "";
  const initialTab: SettingsTabId = VALID_TABS.has(rawTab as SettingsTabId)
    ? (rawTab as SettingsTabId)
    : "preferences";

  const fingerprint = await computePublicKeyFingerprint(
    decodeBase64Url(session.user.publicKeyBase64Url),
  );

  const [
    passkeysResult,
    accountResult,
    soleOwnerResult,
    totpResult,
    backupCountResult,
  ] = await Promise.all([
    query<PasskeyRow>(
      `SELECT id, label, prf_supported, prf_enrolled_at, created_at, last_used_at
       FROM passkeys
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [session.user.id],
    ),
    query<AccountSettingsRow>(
      `SELECT
         org_name,
         brand_logo_url,
         brand_accent_hex,
         (password_verifier_hash IS NOT NULL AND kdf_salt IS NOT NULL) AS has_password_slot,
         vault_auto_lock_minutes,
         notify_on_transfer_viewed,
         notify_on_transfer_burned,
         notify_on_dropbox_submission,
         notify_on_attestation_completed,
         notify_on_room_item,
         notify_on_expiry_summary,
         emergency_kit_saved_at,
         recovery_key_rotated_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<SoleOwnedOrgRow>(
      `SELECT o.id, o.name
       FROM organizations o
       JOIN organization_members om ON om.organization_id = o.id
       WHERE om.user_id = $1
         AND om.role = 'owner'
         AND om.status = 'active'
         AND (
           SELECT COUNT(*)::int
           FROM organization_members om2
           WHERE om2.organization_id = o.id
             AND om2.role = 'owner'
             AND om2.status = 'active'
         ) <= 1
       ORDER BY o.name ASC`,
      [session.user.id],
    ),
    query<{ enabled_at: Date | null }>(
      `SELECT enabled_at
       FROM user_totp_mfa
       WHERE user_id = $1
       LIMIT 1`,
      [session.user.id],
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM user_totp_backup_codes
       WHERE user_id = $1 AND used_at IS NULL`,
      [session.user.id],
    ),
  ]);

  const totpEnabledAt = totpResult.rows[0]?.enabled_at ?? null;
  const initialTotpMfa: TotpMfaInitialState = {
    enabled: Boolean(totpEnabledAt),
    enabledAt: totpEnabledAt ? totpEnabledAt.toISOString() : null,
    remainingBackupCodes: totpEnabledAt
      ? Number(backupCountResult.rows[0]?.count ?? 0)
      : 0,
  };

  const initialPasskeys: PasskeySummary[] = passkeysResult.rows.map((row) => ({
    id: row.id,
    label: row.label,
    prfSupported: row.prf_supported,
    prfEnrolled: row.prf_enrolled_at !== null,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at ? row.last_used_at.toISOString() : null,
  }));

  const accountRow = accountResult.rows[0];
  const initialBranding = accountRow
    ? sanitizeStoredBranding(accountRow)
    : { orgName: null, brandLogoUrl: null, brandAccentHex: null };
  const canChangePassword = accountRow?.has_password_slot ?? false;

  const autoLockRaw = accountRow?.vault_auto_lock_minutes;
  const vaultAutoLockMinutes: VaultAutoLockMinutes =
    autoLockRaw === 0 || autoLockRaw === 15 || autoLockRaw === 60
      ? autoLockRaw
      : 60;

  const initialPreferences: AccountPreferencesState = {
    vaultAutoLockMinutes,
    notifyOnTransferViewed: accountRow?.notify_on_transfer_viewed ?? true,
    notifyOnTransferBurned: accountRow?.notify_on_transfer_burned ?? true,
    notifyOnDropboxSubmission: accountRow?.notify_on_dropbox_submission ?? true,
    notifyOnAttestationCompleted:
      accountRow?.notify_on_attestation_completed ?? true,
    notifyOnRoomItem: accountRow?.notify_on_room_item ?? true,
    notifyOnExpirySummary: accountRow?.notify_on_expiry_summary ?? true,
    emergencyKitSavedAt: accountRow?.emergency_kit_saved_at
      ? accountRow.emergency_kit_saved_at.toISOString()
      : null,
    recoveryKeyRotatedAt: accountRow?.recovery_key_rotated_at
      ? accountRow.recovery_key_rotated_at.toISOString()
      : null,
  };

  const soleOwnedOrgs: SoleOwnedOrgSummary[] = soleOwnerResult.rows.map((r) => ({
    id: r.id,
    name: r.name,
  }));

  const previewAccentCss = buildBrandAccentCss(
    initialBranding.brandAccentHex,
    ".brand-preview-scope",
  );

  const displayName = [session.user.firstName, session.user.lastName]
    .filter(Boolean)
    .join(" ")
    .trim();

  return (
    <div className="max-w-5xl space-y-8">
      {previewAccentCss && <style nonce={nonce}>{previewAccentCss}</style>}

      <SectionHeader
        as="h1"
        eyebrow="Account & Security"
        title="Account Settings"
        description="Manage your email address, vault auto-lock preferences, passkeys, Emergency Kit recovery keys, active sessions, and custom client portal branding."
      />

      <PageGuide
        storageKey="settings"
        defaultOpen={false}
        summary="Gateward keeps your login session separate from your encryption vault so nobody — including Gateward — can read your private labels or received files while your vault is locked."
        steps={[
          {
            title: "Save your Emergency Kit",
            detail: "Download your recovery key so you can always regain access if you forget your password.",
          },
          {
            title: "Add a Passkey or MFA",
            detail: "Protect your account and unlock your vault faster with Touch ID, Face ID, or a security key.",
          },
          {
            title: "Customize Branding",
            detail: "Add your firm logo and accent color to client upload and download pages.",
          },
        ]}
        compareNote="Looking for team-wide rules, custom domains, or custom S3/R2 storage?"
        compareLinks={[{ label: "Open Team settings", href: "/app/team" }]}
      />

      <Card padding="sm" className="border-border">
        <CardContent className="space-y-4">
          <dl className="grid gap-4 sm:grid-cols-3">
            {displayName && (
              <div>
                <dt className="text-xs font-medium text-muted">Name</dt>
                <dd className="mt-1 text-sm font-medium text-fg">
                  {displayName}
                </dd>
              </div>
            )}
            <div className="min-w-0">
              <dt className="text-xs font-medium text-muted">Email</dt>
              <dd className="mt-1 truncate text-sm font-medium text-fg">
                {session.user.email}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-muted">Account created</dt>
              <dd className="mt-1 text-sm font-medium text-fg">
                {new Date(session.user.createdAt).toLocaleDateString()}
              </dd>
            </div>
          </dl>

          <details className="rounded-lg border border-border bg-canvas px-4 py-2.5">
            <summary className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-fg-secondary hover:text-fg">
              <span className="inline-flex items-center gap-1.5">
                <span>Public Key Fingerprint</span>
                <HelpTip
                  title="Public Key Fingerprint"
                  label="About your public key fingerprint"
                  text="A unique verification code for your account's encryption key. Share it by phone or in person so other Gateward contacts can confirm they are sending to the real you."
                />
              </span>
              <span className="font-mono text-[11px] text-muted">
                {fingerprint.slice(0, 16)}…
              </span>
            </summary>
            <div className="mt-3 space-y-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted">
                  Share this fingerprint so contacts can verify your encryption key out-of-band.
                </span>
                <CopyButton
                  value={fingerprint}
                  label="Copy fingerprint"
                  copiedLabel="Copied"
                  size="sm"
                />
              </div>
              <p className="rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs break-all text-accent">
                {fingerprint}
              </p>
            </div>
          </details>
        </CardContent>
      </Card>

      <SettingsConsole
        userEmail={session.user.email}
        initialProfile={{
          firstName: session.user.firstName ?? "",
          lastName: session.user.lastName ?? "",
        }}
        keyFingerprint={fingerprint}
        initialPasskeys={initialPasskeys}
        initialTotpMfa={initialTotpMfa}
        initialBranding={initialBranding}
        initialPreferences={initialPreferences}
        soleOwnedOrgs={soleOwnedOrgs}
        canChangePassword={canChangePassword}
        canDeleteAccount={!isOperatorEmail(session.user.email)}
        planTier={session.user.planTier}
        initialTab={initialTab}
        initialAction={resolvedSearchParams.action ?? null}
        cspNonce={nonce}
      />
    </div>
  );
}
