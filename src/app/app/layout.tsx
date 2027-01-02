import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AppShell } from "@/components/app/AppNav";
import {
  type UserVaultKeyVersion,
  VaultKeyProvider,
  type VaultPrfPasskey,
} from "@/components/app/VaultKeyProvider";
import { OperatorSandboxBar } from "@/components/operator/OperatorSandboxBar";
import { MaintenanceWatcher } from "@/components/shared/MaintenanceWatcher";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import { listUnclaimedAssignedAccessCodesForUser } from "@/lib/operator/access-codes";
import { getEffectiveSystemSettingsForSession } from "@/lib/operator/sandbox";
import { isAnnouncementActive } from "@/lib/operator/settings";
import { listUserMfaNonCompliantOrgs } from "@/lib/orgs/mfa-enforcement";
import { parseSidebarPreference, SIDEBAR_COOKIE_NAME } from "@/lib/ui/theme";
import { GATEWARD_PATHNAME_HEADER } from "@/proxy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Workspace | Gateward",
  robots: { index: false, follow: false },
};

interface UserVaultKeyRow {
  kdf_salt: Buffer | null;
  encrypted_private_key: Buffer;
  vault_auto_lock_minutes: number | null;
  tour_completed_at: Date | null;
  plan_override_tier: string | null;
  plan_override_expires_at: Date | null;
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
  const [session, hdrs] = await Promise.all([getCurrentSession(), headers()]);
  const pathname = hdrs.get(GATEWARD_PATHNAME_HEADER) ?? "";
  if (pathname === "/app/operator" || pathname.startsWith("/app/operator/")) {
    if (!isVerifiedOperatorSession(session)) {
      notFound();
    }
    if (pathname === "/app/operator" || pathname === "/app/operator/") {
      redirect("/operator");
    }
    notFound();
  }
  if (!session) {
    redirect("/login");
  }

  const [
    cookieStore,
    keyRes,
    prfRes,
    keyVersionsRes,
    effectiveSettingsRes,
    mfaRequiredOrgs,
  ] = await Promise.all([
    cookies(),
    query<UserVaultKeyRow>(
      `SELECT kdf_salt, encrypted_private_key, vault_auto_lock_minutes, tour_completed_at, plan_override_tier, plan_override_expires_at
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
    getEffectiveSystemSettingsForSession(session),
    listUserMfaNonCompliantOrgs(session.user.id),
  ]);

  const { settings: systemSettings, sandbox } = effectiveSettingsRes;
  const unclaimedTrialCodes = systemSettings.accessCodesEnabled
    ? await listUnclaimedAssignedAccessCodesForUser(session.user.id).catch(
        () => [],
      )
    : [];
  const serverTime = new Date().toISOString();

  const initialSidebar = parseSidebarPreference(
    cookieStore.get(SIDEBAR_COOKIE_NAME)?.value,
  );

  const keyRow = keyRes.rows[0];
  const planOverrideExpiresAt =
    session.user.planTier !== "free" &&
    keyRow?.plan_override_tier &&
    keyRow?.plan_override_expires_at &&
    keyRow.plan_override_expires_at.getTime() > Date.parse(serverTime)
      ? keyRow.plan_override_expires_at.toISOString()
      : null;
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

  const initialAutoLockMinutes =
    keyRow?.vault_auto_lock_minutes === 0 ||
    keyRow?.vault_auto_lock_minutes === 15 ||
    keyRow?.vault_auto_lock_minutes === 60
      ? keyRow.vault_auto_lock_minutes
      : 60;

  return (
    <VaultKeyProvider
      userId={session.user.id}
      accountKeys={accountKeys}
      initialPrfPasskeys={prfPasskeys}
      initialKeyVersions={initialKeyVersions}
      initialAutoLockMinutes={initialAutoLockMinutes}
    >
      {sandbox && (
        <OperatorSandboxBar
          draftSettings={sandbox.draft_settings}
          previewPlanTier={sandbox.preview_plan_tier}
          expiresAt={sandbox.expires_at}
          serverTime={serverTime}
        />
      )}
      <MaintenanceWatcher />
      <AppShell
        userEmail={session.user.email}
        userDisplayName={
          [session.user.firstName, session.user.lastName]
            .filter(Boolean)
            .join(" ")
            .trim() || null
        }
        planTier={session.user.planTier}
        planOverrideExpiresAt={planOverrideExpiresAt}
        serverTime={serverTime}
        isOperator={isVerifiedOperatorSession(session)}
        mfaRequiredOrgNames={mfaRequiredOrgs.map((o) => o.name)}
        initialSidebar={initialSidebar}
        initialTourCompleted={Boolean(keyRow?.tour_completed_at)}
        announcementBanner={
          isAnnouncementActive(systemSettings, "workspace")
            ? systemSettings.announcementBanner
            : null
        }
        announcementLevel={systemSettings.announcementLevel}
        announcementCtaLabel={systemSettings.announcementCtaLabel}
        announcementCtaHref={systemSettings.announcementCtaHref}
        betaFeedbackEnabled={systemSettings.betaFeedbackEnabled}
        unclaimedTrialCode={unclaimedTrialCodes[0] ?? null}
      >
        {children}
      </AppShell>
    </VaultKeyProvider>
  );
}
