"use client";

import { useState } from "react";
import { BulkDispatchTab } from "@/components/send/bulk/BulkDispatchTab";
import {
  type AcceptedContactTarget,
  SendTransferForm,
} from "@/components/send/SendTransferForm";
import { Badge, Tabs } from "@/components/ui";
import type { DropboxSummaryItem } from "@/lib/dropboxes/validation";
import { getPlanLimits, type PlanTier } from "@/lib/entitlements/plans";
import type {
  MatterOrgOption,
  UserOrgPoliciesSummary,
} from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";

interface SendWorkspaceProps {
  acceptedContacts?: AcceptedContactTarget[];
  initialMatters?: readonly MatterListItem[];
  transferTemplates?: readonly RequestTemplateItem[];
  dropboxTemplates?: readonly RequestTemplateItem[];
  initialDropboxes?: readonly DropboxSummaryItem[];
  orgOptions?: readonly MatterOrgOption[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId?: string | null;
  initialMatterId?: string | null;
  initialTab?: "single" | "bulk";
  planTier?: PlanTier;
}

export function SendWorkspace({
  acceptedContacts = [],
  initialMatters = [],
  transferTemplates = [],
  dropboxTemplates = [],
  initialDropboxes = [],
  orgOptions = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  initialTab = "single",
  planTier = "free",
}: SendWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<"single" | "bulk">(initialTab);
  const limits = getPlanLimits(planTier);

  return (
    <div data-tour-target="page-send" className="rounded-xl">
      <Tabs
        ariaLabel="Transfer creation mode"
        value={activeTab}
        onChange={(next) => setActiveTab(next === "bulk" ? "bulk" : "single")}
        wrap
        items={[
          {
            id: "single",
            label: "Single transfer",
            content: (
              <div className="max-w-4xl">
                <SendTransferForm
                  acceptedContacts={acceptedContacts}
                  initialMatters={initialMatters}
                  initialTemplates={transferTemplates}
                  policiesSummary={policiesSummary}
                  initialTemplateId={initialTemplateId}
                  initialMatterId={initialMatterId}
                  planTier={planTier}
                />
              </div>
            ),
          },
          {
            id: "bulk",
            label: "Bulk dispatch",
            badge: (
              <Badge size="sm" variant="neutral">
                Up to {limits.maxBatchRecipients}
              </Badge>
            ),
            content: (
              <BulkDispatchTab
                planTier={planTier}
                initialMatters={initialMatters}
                transferTemplates={transferTemplates}
                dropboxTemplates={dropboxTemplates}
                initialDropboxes={initialDropboxes}
                orgOptions={orgOptions}
                policiesSummary={policiesSummary}
                initialMatterId={initialMatterId}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
