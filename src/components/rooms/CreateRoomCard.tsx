"use client";

import { useState, type FormEvent } from "react";
import type { RoomOrgOption } from "@/app/app/rooms/page";
import { PhoneScanQrModal } from "@/components/shared/PhoneScanQrModal";
import { useExpirationPreview } from "@/components/shared/useExpirationPreview";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CopyButton,
  HelpTip,
  Input,
  Select,
} from "@/components/ui";
import { formatMatterOptionLabel } from "@/lib/matters/client";
import type { MatterMetadataPayload } from "@/lib/crypto";
import type { MatterListItem } from "@/lib/matters/validation";
import type { RequestTemplateItem } from "@/lib/templates/validation";
import { buildRoomEmailReadyBlock } from "@/lib/transfers/email-ready-block";

interface CreateRoomCardProps {
  readonly titleInput: string;
  readonly onTitleChange: (value: string) => void;
  readonly descInput: string;
  readonly onDescChange: (value: string) => void;
  readonly selectedOrgId: string;
  readonly onOrgChange: (orgId: string) => void;
  readonly organizations: readonly RoomOrgOption[];
  readonly selectedMatterId: string;
  readonly onMatterChange: (matterId: string) => void;
  readonly initialMatters: readonly MatterListItem[];
  readonly effectiveDecryptedMatters: Record<string, MatterMetadataPayload>;
  readonly initialTemplates: readonly RequestTemplateItem[];
  readonly selectedTemplateId: string;
  readonly onApplyTemplate: (templateId: string) => void;
  readonly ttlSeconds: number;
  readonly onTtlChange: (seconds: number) => void;
  readonly maxPolicyTtlSeconds: number | null;
  readonly maxPlanTtlSeconds?: number | null;
  readonly pinRequiredNotice: boolean;
  readonly pinInput: string;
  readonly onPinChange: (value: string) => void;
  readonly policyClampedNotice: string | null;
  readonly isCreating: boolean;
  readonly createdShareUrl: string | null;
  readonly onCopyError: (msg: string | null) => void;
  readonly onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}

