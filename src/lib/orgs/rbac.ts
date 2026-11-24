import type { OrgMemberStatus, OrgRole } from "@/lib/orgs/validation";

export function canManageMembers(role: OrgRole): boolean {
  return role === "owner" || role === "admin";
}

export function canManageBranding(role: OrgRole): boolean {
  return role === "owner" || role === "admin";
}

export function canManageTeamDropbox(role: OrgRole): boolean {
  return role === "owner" || role === "admin";
}

export type MemberMutationDecision =
  | { ok: true }
  | { ok: false; status: 403 | 409; error: string };

/**
 * Validates an organization role change or revocation against RBAC hierarchy
 * and sole-owner protection rules.
 */
export function validateMemberMutation(params: {
  actorRole: OrgRole;
  targetCurrentRole: OrgRole;
  targetCurrentStatus: OrgMemberStatus;
  nextRole?: OrgRole;
  nextStatus?: "revoked";
  activeOwnerCount: number;
}): MemberMutationDecision {
  const {
    actorRole,
    targetCurrentRole,
    targetCurrentStatus,
    nextRole,
    nextStatus,
    activeOwnerCount,
  } = params;

  if (!canManageMembers(actorRole)) {
    return {
      ok: false,
      status: 403,
      error: "Only organization owners or admins can manage members.",
    };
  }

  if (actorRole === "admin") {
    if (targetCurrentRole === "owner") {
      return {
        ok: false,
        status: 403,
        error: "Admins cannot modify or revoke an organization owner.",
      };
    }
    if (nextRole === "owner") {
      return {
        ok: false,
        status: 403,
        error: "Admins cannot promote members to owner.",
      };
    }
  }

  const isTargetActiveOwner =
    targetCurrentRole === "owner" && targetCurrentStatus === "active";
  const demotingOwner =
    nextRole !== undefined && nextRole !== "owner" && isTargetActiveOwner;
  const revokingOwner = nextStatus === "revoked" && isTargetActiveOwner;

  if ((demotingOwner || revokingOwner) && activeOwnerCount <= 1) {
    return {
      ok: false,
      status: 409,
      error: "Cannot demote or revoke the sole active owner of an organization.",
    };
  }

  return { ok: true };
}
