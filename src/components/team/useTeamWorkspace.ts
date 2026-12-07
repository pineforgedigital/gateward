"use client";

import { useState } from "react";
import type {
  OrganizationSummary,
  OrgMemberItem,
  OrgPendingEmailInviteItem,
  OrgRole,
  PendingOrgInviteItem,
} from "@/lib/orgs/validation";
import {
  MAX_BRAND_LOGO_BYTES,
  sanitizeBrandAccentHex,
  validateBrandLogoDataUri,
} from "@/lib/settings/branding";

export interface BrandingDraft {
  name: string;
  accentHex: string;
  logoUrl: string | null;
}

export interface ConfirmTransferTarget {
  org: OrganizationSummary;
  member: OrgMemberItem;
}

export function useTeamWorkspace(
  initialOrganizations: OrganizationSummary[],
  initialPendingInvites: PendingOrgInviteItem[],
) {
  const [organizations, setOrganizations] =
    useState<OrganizationSummary[]>(initialOrganizations);
  const [pendingInvites, setPendingInvites] = useState<PendingOrgInviteItem[]>(
    initialPendingInvites,
  );

  const [orgNameInput, setOrgNameInput] = useState("");
  const [orgSlugInput, setOrgSlugInput] = useState("");
  const [isCreatingOrg, setIsCreatingOrg] = useState(false);

  const [inviteEmailByOrg, setInviteEmailByOrg] = useState<
    Record<string, string>
  >({});
  const [inviteRoleByOrg, setInviteRoleByOrg] = useState<
    Record<string, "admin" | "member">
  >({});
  const [brandingDraftByOrg, setBrandingDraftByOrg] = useState<
    Record<string, BrandingDraft>
  >({});

  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [transferTargetByOrg, setTransferTargetByOrg] = useState<
    Record<string, string>
  >({});
  const [confirmTransferModal, setConfirmTransferModal] =
    useState<ConfirmTransferTarget | null>(null);
  const [confirmRevokeModal, setConfirmRevokeModal] =
    useState<ConfirmTransferTarget | null>(null);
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
        email_invite?: OrgPendingEmailInviteItem;
      } | null;
      if (!res.ok || (!data?.member && !data?.email_invite)) {
        throw new Error(
          data?.message ?? data?.error ?? "Failed to invite teammate.",
        );
      }

      const invitedAddress =
        data.member?.email ?? data.email_invite?.email ?? email;
      setInviteEmailByOrg((prev) => ({ ...prev, [org.id]: "" }));
      await refreshWorkspace();
      setStatusMessage(
        data.email_invite
          ? `Signup invitation sent to ${invitedAddress}. They will join automatically after creating their account.`
          : `Invitation sent to ${invitedAddress}.`,
      );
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
      setConfirmRevokeModal(null);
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

  async function handleRevokeEmailInvite(
    org: OrganizationSummary,
    invite: OrgPendingEmailInviteItem,
  ) {
    setBusyActionId(`revoke-invite-${invite.id}`);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/orgs/${org.id}/invites/${invite.id}`, {
        method: "DELETE",
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(data?.error ?? "Failed to revoke invitation.");
      }
      await refreshWorkspace();
      setStatusMessage(`Revoked signup invitation for ${invite.email}.`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to revoke invitation.",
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

  function getBrandingDraft(org: OrganizationSummary): BrandingDraft {
    return (
      brandingDraftByOrg[org.id] ?? {
        name: org.name,
        accentHex: org.brandAccentHex ?? "",
        logoUrl: org.brandLogoUrl,
      }
    );
  }

  function updateBrandingDraft(
    org: OrganizationSummary,
    patch: Partial<BrandingDraft>,
  ) {
    const current = getBrandingDraft(org);
    setBrandingDraftByOrg((prev) => ({
      ...prev,
      [org.id]: { ...current, ...patch },
    }));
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

    updateBrandingDraft(org, { logoUrl: dataUri });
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

  function patchOrganization(
    orgId: string,
    patch: Partial<OrganizationSummary>,
  ) {
    setOrganizations((prev) =>
      prev.map((item) => (item.id === orgId ? { ...item, ...patch } : item)),
    );
  }

  return {
    organizations,
    pendingInvites,
    orgNameInput,
    setOrgNameInput,
    orgSlugInput,
    setOrgSlugInput,
    isCreatingOrg,
    inviteEmailByOrg,
    setInviteEmailByOrg,
    inviteRoleByOrg,
    setInviteRoleByOrg,
    busyActionId,
    transferTargetByOrg,
    setTransferTargetByOrg,
    confirmTransferModal,
    setConfirmTransferModal,
    confirmRevokeModal,
    setConfirmRevokeModal,
    errorMessage,
    setErrorMessage,
    statusMessage,
    setStatusMessage,
    handleCreateOrg,
    handleRespondInvite,
    handleInviteMember,
    handleUpdateMember,
    handleRevokeEmailInvite,
    handleTransferOwnership,
    getBrandingDraft,
    updateBrandingDraft,
    handleLogoUpload,
    handleSaveOrgBranding,
    patchOrganization,
  };
}
