"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  AlertBanner,
  AlertTriangleIcon,
  Badge,
  Button,
  buttonStyles,
  Card,
  CardContent,
  Drawer,
  HelpTip,
  Input,
  LockIcon,
  Select,
  ShieldIcon,
  StatusBadge,
  Textarea,
  UnlockIcon,
} from "@/components/ui";
import type { MatterMetadataPayload } from "@/lib/crypto";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";

export interface DecryptedMatterItem {
  readonly raw: MatterListItem;
  readonly unlocked: boolean;
  readonly metadata: MatterMetadataPayload | null;
}

interface MatterDetailDrawerProps {
  readonly item: DecryptedMatterItem | null;
  readonly templates: readonly RequestTemplateItem[];
  readonly isBusy: boolean;
  readonly errorMsg: string | null;
  readonly canUnlockVault?: boolean;
  readonly onOpenUnlockModal?: () => void;
  readonly onClose: () => void;
  readonly onUpdateMetadata: (
    matter: MatterListItem,
    nextMeta: MatterMetadataPayload,
  ) => Promise<boolean>;
  readonly onSetStatus: (
    matterId: string,
    status: "active" | "closed",
  ) => Promise<void>;
  readonly onCloseAndBurn: (matterId: string) => Promise<void>;
}

export function MatterDetailDrawer({
  item,
  templates,
  isBusy,
  errorMsg,
  canUnlockVault = false,
  onOpenUnlockModal,
  onClose,
  onUpdateMetadata,
  onSetStatus,
  onCloseAndBurn,
}: MatterDetailDrawerProps) {
  const [clientName, setClientName] = useState(
    () => item?.metadata?.title ?? "",
  );
  const [matterRef, setMatterRef] = useState(
    () => item?.metadata?.clientRef ?? "",
  );
  const [notes, setNotes] = useState(() => item?.metadata?.notes ?? "");
  const [selectedTemplateId, setSelectedTemplateId] = useState("");
  const [confirmBurnText, setConfirmBurnText] = useState("");
  const [showBurnConfirm, setShowBurnConfirm] = useState(false);

  if (!item) return null;

  const { raw, unlocked, metadata } = item;
  const isBurned = raw.status === "burned";
  const isActive = raw.status === "active";
  const displayTitle = unlocked && metadata
    ? metadata.title
    : `Encrypted Client Folder (${raw.id.slice(0, 8)})`;

  const selectedTemplate = selectedTemplateId
    ? templates.find((t) => t.id === selectedTemplateId) ?? null
    : null;
  const suffixFor = (kind: "transfer" | "dropbox" | "room") =>
    selectedTemplate && selectedTemplate.target_kind === kind
      ? `matter=${raw.id}&template=${selectedTemplate.id}`
      : `matter=${raw.id}`;

  async function handleSaveMeta(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!clientName.trim() || isBusy) return;
    await onUpdateMetadata(raw, {
      version: 1,
      title: clientName.trim(),
      ...(matterRef.trim() ? { clientRef: matterRef.trim() } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  }

  async function handleConfirmBurn() {
    if (confirmBurnText.trim().toUpperCase() !== "SHRED" || isBusy) return;
    await onCloseAndBurn(raw.id);
    setConfirmBurnText("");
    setShowBurnConfirm(false);
  }

  return (
    <Drawer
      isOpen
      onClose={onClose}
      title={displayTitle}
      description={
        raw.organization_name
          ? `Team Client Folder · ${raw.organization_name}`
          : "Personal Client Folder"
      }
      size="lg"
    >
      <div className="space-y-6">
        {errorMsg && <AlertBanner variant="danger">{errorMsg}</AlertBanner>}

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge
            status={
              raw.status === "burned"
                ? "burned"
                : raw.status === "closed"
                  ? "expired"
                  : "active"
            }
            label={raw.status === "closed" ? "Closed" : undefined}
          />
          <Badge variant="accent" size="sm">
            Zero-Knowledge Encrypted
          </Badge>
          {metadata?.clientRef && (
            <Badge variant="neutral" size="sm">
              Ref: {metadata.clientRef}
            </Badge>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          <Card padding="none">
            <CardContent className="p-3.5 text-center">
              <div className="font-mono text-lg font-semibold tabular-nums text-fg">
                {raw.counts.transfers}
              </div>
              <div className="text-xs text-muted">Transfers</div>
            </CardContent>
          </Card>
          <Card padding="none">
            <CardContent className="p-3.5 text-center">
              <div className="font-mono text-lg font-semibold text-fg">
                {raw.counts.dropboxes}
              </div>
              <div className="text-xs text-muted">File Requests</div>
            </CardContent>
          </Card>
          <Card padding="none">
            <CardContent className="p-3.5 text-center">
              <div className="font-mono text-lg font-semibold text-fg">
                {raw.counts.rooms}
              </div>
              <div className="text-xs text-muted">Client Rooms</div>
            </CardContent>
          </Card>
        </div>

        {isActive && (
          <Card padding="none">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-fg">
                  Launch inside this Client Folder
                </h3>
                <ShieldIcon className="h-4 w-4 text-accent" />
              </div>

              {templates.length > 0 && (
                <Select
                  id="drawer-template-select"
                  label="Optional Request Template"
                  value={selectedTemplateId}
                  onChange={(e) => setSelectedTemplateId(e.target.value)}
                >
                  <option value="">No template (manual setup)</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name} ({tpl.target_kind})
                    </option>
                  ))}
                </Select>
              )}

              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/app/send?${suffixFor("transfer")}`}
                  className={buttonStyles({ variant: "primary", size: "sm" })}
                >
                  Send File / Secret
                </Link>
                <Link
                  href={`/app/dropboxes?${suffixFor("dropbox")}`}
                  className={buttonStyles({ variant: "secondary", size: "sm" })}
                >
                  Create File Request
                </Link>
                <Link
                  href={`/app/rooms?${suffixFor("room")}`}
                  className={buttonStyles({ variant: "secondary", size: "sm" })}
                >
                  Open Client Room
                </Link>
              </div>
            </CardContent>
          </Card>
        )}

        {unlocked && !isBurned && (
          <Card padding="none">
            <CardContent className="p-4">
              <form
                onSubmit={(e) => void handleSaveMeta(e)}
                className="space-y-3"
              >
                <h3 className="text-sm font-semibold text-fg">
                  Encrypted Client Folder Details
                </h3>
                <Input
                  id="drawer-client-name"
                  label="Client / Folder Name"
                  required
                  maxLength={120}
                  value={clientName}
                  onChange={(e) => setClientName(e.target.value)}
                />
                <Input
                  id="drawer-matter-ref"
                  label="Reference Code (Optional)"
                  maxLength={80}
                  value={matterRef}
                  onChange={(e) => setMatterRef(e.target.value)}
                  placeholder="e.g., TAX-2026-042"
                />
                <Textarea
                  id="drawer-matter-notes"
                  label="Encrypted Notes (Optional)"
                  rows={3}
                  maxLength={2000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
                <div className="flex justify-end">
                  <Button
                    type="submit"
                    variant="secondary"
                    size="sm"
                    loading={isBusy}
                    disabled={!clientName.trim()}
                  >
                    Re-Encrypt &amp; Save
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {!unlocked && !isBurned && (
          <AlertBanner
            variant="neutral"
            action={
              canUnlockVault && onOpenUnlockModal ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  leftIcon={<UnlockIcon className="h-3.5 w-3.5" />}
                  onClick={onOpenUnlockModal}
                >
                  Unlock Vault
                </Button>
              ) : undefined
            }
          >
            Unlock your Vault keys to inspect or update encrypted Client Folder
            names and notes.
          </AlertBanner>
        )}

        {!isBurned && (
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {raw.status === "active" ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  leftIcon={<LockIcon className="h-3.5 w-3.5" />}
                  onClick={() => void onSetStatus(raw.id, "closed")}
                >
                  Close Folder
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={isBusy}
                  onClick={() => void onSetStatus(raw.id, "active")}
                >
                  Reopen Folder
                </Button>
              )}

              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={isBusy}
                  leftIcon={<AlertTriangleIcon className="h-3.5 w-3.5" />}
                  onClick={() => setShowBurnConfirm((prev) => !prev)}
                >
                  Close &amp; burn
                </Button>
                <HelpTip
                  align="end"
                  label="About Close & burn"
                  text="Permanently deletes every transfer, File Request, and Client Room linked to this Client Folder."
                />
              </div>
            </div>

            {showBurnConfirm && (
              <AlertBanner
                variant="danger"
                title="Permanent Zero-Knowledge Deletion"
              >
                <div className="space-y-3">
                  <p className="text-xs">
                    This permanently deletes all encrypted files across every
                    transfer, File Request, and Client Room linked to this Client
                    Folder, and records an irreversible event.
                  </p>
                  <div className="flex flex-wrap items-end gap-2">
                    <Input
                      id="confirm-shred-input"
                      label="Type SHRED to confirm"
                      value={confirmBurnText}
                      onChange={(e) => setConfirmBurnText(e.target.value)}
                      placeholder="SHRED"
                      wrapperClassName="w-40"
                    />
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      loading={isBusy}
                      disabled={
                        confirmBurnText.trim().toUpperCase() !== "SHRED"
                      }
                      onClick={() => void handleConfirmBurn()}
                    >
                      Permanently Burn Folder
                    </Button>
                  </div>
                </div>
              </AlertBanner>
            )}
          </div>
        )}
      </div>
    </Drawer>
  );
}
