"use client";

import Link from "next/link";
import { useState } from "react";
import { CreateOrgCard } from "@/components/team/CreateOrgCard";
import { OrgDomainsPanel } from "@/components/team/OrgDomainsPanel";
import { OrgMembersTab } from "@/components/team/OrgMembersTab";
import { OrgPolicyPanel } from "@/components/team/OrgPolicyPanel";
import { OrgPortalPanel } from "@/components/team/OrgPortalPanel";
import { OrgStoragePanel } from "@/components/team/OrgStoragePanel";
import { PendingInvitesCard } from "@/components/team/PendingInvitesCard";
import { useTeamWorkspace } from "@/components/team/useTeamWorkspace";
import {
  AlertBanner,
  Badge,
  BuildingIcon,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Modal,
  PageGuide,
  PlusIcon,
  ProgressBar,
  SectionHeader,
  Tabs,
  type TabItem,
} from "@/components/ui";
import type { PlanTier } from "@/lib/entitlements/plans";
import type {
  OrganizationSummary,
  PendingOrgInviteItem,
} from "@/lib/orgs/validation";

interface TeamConsoleProps {
  initialOrganizations: OrganizationSummary[];
  initialPendingInvites: PendingOrgInviteItem[];
  planTier: PlanTier;
  currentUserId: string;
  showPublicPricing?: boolean;
}

