import {
  type AcceptedContactTarget,
  SendTransferForm,
} from "@/components/send/SendTransferForm";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

interface ContactTargetRow {
  contact_user_id: string;
  email: string;
  public_key: Buffer;
  key_version: number;
  fingerprint_verified: boolean;
}

export default async function SendPage() {
  const session = await getCurrentSession();
  let acceptedContacts: AcceptedContactTarget[] = [];

  if (session) {
    const res = await query<ContactTargetRow>(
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
    );

    acceptedContacts = res.rows.map((row) => ({
      contactUserId: row.contact_user_id,
      email: row.email,
      publicKey: encodeBase64Url(new Uint8Array(row.public_key)),
      keyVersion: row.key_version,
      fingerprintVerified: row.fingerprint_verified,
    }));
  }

  return (
    <SendTransferForm
      acceptedContacts={acceptedContacts}
      planTier={session?.user.planTier ?? "free"}
    />
  );
}
