"use client";

import Link from "next/link";
import { useState } from "react";
import { OrgDomainsPanel } from "@/components/team/OrgDomainsPanel";
import { OrgPolicyPanel } from "@/components/team/OrgPolicyPanel";
import { OrgStoragePanel } from "@/components/team/OrgStoragePanel";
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
      <section className="rounded-lg border border-border bg-surface p-6">
        <p className="font-mono text-xs tracking-widest text-accent uppercase">
          Organizations &amp; RBAC
        </p>
        <h1 className="mt-1 text-xl font-semibold text-zinc-50 sm:text-2xl">
          Zero-Knowledge Teams &amp; Key Rosters
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-zinc-400">
          Create teams with role-based access control and branded Team Dropboxes.
          External uploaders wrap each submission independently to every active
          member&apos;s X25519 public key right inside the browser.
        </p>
      </section>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-md border border-danger/40 bg-danger/10 p-3.5 text-xs text-rose-200"
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="rounded-md border border-accent/40 bg-accent/10 p-3.5 text-xs text-emerald-200"
        >
          {statusMessage}
        </div>
      )}

      {pendingInvites.length > 0 && (
        <section className="rounded-lg border border-accent/40 bg-surface p-6">
          <p className="font-mono text-xs tracking-widest text-accent uppercase">
            Pending Invitations ({pendingInvites.length})
          </p>
          <div className="mt-4 divide-y divide-border rounded-md border border-border bg-canvas">
            {pendingInvites.map((invite) => (
              <div
                key={invite.memberId}
                className="flex flex-wrap items-center justify-between gap-4 px-4 py-3"
              >
                <div>
                  <p className="text-sm font-medium text-zinc-100">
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
                  <button
                    type="button"
                    disabled={busyActionId === invite.memberId}
                    onClick={() => handleRespondInvite(invite, "accept")}
                    className="rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                  >
                    Accept Invite
                  </button>
                  <button
                    type="button"
                    disabled={busyActionId === invite.memberId}
                    onClick={() => handleRespondInvite(invite, "decline")}
                    className="rounded border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs font-medium text-danger hover:bg-danger/20 disabled:opacity-40"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="rounded-lg border border-border bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Create Organization
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Team tier supports up to 10 active/pending seats per organization.
            </p>
          </div>
          {planTier !== "team" && (
            <Link
              href="/app/billing"
              className="rounded-md bg-accent px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
            >
              Upgrade to Team
            </Link>
          )}
        </div>

        {planTier === "team" ? (
          <form
            onSubmit={handleCreateOrg}
            className="mt-4 grid gap-4 sm:grid-cols-3"
          >
            <div>
              <label
                htmlFor="org-name-input"
                className="block font-mono text-xs text-muted uppercase"
              >
                Organization Name
              </label>
              <input
                id="org-name-input"
                type="text"
                required
                minLength={2}
                maxLength={MAX_ORG_NAME_LENGTH}
                value={orgNameInput}
                onChange={(e) => setOrgNameInput(e.target.value)}
                placeholder="e.g., Pineforge Legal LLP"
                className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="org-slug-input"
                className="block font-mono text-xs text-muted uppercase"
              >
                URL Slug (Optional)
              </label>
              <input
                id="org-slug-input"
                type="text"
                maxLength={48}
                value={orgSlugInput}
                onChange={(e) => setOrgSlugInput(e.target.value)}
                placeholder="pineforge-legal"
                className="mt-1.5 w-full rounded-md border border-border bg-canvas px-3 py-2 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
              />
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={isCreatingOrg || orgNameInput.trim().length < 2}
                className="w-full rounded-md bg-accent px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {isCreatingOrg ? "Creating..." : "Create Team Org"}
              </button>
            </div>
          </form>
        ) : (
          <div className="mt-4 rounded-md border border-warning/40 bg-warning/10 p-4 text-xs text-amber-200">
            Creating new organizations and Team Dropboxes requires the{" "}
            <strong className="font-semibold">Team</strong> plan (10 seats,
            10 GiB transfers). You can still accept invitations to join an
            existing Team organization above.
          </div>
        )}
      </section>

      <section className="space-y-6">
        {organizations.length === 0 ? (
          <div className="rounded-lg border border-border bg-surface p-8 text-center font-mono text-xs text-muted">
            You do not belong to any active organizations yet.
          </div>
        ) : (
          organizations.map((org) => {
            const canManage =
              org.myRole === "owner" || org.myRole === "admin";
            const activeOwnerCount = org.members.filter(
              (m) => m.role === "owner" && m.status === "active",
            ).length;
            const draft = getBrandingDraft(org);

            return (
              <article
                key={org.id}
                className="space-y-6 rounded-lg border border-border bg-surface p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-semibold text-zinc-50">
                        {org.name}
                      </h2>
                      <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 font-mono text-[11px] text-accent uppercase">
                        {org.myRole}
                      </span>
                      <span className="rounded border border-border bg-canvas px-2 py-0.5 font-mono text-[11px] text-muted">
                        /{org.slug}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-muted">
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
                    <div className="flex items-center justify-between font-mono text-xs text-muted">
                      <span>Seats</span>
                      <span>
                        {org.usedSeats} / {org.seatAllowance}
                      </span>
                    </div>
                    <progress
                      value={org.usedSeats}
                      max={Math.max(1, org.seatAllowance)}
                      aria-label={`${org.name} seat usage`}
                      className="gw-progress mt-1.5 block"
                    />
                  </div>
                </div>

                {canManage && (
                  <form
                    onSubmit={(e) => handleInviteMember(org, e)}
                    className="grid gap-3 rounded-md border border-border bg-canvas p-4 sm:grid-cols-4"
                  >
                    <div className="sm:col-span-2">
                      <label
                        htmlFor={`invite-email-${org.id}`}
                        className="block font-mono text-[11px] text-muted uppercase"
                      >
                        Invite Gateward User by Email
                      </label>
                      <input
                        id={`invite-email-${org.id}`}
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
                        className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`invite-role-${org.id}`}
                        className="block font-mono text-[11px] text-muted uppercase"
                      >
                        Role
                      </label>
                      <select
                        id={`invite-role-${org.id}`}
                        value={inviteRoleByOrg[org.id] ?? "member"}
                        onChange={(e) =>
                          setInviteRoleByOrg((prev) => ({
                            ...prev,
                            [org.id]:
                              e.target.value === "admin" ? "admin" : "member",
                          }))
                        }
                        className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                      >
                        <option value="member">Member (Decrypt drops)</option>
                        <option value="admin">Admin (Manage team &amp; brand)</option>
                      </select>
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={
                          busyActionId === `invite-${org.id}` ||
                          org.usedSeats >= org.seatAllowance
                        }
                        className="w-full rounded bg-accent px-3 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-40"
                      >
                        {busyActionId === `invite-${org.id}`
                          ? "Inviting..."
                          : "Send Invite"}
                      </button>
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
                              <span className="font-mono text-zinc-100">
                                {member.email}
                              </span>
                              {member.userId === currentUserId && (
                                <span className="rounded border border-border px-1.5 py-0.5 font-mono text-[10px] text-muted">
                                  YOU
                                </span>
                              )}
                              <span
                                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${
                                  member.status === "active"
                                    ? "border-accent/40 bg-accent/10 text-accent"
                                    : member.status === "pending"
                                      ? "border-warning/40 bg-warning/10 text-warning"
                                      : "border-danger/40 bg-danger/10 text-danger"
                                }`}
                              >
                                {member.status}
                              </span>
                            </div>
                            <p className="font-mono text-[11px] text-muted">
                              Role: {member.role}
                            </p>
                          </div>

                          {canEditMember && (
                            <div className="flex items-center gap-2">
                              <select
                                aria-label={`Role for ${member.email}`}
                                disabled={busyActionId === member.id}
                                value={member.role}
                                onChange={(e) =>
                                  handleUpdateMember(org, member, {
                                    role: e.target.value as OrgRole,
                                  })
                                }
                                className="rounded border border-border bg-surface px-2.5 py-1 font-mono text-xs text-zinc-100 focus:border-accent focus:outline-none"
                              >
                                <option value="member">member</option>
                                <option value="admin">admin</option>
                                {org.myRole === "owner" && (
                                  <option value="owner">owner</option>
                                )}
                              </select>
                              <button
                                type="button"
                                disabled={busyActionId === member.id}
                                onClick={() =>
                                  handleUpdateMember(org, member, {
                                    status: "revoked",
                                  })
                                }
                                className="rounded border border-danger/40 bg-danger/10 px-2.5 py-1 text-xs font-medium text-danger hover:bg-danger/20 disabled:opacity-40"
                              >
                                Revoke
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {canManage && (
                  <form
                    onSubmit={(e) => handleSaveOrgBranding(org, e)}
                    className="space-y-4 rounded-md border border-border bg-canvas p-4"
                  >
                    <div>
                      <h3 className="font-mono text-xs tracking-wider text-muted uppercase">
                        Team Portal Branding (Used on Team /u/[id] Pages)
                      </h3>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-3">
                      <div>
                        <label
                          htmlFor={`brand-name-${org.id}`}
                          className="block font-mono text-[11px] text-muted uppercase"
                        >
                          Portal Display Name
                        </label>
                        <input
                          id={`brand-name-${org.id}`}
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
                          className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 text-xs text-zinc-100 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`brand-hex-${org.id}`}
                          className="block font-mono text-[11px] text-muted uppercase"
                        >
                          Accent Hex (#RRGGBB)
                        </label>
                        <input
                          id={`brand-hex-${org.id}`}
                          type="text"
                          maxLength={7}
                          placeholder="#0F766E"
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
                          className="mt-1 w-full rounded border border-border bg-surface px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-accent focus:outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`brand-logo-${org.id}`}
                          className="block font-mono text-[11px] text-muted uppercase"
                        >
                          Logo (PNG/JPEG/WebP &le; 128 KiB)
                        </label>
                        <div className="mt-1 flex items-center gap-2">
                          <input
                            id={`brand-logo-${org.id}`}
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            onChange={(e) => handleLogoUpload(org, e)}
                            className="w-full text-[11px] text-zinc-300 file:mr-2 file:rounded file:border file:border-border file:bg-elevated file:px-2 file:py-1 file:text-[11px] file:text-zinc-200"
                          />
                          {draft.logoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setBrandingDraftByOrg((prev) => ({
                                  ...prev,
                                  [org.id]: { ...draft, logoUrl: null },
                                }))
                              }
                              className="shrink-0 rounded border border-border px-2 py-1 text-[11px] text-muted hover:text-zinc-100"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] text-muted">
                        {draft.logoUrl ? "Custom raster logo attached" : "Default Gateward mark"}
                      </span>
                      <button
                        type="submit"
                        disabled={busyActionId === `brand-${org.id}`}
                        className="rounded border border-accent/50 bg-accent/15 px-3.5 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-40"
                      >
                        {busyActionId === `brand-${org.id}`
                          ? "Saving..."
                          : "Save Org Branding"}
                      </button>
                    </div>
                  </form>
                )}

                <OrgPolicyPanel
                  organizationId={org.id}
                  canEdit={org.myRole === "owner" || org.myRole === "admin"}
                />

                <OrgStoragePanel
                  organizationId={org.id}
                  canEdit={org.myRole === "owner" || org.myRole === "admin"}
                />

                <OrgDomainsPanel
                  organizationId={org.id}
                  canEdit={org.myRole === "owner" || org.myRole === "admin"}
                />
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
