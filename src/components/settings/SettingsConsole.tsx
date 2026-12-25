"use client";

import { useState } from "react";
import {
  AccountPreferencesPanel,
  type AccountPreferencesState,
  type AccountProfileState,
  type SoleOwnedOrgSummary,
} from "@/components/settings/AccountPreferencesPanel";
import { AccountSecurityPanel } from "@/components/settings/AccountSecurityPanel";
import { BrandingEditor } from "@/components/settings/BrandingEditor";
import {
  PasskeyManager,
  type PasskeySummary,
} from "@/components/settings/PasskeyManager";
import {
  TotpMfaCard,
  type TotpMfaInitialState,
} from "@/components/settings/TotpMfaCard";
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
  initialProfile: AccountProfileState;
  keyFingerprint: string;
  initialPasskeys: PasskeySummary[];
  initialTotpMfa: TotpMfaInitialState;
  initialBranding: BrandingConfig;
  initialPreferences: AccountPreferencesState;
  soleOwnedOrgs: readonly SoleOwnedOrgSummary[];
  canChangePassword: boolean;
  canDeleteAccount?: boolean;
  planTier: PlanTier;
  initialTab?: SettingsTabId;
  initialAction?: string | null;
  cspNonce?: string;
}

export function SettingsConsole({
  userEmail,
  initialProfile,
  keyFingerprint,
  initialPasskeys,
  initialTotpMfa,
  initialBranding,
  initialPreferences,
  soleOwnedOrgs,
  canChangePassword,
  canDeleteAccount = true,
  planTier,
  initialTab = "preferences",
  initialAction = null,
  cspNonce,
}: SettingsConsoleProps) {
  const [passkeysList, setPasskeysList] =
    useState<PasskeySummary[]>(initialPasskeys);
  const [totpEnabled, setTotpEnabled] = useState(initialTotpMfa.enabled);
  const hasPrfPasskeys = passkeysList.some((p) => p.prfEnrolled);

  const tabItems: TabItem[] = [
    {
      id: "preferences",
      label: "Account & Preferences",
      content: (
        <AccountPreferencesPanel
          currentEmail={userEmail}
          initialProfile={initialProfile}
          initialPreferences={initialPreferences}
          soleOwnedOrgs={soleOwnedOrgs}
          canDeleteAccount={canDeleteAccount}
        />
      ),
    },
    {
      id: "passkeys",
      label: "Passkeys & MFA",
      badge: (
        <Badge variant="neutral" size="sm">
          {passkeysList.length + (totpEnabled ? 1 : 0)}
        </Badge>
      ),
      content: (
        <div className="space-y-6">
          <PasskeyManager
            initialPasskeys={initialPasskeys}
            onPasskeysChanged={setPasskeysList}
          />
          <TotpMfaCard
            initialState={initialTotpMfa}
            onEnabledChange={setTotpEnabled}
          />
        </div>
      ),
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
        <BrandingEditor
          initialBranding={initialBranding}
          planTier={planTier}
          cspNonce={cspNonce}
        />
      ),
    },
  ];

  return (
    <div data-tour-target="page-settings" className="rounded-xl">
      <Tabs
        items={tabItems}
        defaultValue={initialTab}
        ariaLabel="Account Settings Sections"
        wrap
      />
    </div>
  );
}
