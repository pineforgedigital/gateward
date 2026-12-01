"use client";

import {
  Button,
  Card,
  EmptyState,
  HelpTip,
  SendIcon,
  StatusBadge,
  UsersIcon,
} from "@/components/ui";
import type { AcceptedContactItem } from "@/lib/contacts/validation";

interface ContactsPairingTabProps {
  acceptedContacts: AcceptedContactItem[];
  busyContactId: string | null;
  onToggleVerify: (contactId: string, nextVerified: boolean) => void;
  onSendDropToContact: (contactUserId: string) => void;
  onRevokeContact: (contactId: string) => void;
}

export function ContactsPairingTab({
  acceptedContacts,
  busyContactId,
  onToggleVerify,
  onSendDropToContact,
  onRevokeContact,
}: ContactsPairingTabProps) {
  if (acceptedContacts.length === 0) {
    return (
      <EmptyState
        icon={<UsersIcon className="h-5 w-5" />}
        title="No accepted contacts yet"
        description="Pair with recurring clients or teammates above to verify key fingerprints once and send direct encrypted files anytime without sharing new link secrets."
      />
    );
  }

  return (
    <Card padding="none">
      <div className="divide-y divide-border">
        {acceptedContacts.map((contact) => (
          <div
            key={contact.id}
            className="flex flex-col gap-4 px-5 py-4 lg:flex-row lg:items-center lg:justify-between"
          >
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  status={contact.fingerprintVerified ? "verified" : "pending"}
                  label={
                    contact.fingerprintVerified ? "Verified" : "Unverified"
                  }
                />
                <span className="text-sm font-semibold text-fg">
                  {contact.email}
                </span>
              </div>

              <p className="font-mono text-xs break-all text-muted">
                {contact.fingerprint}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                type="button"
                variant={contact.fingerprintVerified ? "secondary" : "outline"}
                size="sm"
                disabled={busyContactId === contact.id}
                onClick={() =>
                  onToggleVerify(contact.id, !contact.fingerprintVerified)
                }
              >
                {contact.fingerprintVerified
                  ? "Unverify Fingerprint"
                  : "Mark Fingerprint Verified"}
              </Button>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => onSendDropToContact(contact.contactUserId)}
                leftIcon={<SendIcon className="h-3.5 w-3.5" />}
              >
                Send Direct Drop
              </Button>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="danger"
                  size="sm"
                  disabled={busyContactId === contact.id}
                  onClick={() => onRevokeContact(contact.id)}
                >
                  Revoke
                </Button>
                <HelpTip
                  align="end"
                  label="About revoking a contact"
                  text="Disconnects this contact pairing on both accounts so future direct deliveries are blocked."
                />
              </div>
            </div>
          </div>
        ))}
      </div>
    </Card>
  );
}
