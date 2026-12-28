"use client";

import Link from "next/link";
import { SecurityDetailsDisclosure } from "@/components/shared/SecurityDetailsDisclosure";
import type { BrandingDraft } from "@/components/team/useTeamWorkspace";
import { Badge, Button, HelpTip, Input, Select, StatusBadge } from "@/components/ui";
import type {
  OrganizationSummary,
  OrgMemberItem,
  OrgPendingEmailInviteItem,
  OrgRole,
} from "@/lib/orgs/validation";
import { MAX_ORG_NAME_LENGTH } from "@/lib/settings/branding";

interface OrgMembersTabProps {
  org: OrganizationSummary;
  currentUserId: string;
  canManage: boolean;
  inviteEmail: string;
  onInviteEmailChange: (value: string) => void;
  inviteRole: "admin" | "member";
  onInviteRoleChange: (role: "admin" | "member") => void;
  busyActionId: string | null;
  draft: BrandingDraft;
  onUpdateDraft: (patch: Partial<BrandingDraft>) => void;
  transferTargetId: string | undefined;
  onTransferTargetChange: (memberId: string) => void;
  onInviteMember: (e: React.FormEvent<HTMLFormElement>) => void;
  onUpdateMember: (
    member: OrgMemberItem,
    payload: { role?: OrgRole; status?: "revoked" },
  ) => void;
  onRequestRevokeMember: (member: OrgMemberItem) => void;
  onRevokeEmailInvite: (invite: OrgPendingEmailInviteItem) => void;
  onLogoUpload: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSaveBranding: (e: React.FormEvent<HTMLFormElement>) => void;
  onRequestTransferOwnership: (member: OrgMemberItem) => void;
}

