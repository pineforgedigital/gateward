import { RoomsConsole } from "@/components/rooms/RoomsConsole";
import { getCurrentSession } from "@/lib/auth/session";
import { encodeBase64Url } from "@/lib/crypto";
import { query } from "@/lib/db";
import {
  listAccessibleMattersForUser,
  listAccessibleTemplatesForUser,
  loadUserOrgPoliciesSummary,
} from "@/lib/matters/server";

export const dynamic = "force-dynamic";

export interface RoomMemberRecipient {
  readonly userId: string;
  readonly publicKey: string;
  readonly keyVersion: number;
}

export interface RoomOrgOption {
  readonly id: string;
  readonly name: string;
  readonly role: string;
  readonly recipients: RoomMemberRecipient[];
}

export interface InitialRoomSummary {
  readonly id: string;
  readonly organization_id: string | null;
  readonly matter_id: string | null;
  readonly organization_name: string | null;
  readonly status: "active" | "burned" | "expired";
  readonly live_status: "active" | "burned" | "expired";
  readonly guest_uploads_paused?: boolean;
  readonly encrypted_room_meta: string | null;
  readonly pin_required: boolean;
  readonly max_items: number;
  readonly max_total_bytes: number;
  readonly used_bytes: number;
  readonly item_count: number;
  readonly expires_at: string;
  readonly created_at: string;
  readonly key_envelope: {
    readonly recipient_key_version: number;
    readonly ephemeral_public_key: string;
    readonly wrapped_room_key: string;
  } | null;
}

