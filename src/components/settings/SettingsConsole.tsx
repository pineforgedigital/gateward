"use client";

import { AccountSecurityPanel } from "@/components/settings/AccountSecurityPanel";
import { BrandingEditor } from "@/components/settings/BrandingEditor";
import {
  PasskeyManager,
  type PasskeySummary,
} from "@/components/settings/PasskeyManager";
import { Badge, Tabs, type TabItem } from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { BrandingConfig } from "@/lib/settings/branding";

interface SettingsConsoleProps {
  initialPasskeys: PasskeySummary[];
  initialBranding: BrandingConfig;
  canChangePassword: boolean;
  planTier: PlanTier;
}

export function SettingsConsole({
  initialPasskeys,
  initialBranding,
  canChangePassword,
  planTier,
}: SettingsConsoleProps) {
  const tabItems: TabItem[] = [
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
      id: "rotation",
      label: "Password & Key Rotation",
      content: (
        <AccountSecurityPanel
          section="rotation"
          canChangePassword={canChangePassword}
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
      defaultValue="passkeys"
      ariaLabel="Account Settings Sections"
    />
  );
}