export function TeamConsole({
  initialOrganizations,
  initialPendingInvites,
  planTier,
  currentUserId,
  showPublicPricing = false,
}: TeamConsoleProps) {
  const team = useTeamWorkspace(initialOrganizations, initialPendingInvites);
  const [showCreateOrg, setShowCreateOrg] = useState(
    () => initialOrganizations.length === 0,
  );

  return (
    <div className="space-y-8">
      <SectionHeader
        as="h1"
        eyebrow="Organizations & Access"
        title="Team & Roles"
        description="Share File Requests, Client Folders, firm branding, and security rules across your staff. Clients encrypt uploads directly in their browser so every active teammate can unlock them."
        actions={
          <Button
            type="button"
            variant={showCreateOrg ? "secondary" : "primary"}
            size="sm"
            onClick={() => setShowCreateOrg((prev) => !prev)}
            leftIcon={
              showCreateOrg ? undefined : <PlusIcon className="h-3.5 w-3.5" />
            }
          >
            {showCreateOrg ? "Hide form" : "New Organization"}
          </Button>
        }
      />

      <PageGuide
        storageKey="team"
        defaultOpen={team.organizations.length === 0}
        summary="Create a Team to collaborate with staff using shared File Requests, firm-wide security rules, custom branding, and your own web address."
        steps={[
          {
            title: "Create your team",
            detail: "Pick a firm name and URL slug for your shared workspace.",
          },
          {
            title: "Invite teammates",
            detail: "Assign Owner, Admin, or Member roles so staff can open shared uploads.",
          },
          {
            title: "Set firm defaults",
            detail: "Require MFA or passcodes, add your logo, or connect a custom web address.",
          },
        ]}
        compareNote="Want to use your own upload link domain like upload.yourfirm.com? Open the Custom Domains tab inside your team."
      />

      {team.errorMessage && (
        <AlertBanner
          variant="danger"
          onDismiss={() => team.setErrorMessage(null)}
        >
          {team.errorMessage}
        </AlertBanner>
      )}

      {team.statusMessage && (
        <AlertBanner
          variant="success"
          onDismiss={() => team.setStatusMessage(null)}
        >
          {team.statusMessage}
        </AlertBanner>
      )}

      <PendingInvitesCard
        pendingInvites={team.pendingInvites}
        busyActionId={team.busyActionId}
        onRespond={(invite, action) =>
          void team.handleRespondInvite(invite, action)
        }
      />

      {showCreateOrg && (
        <div className="gw-animate-panel">
          <CreateOrgCard
            planTier={planTier}
            showPublicPricing={showPublicPricing}
            orgNameInput={team.orgNameInput}
            onOrgNameChange={team.setOrgNameInput}
            orgSlugInput={team.orgSlugInput}
            onOrgSlugChange={team.setOrgSlugInput}
            isCreatingOrg={team.isCreatingOrg}
            onSubmit={(e) => void team.handleCreateOrg(e)}
          />
        </div>
      )}

      <section className="space-y-6">
        {team.organizations.length === 0 ? (
          <EmptyState
            icon={<BuildingIcon className="h-5 w-5" />}
            title="You do not belong to any active organizations yet"
            description="Create a Team organization above or accept a pending team invitation."
          />
        ) : (
          team.organizations.map((org) => {
            const canManage =
              org.myRole === "owner" || org.myRole === "admin";
            const draft = team.getBrandingDraft(org);

            const orgTabs: TabItem[] = [
              {
                id: "members",
                label: "Members & Roles",
                badge: (
                  <Badge variant="neutral" size="sm">
                    {org.members.length}
                  </Badge>
                ),
                content: (
                  <OrgMembersTab
                    org={org}
                    currentUserId={currentUserId}
                    canManage={canManage}
                    inviteEmail={team.inviteEmailByOrg[org.id] ?? ""}
                    onInviteEmailChange={(val) =>
                      team.setInviteEmailByOrg((prev) => ({
                        ...prev,
                        [org.id]: val,
                      }))
                    }
                    inviteRole={team.inviteRoleByOrg[org.id] ?? "member"}
                    onInviteRoleChange={(role) =>
                      team.setInviteRoleByOrg((prev) => ({
                        ...prev,
                        [org.id]: role,
                      }))
                    }
                    busyActionId={team.busyActionId}
                    draft={draft}
                    onUpdateDraft={(patch) =>
                      team.updateBrandingDraft(org, patch)
                    }
                    transferTargetId={team.transferTargetByOrg[org.id]}
                    onTransferTargetChange={(memberId) =>
                      team.setTransferTargetByOrg((prev) => ({
                        ...prev,
                        [org.id]: memberId,
                      }))
                    }
                    onInviteMember={(e) => void team.handleInviteMember(org, e)}
                    onUpdateMember={(member, payload) =>
                      void team.handleUpdateMember(org, member, payload)
                    }
                    onRequestRevokeMember={(member) =>
                      team.setConfirmRevokeModal({ org, member })
                    }
                    onRevokeEmailInvite={(invite) =>
                      void team.handleRevokeEmailInvite(org, invite)
                    }
                    onLogoUpload={(e) => void team.handleLogoUpload(org, e)}
                    onSaveBranding={(e) =>
                      void team.handleSaveOrgBranding(org, e)
                    }
                    onRequestTransferOwnership={(member) =>
                      team.setConfirmTransferModal({ org, member })
                    }
                  />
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
                label: "Custom Storage",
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
                    onSaved={(patch) => team.patchOrganization(org.id, patch)}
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
                    <p className="text-xs text-muted">
                      <span className="tabular-nums">{org.activeMemberCount}</span>{" "}
                      team {org.activeMemberCount === 1 ? "member" : "members"} active ·{" "}
                      <Link
                        href="/app/dropboxes"
                        className="text-accent underline-offset-2 hover:underline"
                      >
                        Manage Team File Requests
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
                    wrap
                  />
                </CardContent>
              </Card>
            );
          })
        )}
      </section>

      <Modal
        isOpen={team.confirmTransferModal !== null}
        onClose={() => {
          if (!team.busyActionId) team.setConfirmTransferModal(null);
        }}
        eyebrow="Organization Ownership"
        title={
          team.confirmTransferModal
            ? `Transfer ownership of ${team.confirmTransferModal.org.name}`
            : "Transfer ownership"
        }
        description="This immediately promotes the selected member to Owner and changes your role to Admin."
        preventClose={team.busyActionId !== null}
        footer={
          team.confirmTransferModal ? (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={team.busyActionId !== null}
                onClick={() => team.setConfirmTransferModal(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={
                  team.busyActionId ===
                  `transfer-${team.confirmTransferModal.org.id}`
                }
                onClick={() => {
                  if (!team.confirmTransferModal) return;
                  void team.handleTransferOwnership(
                    team.confirmTransferModal.org,
                    team.confirmTransferModal.member,
                  );
                }}
              >
                Confirm ownership transfer
              </Button>
            </div>
          ) : undefined
        }
      >
        {team.confirmTransferModal && (
          <p className="text-sm leading-relaxed text-fg-secondary">
            New owner:{" "}
            <strong className="text-fg">
              {team.confirmTransferModal.member.email}
            </strong>
            . Your encrypted Team File Requests and key access remain active, and
            you will be able to delete your own account afterward if desired.
          </p>
        )}
      </Modal>

      <Modal
        isOpen={team.confirmRevokeModal !== null}
        onClose={() => {
          if (!team.busyActionId) team.setConfirmRevokeModal(null);
        }}
        eyebrow="Member Offboarding"
        title={
          team.confirmRevokeModal
            ? `Revoke access for ${team.confirmRevokeModal.member.email}`
            : "Revoke member access"
        }
        description="This immediately removes the teammate from this organization and excludes their key from all future uploads."
        preventClose={team.busyActionId !== null}
        footer={
          team.confirmRevokeModal ? (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={team.busyActionId !== null}
                onClick={() => team.setConfirmRevokeModal(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                loading={
                  team.busyActionId === team.confirmRevokeModal.member.id
                }
                onClick={() => {
                  if (!team.confirmRevokeModal) return;
                  void team.handleUpdateMember(
                    team.confirmRevokeModal.org,
                    team.confirmRevokeModal.member,
                    { status: "revoked" },
                  );
                }}
              >
                Confirm revocation
              </Button>
            </div>
          ) : undefined
        }
      >
        {team.confirmRevokeModal && (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-fg-secondary">
              <strong className="text-fg">
                {team.confirmRevokeModal.member.email}
              </strong>{" "}
              ({team.confirmRevokeModal.member.role}) will lose team access right
              away. Any new submissions on your{" "}
              {team.confirmRevokeModal.org.activeTeamDropboxCount ?? 0} active
              Team File Requests will no longer be able to unlock future client
              uploads.
            </p>
            {team.confirmRevokeModal.org.quorumDropboxMaxThreshold != null &&
              team.confirmRevokeModal.member.status === "active" &&
              team.confirmRevokeModal.org.activeMemberCount - 1 <
                team.confirmRevokeModal.org.quorumDropboxMaxThreshold && (
                <AlertBanner variant="warning" title="Multi-person approval impact">
                  Revoking this member reduces active teammates to{" "}
                  {Math.max(
                    0,
                    team.confirmRevokeModal.org.activeMemberCount - 1,
                  )}
                  , which is below your multi-person approval requirement of{" "}
                  {team.confirmRevokeModal.org.quorumDropboxMaxThreshold}.
                  Those File Requests will pause new uploads until another
                  active teammate joins.
                </AlertBanner>
              )}
          </div>
        )}
      </Modal>
    </div>
  );
}
