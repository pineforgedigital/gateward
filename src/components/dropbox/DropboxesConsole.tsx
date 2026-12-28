"use client";

import { useState } from "react";
import { ActiveDropboxesTab } from "@/components/dropbox/ActiveDropboxesTab";
import { ChecklistReplacementModal } from "@/components/dropbox/ChecklistReplacementModal";
import { CreateDropboxCard } from "@/components/dropbox/CreateDropboxCard";
import { DropboxDecryptedBundlePanel } from "@/components/dropbox/DropboxDecryptedBundlePanel";
import { DropboxUnlockKeysCard } from "@/components/dropbox/DropboxUnlockKeysCard";
import { InboundSubmissionsTab } from "@/components/dropbox/InboundSubmissionsTab";
import { QuorumCeremoniesTab } from "@/components/dropbox/QuorumCeremoniesTab";
import type { DropboxTabId } from "@/components/dropbox/types";
import { useDropboxesWorkspace } from "@/components/dropbox/useDropboxesWorkspace";
import { TemplatesManager } from "@/components/templates/TemplatesManager";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  ConfirmModal,
  CopyButton,
  HelpTip,
  LockIcon,
  PageGuide,
  PlusIcon,
  ProgressBar,
  SectionHeader,
  StatusBadge,
  Tabs,
  type TabItem,
} from "@/components/ui";
import { buildFileRequestEmailReadyBlock } from "@/lib/transfers/email-ready-block";
import type {
  DropboxSummaryItem,
  InboundTransferSummaryItem,
} from "@/lib/dropboxes/validation";
import type { PlanTier } from "@/lib/entitlements/plans";
import type { UserOrgPoliciesSummary } from "@/lib/matters/server";
import type { MatterListItem } from "@/lib/matters/validation";
import type { ActiveOrgOption } from "@/lib/orgs/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";

interface DropboxesConsoleProps {
  initialDropboxes: DropboxSummaryItem[];
  initialInboundTransfers: InboundTransferSummaryItem[];
  activeOrganizations?: ActiveOrgOption[];
  initialMatters?: MatterListItem[];
  initialTemplates?: RequestTemplateItem[];
  policiesSummary?: UserOrgPoliciesSummary;
  initialTemplateId?: string | null;
  initialMatterId?: string | null;
  initialTab?: DropboxTabId;
  accountKeys: {
    kdfSalt: string | null;
    encryptedPrivateKey: string;
  } | null;
  initialNowMs: number;
  planTier?: PlanTier;
}