export function CreateRoomCard({
  titleInput,
  onTitleChange,
  descInput,
  onDescChange,
  selectedOrgId,
  onOrgChange,
  organizations,
  selectedMatterId,
  onMatterChange,
  initialMatters,
  effectiveDecryptedMatters,
  initialTemplates,
  selectedTemplateId,
  onApplyTemplate,
  ttlSeconds,
  onTtlChange,
  maxPolicyTtlSeconds,
  maxPlanTtlSeconds = null,
  pinRequiredNotice,
  pinInput,
  onPinChange,
  policyClampedNotice,
  isCreating,
  createdShareUrl,
  onCopyError,
  onSubmit,
}: CreateRoomCardProps) {
  const effectiveMaxTtlSeconds =
    maxPolicyTtlSeconds !== null && maxPlanTtlSeconds !== null
      ? Math.min(maxPolicyTtlSeconds, maxPlanTtlSeconds)
      : (maxPolicyTtlSeconds ?? maxPlanTtlSeconds);
  const [showMoreOptions, setShowMoreOptions] = useState(
    () => Boolean(descInput.trim()),
  );
  const [showQrModal, setShowQrModal] = useState(false);
  const expirationPreview = useExpirationPreview(ttlSeconds);

  const roomMessage = createdShareUrl
    ? buildRoomEmailReadyBlock({
        title: titleInput.trim() || "Client Room",
        shareUrl: createdShareUrl,
        ttlSeconds,
        pinProtected: pinRequiredNotice || pinInput.trim().length >= 6,
      })
    : null;

  const activeChips: string[] = [];
  if (pinRequiredNotice) {
    activeChips.push("Passcode required");
  } else if (pinInput.trim().length > 0) {
    activeChips.push("Passcode added");
  }
  if (descInput.trim().length > 0) {
    activeChips.push("Instructions included");
  }

  return (
    <Card>
      <CardHeader>
        <p className="text-xs font-medium text-accent">Client Rooms</p>
        <CardTitle>Create a private Client Room</CardTitle>
        <CardDescription>
          Open a shared encrypted room (<span className="font-mono">/r/[id]</span>)
          where you and a client can exchange notes and files without creating
          accounts.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {policyClampedNotice && (
          <AlertBanner variant="neutral">{policyClampedNotice}</AlertBanner>
        )}
        <form onSubmit={onSubmit} className="space-y-4">
          {(initialTemplates.length > 0 || initialMatters.length > 0) && (
            <div className="grid gap-4 sm:grid-cols-2">
              {initialTemplates.length > 0 && (
                <Select
                  id="room-template"
                  label="Apply request template (optional)"
                  value={selectedTemplateId}
                  onChange={(e) => onApplyTemplate(e.target.value)}
                >
                  <option value="">No template (custom room)</option>
                  {initialTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                      {tpl.organization_name
                        ? ` (${tpl.organization_name})`
                        : ""}
                    </option>
                  ))}
                </Select>
              )}

              {initialMatters.length > 0 && (
                <Select
                  id="room-matter"
                  label="Link to Client Folder (optional)"
                  value={selectedMatterId}
                  onChange={(e) => onMatterChange(e.target.value)}
                >
                  <option value="">Standalone room (no folder)</option>
                  {initialMatters
                    .filter(
                      (m) =>
                        m.status === "active" &&
                        (m.organization_id ?? "") === selectedOrgId,
                    )
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatMatterOptionLabel(m, effectiveDecryptedMatters)}
                      </option>
                    ))}
                </Select>
              )}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              id="room-title"
              label="Room title"
              required
              maxLength={120}
              value={titleInput}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="2026 Tax Audit Docs"
            />

            <Select
              id="room-org"
              label="Who can access"
              value={selectedOrgId}
              onChange={(e) => onOrgChange(e.target.value)}
            >
              <option value="">Personal room (only you)</option>
              {organizations.map((org) => (
                <option key={org.id} value={org.id}>
                  Team: {org.name} ({org.recipients.length} members)
                </option>
              ))}
            </Select>

            <Select
              id="room-ttl"
              label="Expires in"
              value={ttlSeconds}
              hint={expirationPreview ?? undefined}
              onChange={(e) => onTtlChange(Number(e.target.value))}
            >
              <option value={3600}>1 hour</option>
              <option
                value={86_400}
                disabled={effectiveMaxTtlSeconds !== null && 86_400 > effectiveMaxTtlSeconds}
              >
                24 hours
              </option>
              <option
                value={259_200}
                disabled={effectiveMaxTtlSeconds !== null && 259_200 > effectiveMaxTtlSeconds}
              >
                3 days
              </option>
              <option
                value={604_800}
                disabled={effectiveMaxTtlSeconds !== null && 604_800 > effectiveMaxTtlSeconds}
              >
                7 days
              </option>
              <option
                value={2_592_000}
                disabled={effectiveMaxTtlSeconds !== null && 2_592_000 > effectiveMaxTtlSeconds}
              >
                30 days (Pro/Team)
              </option>
            </Select>
          </div>

          {pinRequiredNotice && (
            <Input
              id="room-pin"
              label={
                <span className="inline-flex items-center gap-1.5">
                  <span>Required room passcode (6+ characters)</span>
                  <HelpTip
                    label="About room passcode"
                    text="Requires guests to enter this passcode in addition to the room link, and locks permanently after 5 wrong tries."
                  />
                </span>
              }
              type="password"
              required
              minLength={6}
              value={pinInput}
              onChange={(e) => onPinChange(e.target.value)}
              placeholder="Required (6+ characters)"
              error={
                pinInput.length > 0 && pinInput.trim().length < 6
                  ? "Passcode must be at least 6 characters."
                  : undefined
              }
              hint="Required by your active template or organization security policy."
            />
          )}

          <div className="rounded-md border border-border bg-surface-subtle">
            <button
              type="button"
              aria-expanded={showMoreOptions}
              onClick={() => setShowMoreOptions((prev) => !prev)}
              className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-surface"
            >
              <div className="space-y-1">
                <div className="text-xs font-semibold text-fg">
                  More room options
                </div>
                {!showMoreOptions && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeChips.length > 0 ? (
                      activeChips.map((chip) => (
                        <Badge key={chip} variant="accent" size="sm">
                          {chip}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-[11px] text-muted">
                        Optional passcode lock &amp; client instructions
                      </span>
                    )}
                  </div>
                )}
              </div>
              <span className="text-xs font-medium text-accent">
                {showMoreOptions ? "Hide options" : "Customize"}
              </span>
            </button>

            {showMoreOptions && (
              <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
                {!pinRequiredNotice && (
                  <Input
                    id="room-pin"
                    label={
                      <span className="inline-flex items-center gap-1.5">
                        <span>Optional room passcode (6+ characters)</span>
                        <HelpTip
                          label="About room passcode"
                          text="Requires guests to enter this passcode in addition to the room link, and locks permanently after 5 wrong tries."
                        />
                      </span>
                    }
                    type="password"
                    value={pinInput}
                    onChange={(e) => onPinChange(e.target.value)}
                    placeholder="Optional"
                    error={
                      pinInput.length > 0 && pinInput.trim().length < 6
                        ? "Passcode must be at least 6 characters."
                        : undefined
                    }
                  />
                )}

                <Input
                  id="room-desc"
                  label="Instructions for client (optional)"
                  type="text"
                  maxLength={500}
                  value={descInput}
                  onChange={(e) => onDescChange(e.target.value)}
                  placeholder="Encrypted instructions shown inside the room"
                  wrapperClassName={pinRequiredNotice ? "sm:col-span-2" : undefined}
                />
              </div>
            )}
          </div>

          <Button type="submit" variant="primary" loading={isCreating}>
            {isCreating ? "Creating room..." : "Create private room"}
          </Button>
        </form>

        {createdShareUrl && (
          <AlertBanner
            variant="success"
            title="Room created. Share this private room link."
            action={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton
                  value={createdShareUrl}
                  label="Copy room link"
                  copiedLabel="Link copied"
                  sensitive
                  autoClearSeconds={30}
                  onError={onCopyError}
                />
                {roomMessage && (
                  <CopyButton
                    value={roomMessage}
                    label="Copy client message"
                    copiedLabel="Copied message"
                    variant="secondary"
                    sensitive
                    autoClearSeconds={30}
                    onError={onCopyError}
                  />
                )}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setShowQrModal(true)}
                >
                  Show QR code
                </Button>
              </div>
            }
          >
            <span className="break-all font-mono">{createdShareUrl}</span>
          </AlertBanner>
        )}

        {createdShareUrl && (
          <PhoneScanQrModal
            isOpen={showQrModal}
            onClose={() => setShowQrModal(false)}
            title="Open Client Room on another device"
            description="Scan with a phone camera to join this private Client Room directly."
            targetUrl={createdShareUrl}
            hasSecretFragment
          />
        )}
      </CardContent>
    </Card>
  );
}
