"use client";

import Link from "next/link";
import { useState } from "react";
import { OrgDomainsPanel } from "@/components/team/OrgDomainsPanel";
import { OrgPolicyPanel } from "@/components/team/OrgPolicyPanel";
import { OrgPortalPanel } from "@/components/team/OrgPortalPanel";
import { OrgStoragePanel } from "@/components/team/OrgStoragePanel";
import {
  AlertBanner,
  Badge,
  BuildingIcon,
  Button,
  buttonStyles,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
  Modal,
  ProgressBar,
  SectionHeader,
  Select,
  StatusBadge,
  Tabs,
  type TabItem,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type {
  OrganizationSummary,
  OrgMemberItem,
  OrgRole,
  PendingOrgInviteItem,
} from "@/lib/orgs/validation";
import {
  MAX_BRAND_LOGO_BYTES,
  MAX_ORG_NAME_LENGTH,
  sanitizeBrandAccentHex,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

interface TeamConsoleProps {
  initialOrganizations: OrganizationSummary[];
  initialPendingInvites: PendingOrgInviteItem[];
  planTier: PlanTier;
  currentUserId: string;
}

export function TeamConsole({
  initialOrganizations,
  initialPendingInvites,
  planTier,
  currentUserId,
}: TeamConsoleProps) {
  const [organizations, setOrganizations] =
    useState<OrganizationSummary[]>(initialOrganizations);
  const [pendingInvites, setPendingInvites] = useState<PendingOrgInviteItem[]>(
    initialPendingInvites,
  );

  // Create organization form
  const [orgNameInput, setOrgNameInput] = useState("");
  const [orgSlugInput, setOrgSlugInput] = useState("");
  const [isCreatingOrg, setIsCreatingOrg] = useState(false);

  // Per-org invite inputs & branding state
  const [inviteEmailByOrg, setInviteEmailByOrg] = useState<
    Record<string, string>
  >({});
  const [inviteRoleByOrg, setInviteRoleByOrg] = useState<
    Record<string, "admin" | "member">
  >({});
  const [brandingDraftByOrg, setBrandingDraftByOrg] = useState<
    Record<
      string,
      { name: string; accentHex: string; logoUrl: string | null }
    >
  >({});

  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [transferTargetByOrg, setTransferTargetByOrg] = useState<
    Record<string, string>
  >({});
  const [confirmTransferModal, setConfirmTransferModal] = useState<{
    org: OrganizationSummary;
    member: OrgMemberItem;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function refreshWorkspace() {
    const res = await fetch("/api/orgs", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as {
      organizations: OrganizationSummary[];
      pending_invites: PendingOrgInviteItem[];
    };
    setOrganizations(data.organizations);
    setPendingInvites(data.pending_invites);
  }

  async function handleCreateOrg(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!orgNameInput.trim() || isCreatingOrg) return;

    setIsCreatingOrg(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch("/api/orgs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: orgNameInput.trim(),
          ...(orgSlugInput.trim() ? { slug: orgSlugInput.trim() } : {}),
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        organization?: OrganizationSummary;
      } | null;

      if (!res.ok || !data?.organization) {
        throw new Error(
          data?.message ?? data?.error ?? "Failed to create organization.",
        );
      }

      setOrganizations((prev) => [data.organization!, ...prev]);
      setOrgNameInput("");
      setOrgSlugInput("");
      setStatusMessage(
        `Organization "${data.organization.name}" created cleanly.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to create organization.",
      );
    } finally {
      setIsCreatingOrg(false);
    }
  }

  async function handleRespondInvite(
    invite: PendingOrgInviteItem,
    action: "accept" | "decline",
  ) {
    setBusyActionId(invite.memberId);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(
        `/api/orgs/${invite.organizationId}/members/${invite.memberId}/${action}`,
        { method: "POST" },
      );
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? `Failed to ${action} invitation.`);
      }
      await refreshWorkspace();
      setStatusMessage(
        action === "accept"
          ? `Joined ${invite.organizationName}. External team dropboxes now wrap payloads to your X25519 key.`
          : `Declined invitation to ${invite.organizationName}.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to update invitation.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleInviteMember(
    org: OrganizationSummary,
    e: React.FormEvent<HTMLFormElement>,
  ) {
    e.preventDefault();
    const email = (inviteEmailByOrg[org.id] ?? "").trim();
    const role = inviteRoleByOrg[org.id] ?? "member";
    if (!email) return;

    setBusyActionId(`invite-${org.id}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/orgs/${org.id}/members`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, role }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
        member?: OrgMemberItem;
      } | null;
      if (!res.ok || !data?.member) {
        throw new Error(
          data?.message ?? data?.error ?? "Failed to invite teammate.",
        );
      }

      setInviteEmailByOrg((prev) => ({ ...prev, [org.id]: "" }));
      await refreshWorkspace();
      setStatusMessage(`Invitation sent to ${data.member.email}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to invite teammate.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleUpdateMember(
    org: OrganizationSummary,
    member: OrgMemberItem,
    payload: { role?: OrgRole; status?: "revoked" },
  ) {
    setBusyActionId(member.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/orgs/${org.id}/members/${member.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        member?: OrgMemberItem;
      } | null;
      if (!res.ok || !data?.member) {
        throw new Error(data?.error ?? "Failed to update member.");
      }
      await refreshWorkspace();
      setStatusMessage(
        payload.status === "revoked"
          ? `Revoked access for ${member.email}.`
          : `Updated ${member.email} to ${data.member.role}.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to update member.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  async function handleTransferOwnership(
    org: OrganizationSummary,
    targetMember: OrgMemberItem,
  ) {
    setBusyActionId(`transfer-${org.id}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/orgs/${org.id}/transfer-ownership`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target_member_id: targetMember.id }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error ?? "Failed to transfer ownership.");
      }
      setConfirmTransferModal(null);
      await refreshWorkspace();
      setStatusMessage(
        `Transferred organization ownership of ${org.name} to ${targetMember.email}. Your role is now admin.`,
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to transfer ownership.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  function getBrandingDraft(org: OrganizationSummary) {
    return (
      brandingDraftByOrg[org.id] ?? {
        name: org.name,
        accentHex: org.brandAccentHex ?? "",
        logoUrl: org.brandLogoUrl,
      }
    );
  }

  async function handleLogoUpload(
    org: OrganizationSummary,
    e: React.ChangeEvent<HTMLInputElement>,
  ) {
    setErrorMessage(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (
      file.type !== "image/png" &&
      file.type !== "image/jpeg" &&
      file.type !== "image/webp"
    ) {
      setErrorMessage("Org logo must be a PNG, JPEG, or WebP raster image.");
      return;
    }
    if (file.size > MAX_BRAND_LOGO_BYTES) {
      setErrorMessage(
        `Org logo exceeds the ${MAX_BRAND_LOGO_BYTES / 1024} KiB limit.`,
      );
      return;
    }

    const dataUri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === "string"
          ? resolve(reader.result)
          : reject(new Error("Read failed."));
      reader.onerror = () => reject(new Error("Read failed."));
      reader.readAsDataURL(file);
    }).catch(() => null);

    if (!dataUri) {
      setErrorMessage("Could not read selected logo file.");
      return;
    }
    const check = validateBrandLogoDataUri(dataUri);
    if (!check.ok) {
      setErrorMessage(check.error);
      return;
    }

    const current = getBrandingDraft(org);
    setBrandingDraftByOrg((prev) => ({
      ...prev,
      [org.id]: { ...current, logoUrl: dataUri },
    }));
  }

  async function handleSaveOrgBranding(
    org: OrganizationSummary,
    e: React.FormEvent<HTMLFormElement>,
  ) {
    e.preventDefault();
    const draft = getBrandingDraft(org);
    const trimmedAccent = draft.accentHex.trim();
    if (trimmedAccent && !sanitizeBrandAccentHex(trimmedAccent)) {
      setErrorMessage("Accent color must use strict #RRGGBB hex format.");
      return;
    }

    setBusyActionId(`brand-${org.id}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/orgs/${org.id}/branding`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: draft.name.trim() || org.name,
          brand_accent_hex: trimmedAccent || null,
          brand_logo_url: draft.logoUrl,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        message?: string;
      } | null;
      if (!res.ok) {
        throw new Error(
          data?.message ?? data?.error ?? "Failed to update org branding.",
        );
      }

      await refreshWorkspace();
      setStatusMessage(`Saved branding for ${draft.name.trim() || org.name}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to update org branding.",
      );
    } finally {
      setBusyActionId(null);
    }
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Organizations & RBAC"
        title="Zero-Knowledge Teams & Key Rosters"
        description="Create teams with role-based access control and branded Team Dropboxes. External uploaders wrap each submission independently to every active member's X25519 public key right inside the browser."
      />

      {errorMessage && (
        <AlertBanner
          variant="danger"
          onDismiss={() => setErrorMessage(null)}
        >
          {errorMessage}
        </AlertBanner>
      )}

      {statusMessage && (
        <AlertBanner
          variant="success"
          onDismiss={() => setStatusMessage(null)}
        >
          {statusMessage}
        </AlertBanner>
      )}

      {pendingInvites.length > 0 && (
        <Card className="border-accent/40">
          <CardHeader>
            <p className="font-mono text-xs tracking-widest text-accent uppercase">
              Pending Invitations ({pendingInvites.length})
            </p>
          </CardHeader>
          <CardContent className="divide-y divide-border rounded-md border border-border bg-canvas p-0">
            {pendingInvites.map((invite) => (
              <div
                key={invite.memberId}
                className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-fg">
                    {invite.organizationName}{" "}
                    <span className="font-mono text-xs text-muted">
                      ({invite.organizationSlug})
                    </span>
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-muted">
                    Role: {invite.role}
                    {invite.invitedByEmail
                      ? ` · Invited by ${invite.invitedByEmail}`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={busyActionId === invite.memberId}
                    onClick={() => void handleRespondInvite(invite, "accept")}
                  >
                    Accept Invite
                  </Button>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    disabled={busyActionId === invite.memberId}
                    onClick={() => void handleRespondInvite(invite, "decline")}
                  >
                    Decline
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <CardTitle>Create Organization</CardTitle>
            <CardDescription>
              Team tier supports up to 10 active/pending seats per organization.
            </CardDescription>
          </div>
          {planTier !== "team" && (
            <Link
              href="/app/billing"
              className={buttonStyles({ variant: "primary", size: "sm" })}
            >
              Upgrade to Team
            </Link>
          )}
        </CardHeader>

        <CardContent>
          {planTier === "team" ? (
            <form
              onSubmit={(e) => void handleCreateOrg(e)}
              className="grid gap-4 sm:grid-cols-3"
            >
              <Input
                id="org-name-input"
                label="Organization Name"
                required
                minLength={2}
                maxLength={MAX_ORG_NAME_LENGTH}
                value={orgNameInput}
                onChange={(e) => setOrgNameInput(e.target.value)}
                placeholder="e.g., Pineforge Legal LLP"
              />

              <Input
                id="org-slug-input"
                label="URL Slug (Optional)"
                maxLength={48}
                monospace
                value={orgSlugInput}
                onChange={(e) => setOrgSlugInput(e.target.value)}
                placeholder="pineforge-legal"
              />

              <div className="flex items-end">
                <Button
                  type="submit"
                  variant="primary"
                  fullWidth
                  loading={isCreatingOrg}
                  disabled={orgNameInput.trim().length < 2}
                >
                  {isCreatingOrg ? "Creating..." : "Create Team Org"}
                </Button>
              </div>
            </form>
          ) : (
            <AlertBanner variant="warning">
              Creating new organizations and Team Dropboxes requires the{" "}
              <strong className="font-semibold text-fg">Team</strong> plan (10
              seats, 10 GiB transfers). You can still accept invitations to
              join an existing Team organization above.
            </AlertBanner>
          )}
        </CardContent>
      </Card>

      <section className="space-y-6">
        {organizations.length === 0 ? (
          <EmptyState
            icon={<BuildingIcon className="h-5 w-5" />}
            title="You do not belong to any active organizations yet"
            description="Create a Team organization above or accept a pending team invitation."
          />
        ) : (
          organizations.map((org) => {
            const canManage =
              org.myRole === "owner" || org.myRole === "admin";
            const activeOwnerCount = org.members.filter(
              (m) => m.role === "owner" && m.status === "active",
            ).length;
            const draft = getBrandingDraft(org);

            const orgTabs: TabItem[] = [
              {
                id: "members",
                label: "Members & RBAC",
                badge: (
                  <Badge variant="neutral" size="sm">
                    {org.members.length}
                  </Badge>
                ),
                content: (
                  <div className="space-y-6">
                    {canManage && (
                      <form
                        onSubmit={(e) => void handleInviteMember(org, e)}
                        className="grid gap-3 rounded-md border border-border bg-canvas p-4 sm:grid-cols-4"
                      >
                        <Input
                          id={`invite-email-${org.id}`}
                          label="Invite Gateward User by Email"
                          type="email"
                          required
                          value={inviteEmailByOrg[org.id] ?? ""}
                          onChange={(e) =>
                            setInviteEmailByOrg((prev) => ({
                              ...prev,
                              [org.id]: e.target.value,
                            }))
                          }
                          placeholder="teammate@company.com"
                          wrapperClassName="sm:col-span-2"
                          className="py-1.5 text-xs"
                        />
                        <Select
                          id={`invite-role-${org.id}`}
                          label="Role"
                          value={inviteRoleByOrg[org.id] ?? "member"}
                          onChange={(e) =>
                            setInviteRoleByOrg((prev) => ({
                              ...prev,
                              [org.id]:
                                e.target.value === "admin" ? "admin" : "member",
                            }))
                          }
                          className="py-1.5 text-xs"
                        >
                          <option value="member">Member (Decrypt drops)</option>
                          <option value="admin">
                            Admin (Manage team &amp; brand)
                          </option>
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
                            {busyActionId === `invite-${org.id}`
                              ? "Inviting..."
                              : "Send Invite"}
                          </Button>
                        </div>
                      </form>
                    )}

                    <div>
                      <h3 className="font-mono text-xs tracking-wider text-muted uppercase">
                        Member Roster ({org.members.length})
                      </h3>
                      <div className="mt-2 divide-y divide-border rounded-md border border-border bg-canvas">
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
                                  <span className="font-mono text-fg">
                                    {member.email}
                                  </span>
                                  {member.userId === currentUserId && (
                                    <Badge variant="neutral" size="sm">
                                      YOU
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
                                      void handleUpdateMember(org, member, {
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
                                  <Button
                                    type="button"
                                    variant="danger"
                                    size="sm"
                                    disabled={busyActionId === member.id}
                                    onClick={() =>
                                      void handleUpdateMember(org, member, {
                                        status: "revoked",
                                      })
                                    }
                                  >
                                    Revoke
                                  </Button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {canManage && (
                      <form
                        onSubmit={(e) => void handleSaveOrgBranding(org, e)}
                        className="space-y-4 rounded-md border border-border bg-canvas p-4"
                      >
                        <h3 className="font-mono text-xs tracking-wider text-muted uppercase">
                          Team Portal Branding (Used on Team /u/[id] Pages)
                        </h3>

                        <div className="grid gap-4 sm:grid-cols-3">
                          <Input
                            id={`brand-name-${org.id}`}
                            label="Portal Display Name"
                            type="text"
                            minLength={2}
                            maxLength={MAX_ORG_NAME_LENGTH}
                            value={draft.name}
                            onChange={(e) =>
                              setBrandingDraftByOrg((prev) => ({
                                ...prev,
                                [org.id]: { ...draft, name: e.target.value },
                              }))
                            }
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
                            onChange={(e) =>
                              setBrandingDraftByOrg((prev) => ({
                                ...prev,
                                [org.id]: {
                                  ...draft,
                                  accentHex: e.target.value,
                                },
                              }))
                            }
                            className="py-1.5 text-xs"
                          />

                          <div className="space-y-1.5">
                            <label
                              htmlFor={`brand-logo-${org.id}`}
                              className="block font-mono text-[11px] font-medium tracking-wider text-muted uppercase"
                            >
                              Logo (PNG/JPEG/WebP &le; 128 KiB)
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                id={`brand-logo-${org.id}`}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                onChange={(e) => void handleLogoUpload(org, e)}
                                className="w-full text-[11px] text-fg-secondary file:mr-2 file:rounded file:border file:border-border file:bg-elevated file:px-2 file:py-1 file:text-[11px] file:text-fg"
                              />
                              {draft.logoUrl && (
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={() =>
                                    setBrandingDraftByOrg((prev) => ({
                                      ...prev,
                                      [org.id]: { ...draft, logoUrl: null },
                                    }))
                                  }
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

                    {org.myRole === "owner" && (() => {
                      const eligibleSuccessors = org.members.filter(
                        (m) =>
                          m.status === "active" && m.userId !== currentUserId,
                      );
                      if (eligibleSuccessors.length === 0) {
                        return null;
                      }
                      const selectedId =
                        transferTargetByOrg[org.id] ?? eligibleSuccessors[0]!.id;
                      const selectedMember =
                        eligibleSuccessors.find((m) => m.id === selectedId) ??
                        eligibleSuccessors[0]!;

                      return (
                        <div className="space-y-3 rounded-lg border border-warning/30 bg-warning-soft/50 p-4">
                          <div>
                            <h3 className="text-sm font-semibold text-fg">
                              Transfer organization ownership
                            </h3>
                            <p className="mt-0.5 text-xs text-fg-secondary">
                              Hand primary ownership to another active teammate.
                              Your role changes to admin and your encrypted key
                              access stays intact.
                            </p>
                          </div>
                          <div className="flex flex-wrap items-end gap-3">
                            <Select
                              id={`transfer-owner-${org.id}`}
                              label="New owner"
                              value={selectedMember.id}
                              onChange={(e) =>
                                setTransferTargetByOrg((prev) => ({
                                  ...prev,
                                  [org.id]: e.target.value,
                                }))
                              }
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
                              onClick={() =>
                                setConfirmTransferModal({
                                  org,
                                  member: selectedMember,
                                })
                              }
                            >
                              Transfer ownership...
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                ),
              },
              {
                id: "policies",
                label: "Security Policies",
                content: (
                  <OrgPolicyPanel
                    organizationId={org.id}
                    canEdit={canManage}
                  />
                ),
              },
              {
                id: "storage",
                label: "BYOS Storage",
                content: (
                  <OrgStoragePanel
                    organizationId={org.id}
                    canEdit={canManage}
                  />
                ),
              },
              {
                id: "domains",
                label: "Custom Domains",
                content: (
                  <OrgDomainsPanel
                    organizationId={org.id}
                    canEdit={canManage}
                  />
                ),
              },
              {
                id: "portal",
                label: "Firm Portal",
                content: (
                  <OrgPortalPanel
                    organization={org}
                    canEdit={canManage}
                    onSaved={(patch) =>
                      setOrganizations((prev) =>
                        prev.map((item) =>
                          item.id === org.id ? { ...item, ...patch } : item,
                        ),
                      )
                    }
                  />
                ),
              },
            ];

            return (
              <Card key={org.id}>
                <CardHeader className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <CardTitle className="text-lg">{org.name}</CardTitle>
                      <Badge variant="accent" size="sm">
                        {org.myRole}
                      </Badge>
                      <Badge variant="neutral" size="sm">
                        /{org.slug}
                      </Badge>
                    </div>
                    <p className="font-mono text-xs text-muted">
                      {org.activeMemberCount} active X25519 keys enrolled ·{" "}
                      <Link
                        href="/app/dropboxes"
                        className="text-accent underline-offset-2 hover:underline"
                      >
                        Manage Team Dropboxes
                      </Link>
                    </p>
                  </div>

                  <div className="w-56">
                    <ProgressBar
                      label="Seats"
                      detail={`${org.usedSeats} / ${org.seatAllowance}`}
                      value={org.usedSeats}
                      max={Math.max(1, org.seatAllowance)}
                    />
                  </div>
                </CardHeader>

                <CardContent className="pt-5">
                  <Tabs
                    items={orgTabs}
                    defaultValue="members"
                    ariaLabel={`${org.name} controls`}
                  />
                </CardContent>
              </Card>
            );
          })
        )}
      </section>

      <Modal
        isOpen={confirmTransferModal !== null}
        onClose={() => {
          if (!busyActionId) setConfirmTransferModal(null);
        }}
        eyebrow="Organization Ownership"
        title={
          confirmTransferModal
            ? `Transfer ownership of ${confirmTransferModal.org.name}`
            : "Transfer ownership"
        }
        description="This immediately promotes the selected member to Owner and changes your role to Admin."
        preventClose={busyActionId !== null}
        footer={
          confirmTransferModal ? (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busyActionId !== null}
                onClick={() => setConfirmTransferModal(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={
                  busyActionId === `transfer-${confirmTransferModal.org.id}`
                }
                onClick={() =>
                  void handleTransferOwnership(
                    confirmTransferModal.org,
                    confirmTransferModal.member,
                  )
                }
              >
                Confirm ownership transfer
              </Button>
            </div>
          ) : undefined
        }
      >
        {confirmTransferModal && (
          <p className="text-sm leading-relaxed text-fg-secondary">
            New owner:{" "}
            <strong className="text-fg">
              {confirmTransferModal.member.email}
            </strong>
            . Your encrypted team dropboxes and key access remain active, and you
            will be able to delete your own account afterward if desired.
          </p>
        )}
      </Modal>
    </div>
  );
}
