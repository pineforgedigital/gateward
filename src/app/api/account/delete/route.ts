import { z } from "zod";
import { clearSessionCookie, getCurrentSession } from "@/lib/auth/session";
import { emailSchema } from "@/lib/auth/validation";
import { cancelStripeSubscription } from "@/lib/billing/stripe";
import { query, withTransaction } from "@/lib/db";
import { isOperatorEmail } from "@/lib/operator/allowlist";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  deleteRoomPrefixObjects,
  deleteTransferPrefixObjects,
} from "@/lib/storage/s3";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const deleteAccountSchema = z.object({
  confirm_email: emailSchema,
});

interface OwnedOrgRow {
  id: string;
  name: string;
  active_owner_count: number;
}

class SoleOrgOwnerError extends Error {
  constructor(readonly organizations: OwnedOrgRow[]) {
    super("Transfer organization ownership before deleting your account.");
  }
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  if (isOperatorEmail(session.user.email)) {
    return jsonNoStore(
      {
        error: "Operator admin accounts cannot be self-deleted.",
        code: "OPERATOR_ACCOUNT_PROTECTED",
      },
      403,
    );
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.accountDelete,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = deleteAccountSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      { error: "Enter your account email to confirm deletion." },
      400,
    );
  }

  if (parsed.data.confirm_email !== session.user.email.toLowerCase()) {
    return jsonNoStore(
      { error: "Confirmation email does not match your signed-in account." },
      400,
    );
  }

  let deletionOutcome: {
    subscriptionId: string | null;
    personalTransfers: { id: string; storage_org_id: string | null }[];
    personalRooms: { id: string; storage_org_id: string | null }[];
  };

  try {
    deletionOutcome = await withTransaction(async (client) => {
      const lockedOwnedRes = await client.query<{
        id: string;
        name: string;
        owner_id: string;
      }>(
        `SELECT o.id, o.name, o.owner_id
         FROM organizations o
         JOIN organization_members om ON om.organization_id = o.id
         WHERE om.user_id = $1
           AND om.role = 'owner'
           AND om.status = 'active'
         FOR UPDATE OF o`,
        [session.user.id],
      );

      for (const org of lockedOwnedRes.rows) {
        const successorRes = await client.query<{ user_id: string }>(
          `SELECT user_id
           FROM organization_members
           WHERE organization_id = $1
             AND role = 'owner'
             AND status = 'active'
             AND user_id <> $2
           ORDER BY created_at ASC
           LIMIT 1`,
          [org.id, session.user.id],
        );
        const successor = successorRes.rows[0];
        if (!successor) {
          throw new SoleOrgOwnerError([
            { id: org.id, name: org.name, active_owner_count: 1 },
          ]);
        }
        if (org.owner_id === session.user.id) {
          await client.query(
            `UPDATE organizations SET owner_id = $2 WHERE id = $1`,
            [org.id, successor.user_id],
          );
        }
      }

      // Capture billing subscription & personal S3 targets strictly inside the locked transaction
      // so a 409 SOLE_ORG_OWNER rollback never cancels Stripe or deletes ciphertext.
      const billingRes = await client.query<{
        billing_subscription_id: string | null;
      }>(
        `SELECT billing_subscription_id
         FROM users
         WHERE id = $1
         LIMIT 1`,
        [session.user.id],
      );
      const subscriptionId =
        billingRes.rows[0]?.billing_subscription_id ?? null;

      const personalTransfersRes = await client.query<{
        id: string;
        storage_org_id: string | null;
      }>(
        `SELECT t.id, t.storage_org_id
         FROM transfers t
         LEFT JOIN dropboxes d ON d.id = t.dropbox_id
         WHERE t.storage_purged_at IS NULL
           AND (
             (t.sender_id = $1 AND (t.dropbox_id IS NULL OR d.organization_id IS NULL))
             OR (t.sender_id IS NULL AND t.recipient_id = $1 AND d.owner_id = $1 AND d.organization_id IS NULL)
             OR (t.direction = 'contact_drop' AND t.recipient_id = $1 AND t.dropbox_id IS NULL)
           )`,
        [session.user.id],
      );

      const personalRoomsRes = await client.query<{
        id: string;
        storage_org_id: string | null;
      }>(
        `SELECT id, storage_org_id
         FROM exchange_rooms
         WHERE creator_user_id = $1
           AND organization_id IS NULL
           AND storage_purged_at IS NULL`,
        [session.user.id],
      );

      // Reassign org-scoped dropboxes, rooms, matters, templates, batches & webhooks
      // to each surviving organization's owner so deleting the user never cascades org assets.
      await client.query(
        `UPDATE dropboxes d
         SET owner_id = o.owner_id
         FROM organizations o
         WHERE d.organization_id = o.id
           AND d.owner_id = $1
           AND d.organization_id IS NOT NULL`,
        [session.user.id],
      );

      await client.query(
        `UPDATE exchange_rooms er
         SET creator_user_id = o.owner_id
         FROM organizations o
         WHERE er.organization_id = o.id
           AND er.creator_user_id = $1
           AND er.organization_id IS NOT NULL`,
        [session.user.id],
      );

      await client.query(
        `UPDATE matters m
         SET creator_user_id = o.owner_id
         FROM organizations o
         WHERE m.organization_id = o.id
           AND m.creator_user_id = $1
           AND m.organization_id IS NOT NULL`,
        [session.user.id],
      );

      await client.query(
        `UPDATE request_templates rt
         SET creator_user_id = o.owner_id
         FROM organizations o
         WHERE rt.organization_id = o.id
           AND rt.creator_user_id = $1
           AND rt.organization_id IS NOT NULL`,
        [session.user.id],
      );

      await client.query(
        `UPDATE dispatch_batches db
         SET creator_user_id = o.owner_id,
             encrypted_batch_label = NULL
         FROM organizations o
         WHERE db.organization_id = o.id
           AND db.creator_user_id = $1
           AND db.organization_id IS NOT NULL`,
        [session.user.id],
      );

      await client.query(
        `UPDATE webhooks w
         SET user_id = o.owner_id
         FROM organizations o
         WHERE w.organization_id = o.id
           AND w.user_id = $1
           AND w.organization_id IS NOT NULL`,
        [session.user.id],
      );

      // Burn & shred personal transfers strictly (never org-scoped transfers).
      const purgedPersonalIdsRes = await client.query<{ id: string }>(
        `UPDATE transfers t
         SET status = 'burned',
             server_key_share = NULL,
             encrypted_sender_label = NULL,
             storage_purged_at = NULL,
             burn_grace_until = NULL
         WHERE (
           (t.sender_id = $1 AND (
             t.dropbox_id IS NULL
             OR EXISTS (SELECT 1 FROM dropboxes d WHERE d.id = t.dropbox_id AND d.organization_id IS NULL)
           ))
           OR (t.sender_id IS NULL AND t.recipient_id = $1 AND EXISTS (
             SELECT 1 FROM dropboxes d WHERE d.id = t.dropbox_id AND d.owner_id = $1 AND d.organization_id IS NULL
           ))
           OR (t.direction = 'contact_drop' AND t.recipient_id = $1 AND t.dropbox_id IS NULL)
         )
         RETURNING t.id`,
        [session.user.id],
      );
      const personalTransferIds = purgedPersonalIdsRes.rows.map((r) => r.id);
      if (personalTransferIds.length > 0) {
        await client.query(
          `DELETE FROM transfer_chunks WHERE transfer_id = ANY($1::uuid[])`,
          [personalTransferIds],
        );
        await client.query(
          `DELETE FROM transfer_otps WHERE transfer_id = ANY($1::uuid[])`,
          [personalTransferIds],
        );
        await client.query(
          `DELETE FROM transfer_key_envelopes WHERE transfer_id = ANY($1::uuid[])`,
          [personalTransferIds],
        );
      }

      await client.query(`DELETE FROM sessions WHERE user_id = $1`, [
        session.user.id,
      ]);
      await client.query(`DELETE FROM users WHERE id = $1`, [session.user.id]);

      return {
        subscriptionId,
        personalTransfers: personalTransfersRes.rows,
        personalRooms: personalRoomsRes.rows,
      };
    });
  } catch (err) {
    if (err instanceof SoleOrgOwnerError) {
      return jsonNoStore(
        {
          error: err.message,
          code: "SOLE_ORG_OWNER",
          organizations: err.organizations.map((o) => ({
            id: o.id,
            name: o.name,
          })),
        },
        409,
      );
    }
    throw err;
  }

  // Only cancel Stripe & purge S3 objects after the account deletion transaction has committed.
  if (deletionOutcome.subscriptionId) {
    await cancelStripeSubscription(deletionOutcome.subscriptionId).catch(
      () => undefined,
    );
  }
  const purgedTransferIds: string[] = [];
  for (const t of deletionOutcome.personalTransfers) {
    const ok = await deleteTransferPrefixObjects(t.id, t.storage_org_id)
      .then(() => true)
      .catch(() => false);
    if (ok) purgedTransferIds.push(t.id);
  }
  if (purgedTransferIds.length > 0) {
    await query(
      `UPDATE transfers
       SET storage_purged_at = COALESCE(storage_purged_at, NOW())
       WHERE id = ANY($1::uuid[])`,
      [purgedTransferIds],
    ).catch(() => undefined);
  }
  for (const r of deletionOutcome.personalRooms) {
    await deleteRoomPrefixObjects(r.id, r.storage_org_id).catch(
      () => undefined,
    );
  }

  const response = jsonNoStore({ ok: true });
  clearSessionCookie(response);
  return response;
}
