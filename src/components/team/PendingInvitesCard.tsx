"use client";

import { Button, Card, CardContent, CardHeader } from "@/components/ui";
import type { PendingOrgInviteItem } from "@/lib/orgs/validation";

interface PendingInvitesCardProps {
  pendingInvites: readonly PendingOrgInviteItem[];
  busyActionId: string | null;
  onRespond: (invite: PendingOrgInviteItem, action: "accept" | "decline") => void;
}

export function PendingInvitesCard({
  pendingInvites,
  busyActionId,
  onRespond,
}: PendingInvitesCardProps) {
  if (pendingInvites.length === 0) {
    return null;
  }

  return (
    <Card className="border-accent/40">
      <CardHeader>
        <p className="text-xs font-medium text-accent">
          Pending invitations ({pendingInvites.length})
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
                onClick={() => onRespond(invite, "accept")}
              >
                Accept Invite
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busyActionId === invite.memberId}
                onClick={() => onRespond(invite, "decline")}
              >
                Decline
              </Button>
            </div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
