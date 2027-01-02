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
import { countNewBetaFeedback } from "@/lib/operator/feedback";
import { getActiveOperatorSandbox } from "@/lib/operator/sandbox";
import { getMaintenanceState, getSystemSettings } from "@/lib/operator/settings";
import { GATEWARD_PATHNAME_HEADER } from "@/proxy";

export const dynamic = "force-dynamic";

export default async function OperatorConsoleLayout({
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

  if (!isOperatorConsoleUnlocked(session)) {
    const safeNext = sanitizeOperatorNextPath(pathname);
    const suffix =
      safeNext === "/operator" ? "" : `?next=${encodeURIComponent(safeNext)}`;
    redirect(`/operator/unlock${suffix}`);
  }

  const [sandbox, passkeyRes, liveSettings, newFeedbackCount] =
    await Promise.all([
      getActiveOperatorSandbox(session),
      query<{ exists: number }>(
        `SELECT 1 AS exists FROM passkeys WHERE user_id = $1 LIMIT 1`,
        [session.user.id],
      ),
      getSystemSettings(),
      countNewBetaFeedback(),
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
      newFeedbackCount={newFeedbackCount}
      serverTime={new Date().toISOString()}
    >
      {children}
    </OperatorShell>
  );
}
