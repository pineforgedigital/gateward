"use client";

import { useState } from "react";
import { BulkDispatchTab } from "@/components/send/bulk/BulkDispatchTab";
import {
  type AcceptedContactTarget,
  SendTransferForm,
} from "@/components/send/SendTransferForm";
import { Badge, PageGuide, Tabs } from "@/components/ui";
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
    <div data-tour-target="page-send" className="space-y-5 rounded-xl">
      <PageGuide
        storageKey="send"
        defaultOpen={false}
        summary="Send files or a sensitive note one way. Your browser encrypts everything before upload, and the link deletes itself automatically when time runs out or after the first view."
        steps={[
          {
            title: "Add files or a secret",
            detail: "Drop in files (even large PDFs) or paste a password or note.",
          },
          {
            title: "Pick protection",
            detail: "Choose an auto-delete timer, optional passcode, or 6-digit email code.",
          },
          {
            title: "Share the private link",
            detail: "The unlock key stays inside the link's #fragment so Gateward cannot read it.",
          },
        ]}
        compareNote="Need clients to send files back to you instead?"
        compareLinks={[
          { label: "Create a File Request", href: "/app/dropboxes" },
          { label: "Open a Client Room", href: "/app/rooms" },
        ]}
      />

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