export function OrgMembersTab({
  org,
  currentUserId,
  canManage,
  inviteEmail,
  onInviteEmailChange,
  inviteRole,
  onInviteRoleChange,
  busyActionId,
  draft,
  onUpdateDraft,
  transferTargetId,
  onTransferTargetChange,
  onInviteMember,
  onUpdateMember,
  onRequestRevokeMember,
  onRevokeEmailInvite,
  onLogoUpload,
  onSaveBranding,
  onRequestTransferOwnership,
}: OrgMembersTabProps) {
  const activeOwnerCount = org.members.filter(
    (m) => m.role === "owner" && m.status === "active",
  ).length;

  const eligibleSuccessors =
    org.myRole === "owner"
      ? org.members.filter(
          (m) => m.status === "active" && m.userId !== currentUserId,
        )
      : [];
  const selectedSuccessor =
    eligibleSuccessors.length > 0
      ? (eligibleSuccessors.find(
          (m) => m.id === (transferTargetId ?? eligibleSuccessors[0]!.id),
        ) ?? eligibleSuccessors[0]!)
      : null;

  return (
    <div className="space-y-6">
      {canManage && (
        <form
          onSubmit={onInviteMember}
          className="space-y-3 rounded-lg border border-border bg-canvas p-4"
        >
          <div className="grid gap-3 sm:grid-cols-4">
            <Input
              id={`invite-email-${org.id}`}
              label="Invite teammate by email"
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => onInviteEmailChange(e.target.value)}
              placeholder="teammate@company.com"
              wrapperClassName="sm:col-span-2"
              className="py-1.5 text-xs"
            />
            <Select
              id={`invite-role-${org.id}`}
              label="Role"
              value={inviteRole}
              onChange={(e) =>
                onInviteRoleChange(
                  e.target.value === "admin" ? "admin" : "member",
                )
              }
              className="py-1.5 text-xs"
            >
              <option value="member">Member (Decrypt drops)</option>
              <option value="admin">Admin (Manage team &amp; brand)</option>
            </Select>
            <div className="flex items-end">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                fullWidth
                loading={busyActionId === `invite-${org.id}`}
                disabled={org.usedSeats >= org.seatAllowance}
              >
                {busyActionId === `invite-${org.id}` ? "Inviting..." : "Send Invite"}
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-secondary">
            <span>
              Works for existing Gateward users or new teammates. New users
              receive a 14-day signup link.
            </span>
            {org.usedSeats >= org.seatAllowance && (
              <Link
                href="/app/billing"
                className="font-medium text-accent underline underline-offset-2 hover:text-accent-hover"
              >
                Add seats in Billing
              </Link>
            )}
          </div>
        </form>
      )}

      <div>
        <h3 className="text-xs font-semibold text-muted">
          Member roster ({org.members.length})
        </h3>
        <div className="mt-2 divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {org.members.map((member) => {
            const isSoleOwner =
              member.role === "owner" &&
              member.status === "active" &&
              activeOwnerCount <= 1;
            const adminBlockedOwner =
              org.myRole === "admin" && member.role === "owner";
            const canEditMember =
              canManage &&
              member.status !== "revoked" &&
              !isSoleOwner &&
              !adminBlockedOwner;

            return (
              <div
                key={member.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-fg">{member.email}</span>
                    {member.userId === currentUserId && (
                      <Badge variant="neutral" size="sm">
                        You
                      </Badge>
                    )}
                    <StatusBadge
                      status={
                        member.status === "active"
                          ? "active"
                          : member.status === "pending"
                            ? "pending"
                            : "burned"
                      }
                      label={member.status}
                      size="sm"
                    />
                    {org.requireMemberMfa && member.status === "active" && (
                      <Badge
                        variant={member.mfaCompliant ? "success" : "warning"}
                        size="sm"
                      >
                        {member.mfaCompliant ? "MFA active" : "MFA required"}
                      </Badge>
                    )}
                  </div>
                  <p className="font-mono text-[11px] text-muted">
                    Role: {member.role}
                  </p>
                </div>

                {canEditMember && (
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label={`Role for ${member.email}`}
                      disabled={busyActionId === member.id}
                      value={member.role}
                      onChange={(e) =>
                        onUpdateMember(member, {
                          role: e.target.value as OrgRole,
                        })
                      }
                      className="w-auto py-1 font-mono text-xs"
                    >
                      <option value="member">member</option>
                      <option value="admin">admin</option>
                      {org.myRole === "owner" && (
                        <option value="owner">owner</option>
                      )}
                    </Select>
                    <HelpTip
                      align="end"
                      title="Team roles"
                      label="About team roles"
                      text="Owner: full control including billing and deleting the team. Admin: manage members, policies, branding, and domains. Member: send files and open shared team uploads."
                    />
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      disabled={busyActionId === member.id}
                      onClick={() => onRequestRevokeMember(member)}
                    >
                      Revoke
                    </Button>
                    <HelpTip
                      align="end"
                      title="Remove teammate"
                      label="About revoking member access"
                      text="Removes this teammate right away so they can no longer open future Team File Request uploads or Client Rooms."
                    />
                  </div>
                )}
              </div>
            );
          })}
          {(org.pendingEmailInvites ?? []).map((invite) => (
            <div
              key={invite.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-fg">{invite.email}</span>
                  <Badge variant="warning" size="sm">
                    Pending signup
                  </Badge>
                </div>
                <p className="font-mono text-[11px] text-muted">
                  Role: {invite.role} · Expires{" "}
                  {new Date(invite.expiresAt).toLocaleDateString()}
                </p>
              </div>
              {canManage && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={busyActionId === `revoke-invite-${invite.id}`}
                  disabled={busyActionId !== null}
                  onClick={() => onRevokeEmailInvite(invite)}
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </div>

        <SecurityDetailsDisclosure
          title="How key roster updates & offboarding work"
          summaryHint="Team File Requests"
          className="mt-3"
        >
          <p className="leading-relaxed">
            External uploaders fetch the active member key roster each time a
            Team File Request page loads. Adding or approving a new member
            includes their public key on all future uploads automatically.
            Revoking a member excludes their key from every future submission
            immediately while preserving existing upload-time envelopes until
            they expire or are burned.
          </p>
        </SecurityDetailsDisclosure>
      </div>

      {canManage && (
        <form
          onSubmit={onSaveBranding}
          className="space-y-4 rounded-lg border border-border bg-canvas p-4"
        >
          <h3 className="text-xs font-semibold text-muted">
            Team portal branding (shown on team /u/[id] pages)
          </h3>

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              id={`brand-name-${org.id}`}
              label="Portal Display Name"
              type="text"
              minLength={2}
              maxLength={MAX_ORG_NAME_LENGTH}
              value={draft.name}
              onChange={(e) => onUpdateDraft({ name: e.target.value })}
              className="py-1.5 text-xs"
            />

            <Input
              id={`brand-hex-${org.id}`}
              label="Accent Hex (#RRGGBB)"
              type="text"
              maxLength={7}
              monospace
              placeholder="#4F46E5"
              value={draft.accentHex}
              onChange={(e) => onUpdateDraft({ accentHex: e.target.value })}
              className="py-1.5 text-xs"
            />

            <div className="space-y-1.5">
              <label
                htmlFor={`brand-logo-${org.id}`}
                className="block text-xs font-medium text-fg-secondary"
              >
                Logo (PNG/JPEG/WebP &le; 128 KiB)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={`brand-logo-${org.id}`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={onLogoUpload}
                  className="w-full text-[11px] text-fg-secondary file:mr-2 file:rounded file:border file:border-border file:bg-elevated file:px-2 file:py-1 file:text-[11px] file:text-fg"
                />
                {draft.logoUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => onUpdateDraft({ logoUrl: null })}
                  >
                    Clear
                  </Button>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono text-[11px] text-muted">
              {draft.logoUrl
                ? "Custom raster logo attached"
                : "Default Gateward mark"}
            </span>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              loading={busyActionId === `brand-${org.id}`}
            >
              {busyActionId === `brand-${org.id}`
                ? "Saving..."
                : "Save Org Branding"}
            </Button>
          </div>
        </form>
      )}

      {selectedSuccessor && (
        <div className="space-y-3 rounded-lg border border-warning/30 bg-warning-soft/50 p-4">
          <div>
            <h3 className="text-sm font-semibold text-fg">
              Transfer organization ownership
            </h3>
            <p className="mt-0.5 text-xs text-fg-secondary">
              Hand primary ownership to another active teammate. Your role
              changes to admin and your encrypted key access stays intact.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Select
              id={`transfer-owner-${org.id}`}
              label="New owner"
              value={selectedSuccessor.id}
              onChange={(e) => onTransferTargetChange(e.target.value)}
              className="w-full sm:w-72"
            >
              {eligibleSuccessors.map((candidate) => (
                <option key={candidate.id} value={candidate.id}>
                  {candidate.email} ({candidate.role})
                </option>
              ))}
            </Select>
            <Button
              type="button"
              variant="danger"
              size="sm"
              disabled={busyActionId !== null}
              onClick={() => onRequestTransferOwnership(selectedSuccessor)}
            >
              Transfer ownership...
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