export function DropboxesConsole({
  initialDropboxes,
  initialInboundTransfers,
  activeOrganizations = [],
  initialMatters = [],
  initialTemplates = [],
  policiesSummary,
  initialTemplateId = null,
  initialMatterId = null,
  initialTab = "active",
  accountKeys,
  initialNowMs,
  planTier = "free",
}: DropboxesConsoleProps) {
  const ws = useDropboxesWorkspace({
    initialDropboxes,
    initialInboundTransfers,
    activeOrganizations,
    initialMatters,
    initialTemplates,
    policiesSummary,
    initialTemplateId,
    initialMatterId,
    initialTab,
    accountKeys,
    initialNowMs,
    planTier,
  });

  const { decryption } = ws;
  const [showCreateForm, setShowCreateForm] = useState(
    () =>
      initialDropboxes.length === 0 ||
      Boolean(initialTemplateId) ||
      Boolean(initialMatterId),
  );
  const [pendingCloseDropboxId, setPendingCloseDropboxId] = useState<
    string | null
  >(null);
  const [pendingBurnSubmissionId, setPendingBurnSubmissionId] = useState<
    string | null
  >(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);

  const pendingCloseDropbox = pendingCloseDropboxId
    ? (ws.dropboxes.find((d) => d.id === pendingCloseDropboxId) ?? null)
    : null;

  const tabItems: TabItem[] = [
    {
      id: "active",
      label: "Active Requests",
      badge: (
        <Badge variant="neutral" size="sm">
          {ws.dropboxes.length}
        </Badge>
      ),
      content: (
        <ActiveDropboxesTab
          dropboxes={ws.dropboxes}
          origin={ws.origin}
          nowMs={ws.nowMs}
          reviewBusySlotId={ws.reviewBusySlotId}
          chaseBusyDropboxId={ws.chaseBusyDropboxId}
          controlBusyDropboxId={ws.controlBusyDropboxId}
          onCloseDropbox={(id) => setPendingCloseDropboxId(id)}
          onToggleDropboxStatus={(id, status) =>
            void ws.handleToggleDropboxStatus(id, status)
          }
          onCloneDropbox={(id) => void ws.handleCloneDropbox(id)}
          onTogglePortalListing={(id, listed) =>
            void ws.handleTogglePortalListing(id, listed)
          }
          onApproveSlot={(dId, sId) =>
            void ws.handleReviewChecklistSlot(dId, sId, "approved")
          }
          onRequestReplacementSlot={ws.openReplacementModal}
          onUpdateChase={(dId, action) =>
            void ws.handleUpdateChase(dId, action)
          }
          onCopyError={ws.setErrorMessage}
          onSwitchToInbound={() => ws.setActiveTab("inbound")}
          onOpenTemplates={() => ws.setActiveTab("templates")}
        />
      ),
    },
    {
      id: "inbound",
      label: "Received Files",
      badge: (
        <Badge variant="neutral" size="sm">
          {ws.inboundTransfers.length}
        </Badge>
      ),
      content: (
        <InboundSubmissionsTab
          inboundTransfers={ws.inboundTransfers}
          keysUnlocked={ws.keysUnlocked}
          decryptingId={decryption.decryptingId}
          reviewBusySlotId={ws.reviewBusySlotId}
          nowMs={ws.nowMs}
          onDecryptSubmission={(item) =>
            void decryption.handleDecryptSubmission(item)
          }
          onOpenQuorumTab={ws.handleOpenQuorumTab}
          onBurnSubmission={(id) => setPendingBurnSubmissionId(id)}
          onApproveSlot={(dId, sId) =>
            void ws.handleReviewChecklistSlot(dId, sId, "approved")
          }
          onRequestReplacementSlot={ws.openReplacementModal}
          onOpenUnlockModal={ws.openUnlockModal}
        />
      ),
    },
    {
      id: "quorum",
      label: "Team Approvals",
      badge: (
        <Badge variant="warning" size="sm">
          {ws.quorumItems.length}
        </Badge>
      ),
      content: (
        <QuorumCeremoniesTab
          quorumItems={ws.quorumItems}
          userId={ws.userId}
          keysUnlocked={ws.keysUnlocked}
          nowMs={ws.nowMs}
          activeCeremonyTransferId={decryption.activeCeremonyTransferId}
          ceremoniesByTransfer={decryption.ceremoniesByTransfer}
          ceremonyBusyKey={decryption.ceremonyBusyKey}
          hasLocalCeremonyKey={(cId) =>
            decryption.ceremonyKeysRef.current.has(cId)
          }
          onLoadCeremonies={(tId) => void decryption.handleLoadCeremonies(tId)}
          onStartCeremony={(tId) => void decryption.handleStartCeremony(tId)}
          onApproveCeremony={(tId, cId, pk) =>
            void decryption.handleApproveCeremony(tId, cId, pk)
          }
          onFinalizeCeremony={(item, cId) =>
            void decryption.handleFinalizeCeremony(item, cId)
          }
          onOpenUnlockModal={ws.openUnlockModal}
        />
      ),
    },
    {
      id: "templates",
      label: "Templates",
      badge: (
        <Badge variant="neutral" size="sm">
          {ws.templates.length}
        </Badge>
      ),
      content: (
        <TemplatesManager
          initialTemplates={ws.templates}
          organizations={activeOrganizations.map((o) => ({
            id: o.id,
            name: o.name,
          }))}
          activeMatterId={ws.selectedMatterId || undefined}
          defaultTargetKind="dropbox"
          onTemplatesChanged={(next) =>
            ws.setTemplates(next.filter((t) => t.target_kind === "dropbox"))
          }
          onUseTemplate={(tpl) => {
            ws.applyDropboxTemplate(tpl);
            setShowCreateForm(true);
          }}
        />
      ),
    },
  ];

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Inbound intake"
        title="File Requests"
        titleAddon={
          <HelpTip
            label="About File Requests"
            text="File Requests give clients a private upload link so they can send documents securely without creating an account."
          />
        }
        description="Create private upload links so clients can send documents safely without creating an account."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              data-tour-target={showCreateForm ? undefined : "page-dropboxes"}
              variant={showCreateForm ? "secondary" : "primary"}
              size="sm"
              onClick={() => setShowCreateForm((prev) => !prev)}
              leftIcon={
                showCreateForm ? undefined : <PlusIcon className="h-3.5 w-3.5" />
              }
            >
              {showCreateForm ? "Hide form" : "New File Request"}
            </Button>
            {ws.keysUnlocked ? (
              <>
                <StatusBadge status="unlocked" label="Account keys unlocked" />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={ws.handleLockKeys}
                  leftIcon={<LockIcon className="h-3.5 w-3.5" />}
                >
                  Lock keys
                </Button>
              </>
            ) : (
              <StatusBadge status="locked" label="Account keys locked" />
            )}
          </div>
        }
      />

      <PageGuide
        storageKey="dropboxes"
        defaultOpen={ws.dropboxes.length === 0}
        summary="A File Request gives clients a private upload link — no account or password required. Optionally list the exact documents you need so clients see a simple checklist."
        steps={[
          {
            title: "Create a link",
            detail: "Name your request and optionally add requested documents like W-2s or ID.",
          },
          {
            title: "Share with your client",
            detail: "Send the link or QR code. Clients upload right from their phone or computer.",
          },
          {
            title: "Unlock & download",
            detail: "Open files safely in your browser, approve items, or ask for a clearer upload.",
          },
        ]}
        compareNote="Need two-way back-and-forth messaging and file sharing with a client?"
        compareLinks={[
          { label: "Open a Client Room", href: "/app/rooms" },
          { label: "Send files one way", href: "/app/send" },
        ]}
      />

      {showCreateForm && (
        <div
          data-tour-target="page-dropboxes"
          className="gw-animate-panel rounded-xl"
        >
          <CreateDropboxCard
        title={ws.title}
        onTitleChange={ws.setTitle}
        scopeOrgId={ws.scopeOrgId}
        onScopeOrgChange={ws.handleScopeOrgChange}
        activeOrganizations={activeOrganizations}
        selectedOrg={ws.selectedOrg}
        selectedMatterId={ws.selectedMatterId}
        onMatterChange={ws.handleMatterChange}
        matterOptions={ws.matterOptions}
        templates={ws.templates}
        selectedTemplateId={ws.selectedTemplateId}
        onTemplateSelect={(id) =>
          ws.applyDropboxTemplate(
            ws.templates.find((t) => t.id === id) ?? null,
          )
        }
        policyClampedNotice={ws.policyClampedNotice}
        maxTtlPolicySeconds={ws.activeOrgPolicy?.maxTtlSeconds ?? null}
        maxSizeBytes={ws.maxSizeBytes}
        onMaxSizeBytesChange={ws.setMaxSizeBytes}
        ttlSeconds={ws.ttlSeconds}
        onTtlSecondsChange={ws.handleTtlSecondsChange}
        maxSubmissions={ws.maxSubmissions}
        onMaxSubmissionsChange={ws.setMaxSubmissions}
        quorumThreshold={ws.quorumThreshold}
        onQuorumThresholdChange={ws.setQuorumThreshold}
        listedOnPortal={ws.listedOnPortal}
        onListedOnPortalChange={ws.setListedOnPortal}
        allowPartialSubmission={ws.allowPartialSubmission}
        onAllowPartialSubmissionChange={ws.setAllowPartialSubmission}
        renamePattern={ws.renamePattern}
        onRenamePatternChange={ws.setRenamePattern}
        reminderOffsetsHours={ws.reminderOffsetsHours}
        onToggleReminderOffset={ws.handleToggleReminderOffset}
        reminderEmail={ws.reminderEmail}
        onReminderEmailChange={ws.setReminderEmail}
        intakeDrafts={ws.intakeDrafts}
        onAddIntakeDraft={ws.handleAddIntakeDraft}
        onUpdateIntakeDraft={ws.handleUpdateIntakeDraft}
        onRemoveIntakeDraft={ws.handleRemoveIntakeDraft}
        checklistDrafts={ws.checklistDrafts}
        onAddChecklistDraft={ws.handleAddChecklistDraft}
        onUpdateChecklistDraft={ws.handleUpdateChecklistDraft}
        onMoveChecklistDraft={ws.handleMoveChecklistDraft}
        onRemoveChecklistDraft={ws.handleRemoveChecklistDraft}
        limits={ws.limits}
        isCreating={ws.isCreating}
        upgradeNotice={ws.upgradeNotice}
        showMoreOptions={ws.showMoreOptions}
        onToggleMoreOptions={() => ws.setShowMoreOptions((prev) => !prev)}
        onSubmit={(e) => void ws.handleCreateDropbox(e)}
      />
        </div>
      )}

      {ws.lastCreatedDropbox && (
        <AlertBanner
          variant="success"
          title={`File request ready: ${ws.lastCreatedDropbox.title}`}
          onDismiss={() => ws.setLastCreatedDropbox(null)}
        >
          <p>
            Share the upload link below or paste a pre-formatted email message
            directly to your client.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <CopyButton
              value={
                ws.origin
                  ? `${ws.origin}/u/${ws.lastCreatedDropbox.id}`
                  : `/u/${ws.lastCreatedDropbox.id}`
              }
              label="Copy upload link"
              copiedLabel="Copied link"
              variant="secondary"
              size="sm"
              onError={ws.setErrorMessage}
            />
            <CopyButton
              value={buildFileRequestEmailReadyBlock({
                title: ws.lastCreatedDropbox.title,
                shareUrl: ws.origin
                  ? `${ws.origin}/u/${ws.lastCreatedDropbox.id}`
                  : `/u/${ws.lastCreatedDropbox.id}`,
                expiresAt: ws.lastCreatedDropbox.expiresAt,
                maxSizeBytes: ws.lastCreatedDropbox.maxSizeBytes,
                organizationName: ws.lastCreatedDropbox.organizationName,
                checklistLabels: (
                  ws.lastCreatedDropbox.checklistSlots ?? []
                ).map((slot) => slot.label),
              })}
              label="Copy Email-Ready Block"
              copiedLabel="Copied email block"
              variant="primary"
              size="sm"
              onError={ws.setErrorMessage}
            />
          </div>
        </AlertBanner>
      )}

      {ws.errorMessage && (
        <AlertBanner
          variant="danger"
          onDismiss={() => ws.setErrorMessage(null)}
        >
          {ws.errorMessage}
        </AlertBanner>
      )}

      {!ws.keysUnlocked && (
        <DropboxUnlockKeysCard
          canUnlockWithPasskeyPrf={ws.canUnlockWithPasskeyPrf}
          hasKdfSalt={Boolean(accountKeys?.kdfSalt)}
          unlockPassword={ws.unlockPassword}
          isUnlocking={ws.isUnlocking}
          onUnlockPasswordChange={ws.setUnlockPassword}
          onOpenUnlockModal={ws.openUnlockModal}
          onSubmit={(e) => void ws.handleUnlockPrivateKey(e)}
        />
      )}

      {decryption.decryptProgressLabel && (
        <Card>
          <CardContent>
            <ProgressBar
              label={decryption.decryptProgressLabel}
              indeterminate
              variant="accent"
            />
          </CardContent>
        </Card>
      )}

      <DropboxDecryptedBundlePanel
        keysUnlocked={ws.keysUnlocked}
        decryptedBundle={decryption.decryptedBundle}
        previewEntry={decryption.previewEntry}
        autoRenameEnabled={decryption.autoRenameEnabled}
        activeRenamePattern={decryption.activeRenamePattern}
        resolvedDownloadNames={decryption.resolvedDownloadNames}
        onToggleAutoRename={decryption.setAutoRenameEnabled}
        onCustomRenamePatternChange={decryption.setCustomRenamePattern}
        onSelectPreview={decryption.setPreviewEntry}
        onDownloadEntry={decryption.handleDownloadEntry}
        onDownloadAll={decryption.handleDownloadAllEntries}
        onWipeRam={decryption.wipeDecryptedRam}
      />

      <Tabs
        items={tabItems}
        value={ws.activeTab}
        onChange={(nextId) => ws.setActiveTab(nextId as DropboxTabId)}
        ariaLabel="File Request Sections"
        wrap
      />

      <ChecklistReplacementModal
        target={ws.replacementModalTarget}
        reviewBusySlotId={ws.reviewBusySlotId}
        noteInput={ws.replacementNoteInput}
        onNoteInputChange={ws.setReplacementNoteInput}
        onClose={ws.closeReplacementModal}
        onConfirm={() => {
          if (!ws.replacementModalTarget) return;
          void ws.handleReviewChecklistSlot(
            ws.replacementModalTarget.dropboxId,
            ws.replacementModalTarget.slotId,
            "replacement_requested",
            ws.replacementNoteInput,
          );
        }}
      />

      <ConfirmModal
        isOpen={Boolean(pendingCloseDropboxId)}
        onClose={() => {
          if (!isConfirmBusy) setPendingCloseDropboxId(null);
        }}
        eyebrow="Close File Request"
        title={
          pendingCloseDropbox
            ? `Close "${pendingCloseDropbox.title}"?`
            : "Close this File Request?"
        }
        description="This immediately stops new client uploads on this link and cancels any pending reminders. Files you already received stay accessible until they expire."
        confirmLabel="Close File Request"
        loading={isConfirmBusy}
        loadingLabel="Closing..."
        onConfirm={async () => {
          if (!pendingCloseDropboxId) return;
          setIsConfirmBusy(true);
          try {
            await ws.handleCloseDropbox(pendingCloseDropboxId);
            setPendingCloseDropboxId(null);
          } finally {
            setIsConfirmBusy(false);
          }
        }}
      />

      <ConfirmModal
        isOpen={Boolean(pendingBurnSubmissionId)}
        onClose={() => {
          if (!isConfirmBusy) setPendingBurnSubmissionId(null);
        }}
        eyebrow="Permanent deletion"
        title="Permanently delete this received submission?"
        description="This immediately destroys all submitted encrypted files in this delivery. This cannot be undone."
        confirmLabel="Burn submission"
        loading={isConfirmBusy}
        loadingLabel="Deleting..."
        onConfirm={async () => {
          if (!pendingBurnSubmissionId) return;
          setIsConfirmBusy(true);
          try {
            await ws.handleBurnSubmission(pendingBurnSubmissionId);
            setPendingBurnSubmissionId(null);
          } finally {
            setIsConfirmBusy(false);
          }
        }}
      />
    </div>
  );
}
