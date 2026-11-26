import {
  type AcceptedContactTarget,
  SendTransferForm,
} from "@/components/send/SendTransferForm";
import { SendWorkspace } from "@/components/send/SendWorkspace";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import { loadOwnerDropboxesWorkspace } from "@/lib/dropboxes/queries";
import {
  listAccessibleMattersForUser,
  listAccessibleTemplatesForUser,
  loadActiveOrgOptionsWithRecipients,
  loadUserOrgPoliciesSummary,
} from "@/lib/matters/server";

export const dynamic = "force-dynamic";

interface ContactTargetRow {
  contact_user_id: string;
  email: string;
  public_key: Buffer;
  key_version: number;
  fingerprint_verified: boolean;
}

export default async function SendPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; matter?: string; tab?: string }>;
}) {
  const session = await getCurrentSession();
  const resolvedParams = await searchParams;
  let acceptedContacts: AcceptedContactTarget[] = [];

  if (!session) {
    return (
      <SendTransferForm
        acceptedContacts={acceptedContacts}
        planTier="free"
      />
    );
  }

  const [
    contactsRes,
    matters,
    transferTemplates,
    dropboxTemplates,
    orgOptions,
    dropboxWorkspace,
  ] = await Promise.all([
    query<ContactTargetRow>(
      `SELECT
         c.contact_user_id,
         u.email,
         u.public_key,
         COALESCE(
           (
             SELECT uk.version
             FROM user_keys uk
             WHERE uk.user_id = u.id AND uk.status = 'active'
             LIMIT 1
           ),
           1
         )::int AS key_version,
         c.fingerprint_verified
       FROM contacts c
       JOIN users u ON u.id = c.contact_user_id
       WHERE c.user_id = $1
         AND c.status = 'accepted'
       ORDER BY u.email ASC`,
      [session.user.id],
    ),
    listAccessibleMattersForUser(session.user.id),
    listAccessibleTemplatesForUser(session.user.id, "transfer"),
    listAccessibleTemplatesForUser(session.user.id, "dropbox"),
    loadActiveOrgOptionsWithRecipients(session.user.id),
    loadOwnerDropboxesWorkspace(session.user.id),
  ]);

  acceptedContacts = contactsRes.rows.map((row) => ({
    contactUserId: row.contact_user_id,
    email: row.email,
    publicKey: encodeBase64Url(new Uint8Array(row.public_key)),
    keyVersion: row.key_version,
    fingerprintVerified: row.fingerprint_verified,
  }));

  const policiesSummary = await loadUserOrgPoliciesSummary(
    session.user.id,
    orgOptions.map((o) => o.id),
  );

  return (
    <SendWorkspace
      acceptedContacts={acceptedContacts}
      initialMatters={matters}
      transferTemplates={transferTemplates}
      dropboxTemplates={dropboxTemplates}
      initialDropboxes={dropboxWorkspace.dropboxes}
      orgOptions={orgOptions}
      policiesSummary={policiesSummary}
      initialTemplateId={resolvedParams.template ?? null}
      initialMatterId={resolvedParams.matter ?? null}
      initialTab={resolvedParams.tab === "bulk" ? "bulk" : "single"}
      planTier={session.user.planTier}
    />
  );
}
