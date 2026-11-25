"use client";

import {
  Badge,
  Button,
  Card,
  EmptyState,
  UsersIcon,
} from "@/components/ui";
import type { PendingContactRequestItem } from "@/lib/contacts/validation";

interface PendingInvitesTabProps {
  incomingRequests: PendingContactRequestItem[];
  outgoingRequests: PendingContactRequestItem[];
  busyContactId: string | null;
  onAcceptRequest: (contactId: string) => void;
  onRevokeContact: (contactId: string) => void;
}

export function PendingInvitesTab({
  incomingRequests,
  outgoingRequests,
  busyContactId,
  onAcceptRequest,
  onRevokeContact,
}: PendingInvitesTabProps) {
  if (incomingRequests.length === 0 && outgoingRequests.length === 0) {
    return (
      <EmptyState
        icon={<UsersIcon className="h-5 w-5" />}
        title="No pending contact invites"
        description="Incoming and outgoing pairing requests awaiting confirmation will appear here."
      />
    );
  }

  return (
    <Card padding="none">
      <div className="divide-y divide-border">
        {incomingRequests.map((req) => (
          <div
            key={req.id}
            className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="warning">Incoming Request</Badge>
                <span className="text-sm font-semibold text-fg">
                  {req.email}
                </span>
              </div>
              <p className="font-mono text-xs break-all text-muted">
                {req.fingerprint}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busyContactId === req.id}
                onClick={() => onAcceptRequest(req.id)}
              >
                Accept
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={busyContactId === req.id}
                onClick={() => onRevokeContact(req.id)}
              >
                Decline
              </Button>
            </div>
          </div>
        ))}

        {outgoingRequests.map((req) => (
          <div
            key={req.id}
            className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="neutral">Awaiting Acceptance</Badge>
                <span className="text-sm font-semibold text-fg">
                  {req.email}
                </span>
              </div>
              <p className="font-mono text-xs break-all text-muted">
                {req.fingerprint}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busyContactId === req.id}
                onClick={() => onRevokeContact(req.id)}
              >
                Cancel Request
              </Button>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