export default async function RoomsPage({
  searchParams,
}: {
  searchParams: Promise<{ template?: string; matter?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) {
    return null;
  }

  const resolvedParams = await searchParams;
  return loadRoomsPageContent(
    session.user.id,
    session.user.planTier,
    resolvedParams.template ?? null,
    resolvedParams.matter ?? null,
  );
}

async function loadRoomsPageContent(
  userId: string,
  planTier: Parameters<typeof RoomsConsole>[0]["planTier"],
  initialTemplateId: string | null,
  initialMatterId: string | null,
) {
  const [selfRes, orgsRes, roomsRes, matters, templates] = await Promise.all([
    query<{
      user_id: string;
      public_key: Buffer;
      key_version: number;
    }>(
      `SELECT
         u.id AS user_id,
         u.public_key,
         COALESCE(
           (
             SELECT uk.version
             FROM user_keys uk
             WHERE uk.user_id = u.id AND uk.status = 'active'
             LIMIT 1
           ),
           1
         )::int AS key_version
       FROM users u
       WHERE u.id = $1
       LIMIT 1`,
      [userId],
    ),
    query<{
      org_id: string;
      org_name: string;
      my_role: string;
      member_user_id: string;
      member_public_key: Buffer;
      member_key_version: number;
    }>(
      `SELECT
         o.id AS org_id,
         o.name AS org_name,
         my_om.role AS my_role,
         peer_om.user_id AS member_user_id,
         u.public_key AS member_public_key,
         COALESCE(
           (
             SELECT uk.version
             FROM user_keys uk
             WHERE uk.user_id = u.id AND uk.status = 'active'
             LIMIT 1
           ),
           1
         )::int AS member_key_version
       FROM organization_members my_om
       JOIN organizations o ON o.id = my_om.organization_id
       JOIN organization_members peer_om
         ON peer_om.organization_id = o.id
        AND peer_om.status = 'active'
       JOIN users u ON u.id = peer_om.user_id
       WHERE my_om.user_id = $1
         AND my_om.status = 'active'
       ORDER BY o.created_at DESC, peer_om.created_at ASC`,
      [userId],
    ),
    query<{
      id: string;
      organization_id: string | null;
      matter_id: string | null;
      organization_name: string | null;
      status: "active" | "burned" | "expired";
      is_expired: boolean;
      guest_uploads_paused: boolean;
      encrypted_room_meta: Buffer;
      pin_required: boolean;
      max_items: number;
      max_total_bytes: string;
      used_bytes: string;
      item_count: number;
      expires_at: Date;
      created_at: Date;
      env_recipient_key_version: number | null;
      env_ephemeral_public_key: Buffer | null;
      env_wrapped_room_key: Buffer | null;
    }>(
      `SELECT
         er.id,
         er.organization_id,
         er.matter_id,
         o.name AS organization_name,
         er.status,
         (er.expires_at <= NOW()) AS is_expired,
         er.guest_uploads_paused,
         er.encrypted_room_meta,
         er.pin_required,
         er.max_items,
         er.max_total_bytes,
         er.used_bytes,
         (
           SELECT COUNT(*)::int
           FROM room_items ri
           WHERE ri.room_id = er.id
             AND ri.status = 'active'
         ) AS item_count,
         er.expires_at,
         er.created_at,
         rke.recipient_key_version AS env_recipient_key_version,
         rke.ephemeral_public_key AS env_ephemeral_public_key,
         rke.wrapped_room_key AS env_wrapped_room_key
       FROM exchange_rooms er
       LEFT JOIN organizations o ON o.id = er.organization_id
       LEFT JOIN room_key_envelopes rke
         ON rke.room_id = er.id
        AND rke.recipient_user_id = $1
       WHERE er.creator_user_id = $1
          OR (
            er.organization_id IS NOT NULL
            AND EXISTS (
              SELECT 1
              FROM organization_members om
              WHERE om.organization_id = er.organization_id
                AND om.user_id = $1
                AND om.status = 'active'
            )
          )
       ORDER BY er.created_at DESC
       LIMIT 100`,
      [userId],
    ),
    listAccessibleMattersForUser(userId),
    listAccessibleTemplatesForUser(userId, "room"),
  ]);

  const selfRow = selfRes.rows[0];
  const selfRecipient: RoomMemberRecipient = {
    userId,
    publicKey: selfRow
      ? encodeBase64Url(new Uint8Array(selfRow.public_key))
      : "",
    keyVersion: selfRow?.key_version ?? 1,
  };

  const orgMap = new Map<string, RoomOrgOption>();
  for (const row of orgsRes.rows) {
    let org = orgMap.get(row.org_id);
    if (!org) {
      org = {
        id: row.org_id,
        name: row.org_name,
        role: row.my_role,
        recipients: [],
      };
      orgMap.set(row.org_id, org);
    }
    org.recipients.push({
      userId: row.member_user_id,
      publicKey: encodeBase64Url(new Uint8Array(row.member_public_key)),
      keyVersion: row.member_key_version,
    });
  }

  const initialRooms: InitialRoomSummary[] = roomsRes.rows.map((row) => ({
    id: row.id,
    organization_id: row.organization_id,
    matter_id: row.matter_id,
    organization_name: row.organization_name,
    status: row.status,
    live_status:
      row.status === "burned"
        ? "burned"
        : row.status === "expired" || row.is_expired
          ? "expired"
          : "active",
    guest_uploads_paused: row.guest_uploads_paused,
    encrypted_room_meta:
      row.encrypted_room_meta.byteLength > 0
        ? encodeBase64Url(new Uint8Array(row.encrypted_room_meta))
        : null,
    pin_required: row.pin_required,
    max_items: row.max_items,
    max_total_bytes: Number(row.max_total_bytes),
    used_bytes: Number(row.used_bytes),
    item_count: row.item_count,
    expires_at: row.expires_at.toISOString(),
    created_at: row.created_at.toISOString(),
    key_envelope:
      row.env_ephemeral_public_key && row.env_wrapped_room_key
        ? {
            recipient_key_version: row.env_recipient_key_version ?? 1,
            ephemeral_public_key: encodeBase64Url(
              new Uint8Array(row.env_ephemeral_public_key),
            ),
            wrapped_room_key: encodeBase64Url(
              new Uint8Array(row.env_wrapped_room_key),
            ),
          }
        : null,
  }));

  const orgOptions = Array.from(orgMap.values());
  const policiesSummary = await loadUserOrgPoliciesSummary(
    userId,
    orgOptions.map((o) => o.id),
  );

  return (
    <RoomsConsole
      userId={userId}
      selfRecipient={selfRecipient}
      organizations={orgOptions}
      initialRooms={initialRooms}
      initialMatters={matters}
      initialTemplates={templates}
      policiesSummary={policiesSummary}
      initialTemplateId={initialTemplateId}
      initialMatterId={initialMatterId}
      planTier={planTier}
    />
  );
}
