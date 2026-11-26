"use client";

import {
  AccountPreferencesPanel,
  type AccountPreferencesState,
  type SoleOwnedOrgSummary,
} from "@/components/settings/AccountPreferencesPanel";
import { AccountSecurityPanel } from "@/components/settings/AccountSecurityPanel";
import { BrandingEditor } from "@/components/settings/BrandingEditor";
import {
  PasskeyManager,
  type PasskeySummary,
} from "@/components/settings/PasskeyManager";
import { Badge, Tabs, type TabItem } from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { BrandingConfig } from "@/lib/settings/branding";

export type SettingsTabId =
  | "preferences"
  | "passkeys"
  | "security"
  | "sessions"
  | "branding";

interface SettingsConsoleProps {
  userEmail: string;
  keyFingerprint: string;
  initialPasskeys: PasskeySummary[];
  initialBranding: BrandingConfig;
  initialPreferences: AccountPreferencesState;
  soleOwnedOrgs: readonly SoleOwnedOrgSummary[];
  canChangePassword: boolean;
  planTier: PlanTier;
  initialTab?: SettingsTabId;
  initialAction?: string | null;
}

export function SettingsConsole({
  userEmail,
  keyFingerprint,
  initialPasskeys,
  initialBranding,
  initialPreferences,
  soleOwnedOrgs,
  canChangePassword,
  planTier,
  initialTab = "preferences",
  initialAction = null,
}: SettingsConsoleProps) {
  const hasPrfPasskeys = initialPasskeys.some((p) => p.prfEnrolled);

  const tabItems: TabItem[] = [
    {
      id: "preferences",
      label: "Account & Preferences",
      content: (
        <AccountPreferencesPanel
          currentEmail={userEmail}
          initialPreferences={initialPreferences}
          soleOwnedOrgs={soleOwnedOrgs}
        />
      ),
    },
    {
      id: "passkeys",
      label: "Passkeys & PRF",
      badge: (
        <Badge variant="neutral" size="sm">
          {initialPasskeys.length}
        </Badge>
      ),
      content: <PasskeyManager initialPasskeys={initialPasskeys} />,
    },
    {
      id: "security",
      label: "Security & Recovery",
      content: (
        <AccountSecurityPanel
          section="rotation"
          canChangePassword={canChangePassword}
          hasPrfPasskeys={hasPrfPasskeys}
          userEmail={userEmail}
          keyFingerprint={keyFingerprint}
          recoveryKeyRotatedAt={initialPreferences.recoveryKeyRotatedAt}
          highlightPasskeyReset={initialAction === "passkey-reset"}
        />
      ),
    },
    {
      id: "sessions",
      label: "Active Sessions",
      content: (
        <AccountSecurityPanel
          section="sessions"
          canChangePassword={canChangePassword}
          hasPrfPasskeys={hasPrfPasskeys}
          userEmail={userEmail}
          keyFingerprint={keyFingerprint}
          recoveryKeyRotatedAt={initialPreferences.recoveryKeyRotatedAt}
        />
      ),
    },
    {
      id: "branding",
      label: "Branding",
      content: (
        <BrandingEditor initialBranding={initialBranding} planTier={planTier} />
      ),
    },
  ];

  return (
    <Tabs
      items={tabItems}
      defaultValue={initialTab}
      ariaLabel="Account Settings Sections"
    />
  );
}
