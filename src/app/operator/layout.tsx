import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { OperatorShell } from "@/components/operator/OperatorShell";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import {
  isOperatorConsoleUnlocked,
  isVerifiedOperatorSession,
  sanitizeOperatorNextPath,
} from "@/lib/operator/auth";
import { getActiveOperatorSandbox } from "@/lib/operator/sandbox";
import { getMaintenanceState, getSystemSettings } from "@/lib/operator/settings";
import { GATEWARD_PATHNAME_HEADER } from "@/proxy";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "Gateward Sentinel",
    template: "%s — Gateward Sentinel",
  },
  description: "Metadata-only platform security, health, and site controls.",
  robots: { index: false, follow: false },
};

export default async function OperatorLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const session = await getCurrentSession();
  if (!isVerifiedOperatorSession(session)) {
    notFound();
  }

  const hdrs = await headers();
  const pathname = hdrs.get(GATEWARD_PATHNAME_HEADER) ?? "/operator";
  if (
    pathname === "/operator/unlock" ||
    pathname.startsWith("/operator/unlock/")
  ) {
    return <>{children}</>;
  }

  if (!isOperatorConsoleUnlocked(session)) {
    const safeNext = sanitizeOperatorNextPath(pathname);
    const suffix =
      safeNext === "/operator" ? "" : `?next=${encodeURIComponent(safeNext)}`;
    redirect(`/operator/unlock${suffix}`);
  }

  const [sandbox, passkeyRes, liveSettings] = await Promise.all([
    getActiveOperatorSandbox(session),
    query<{ exists: number }>(
      `SELECT 1 AS exists FROM passkeys WHERE user_id = $1 LIMIT 1`,
      [session.user.id],
    ),
    getSystemSettings(),
  ]);
  const hasPasskeys = passkeyRes.rows.length > 0;
  const maintenanceState = getMaintenanceState(liveSettings);
  const activeSiteControlsCount = [
    liveSettings.signupsPaused,
    liveSettings.guestUploadsPaused,
    liveSettings.workspaceWritesPaused,
    liveSettings.apiKeysPaused,
    liveSettings.nonCriticalEmailsPaused,
    liveSettings.powStrictMode,
  ].filter(Boolean).length;

  return (
    <OperatorShell
      userEmail={session.user.email}
      initialUnlockedUntil={session.operatorUnlockedUntil ?? null}
      initialStepUpUntil={session.operatorStepUpUntil ?? null}
      hasActiveSandbox={Boolean(sandbox)}
      hasPasskeys={hasPasskeys}
      maintenanceState={maintenanceState}
      activeSiteControlsCount={activeSiteControlsCount}
      serverTime={new Date().toISOString()}
    >
      {children}
    </OperatorShell>
  );
}
