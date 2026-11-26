"use client";

import {
  decodeBase64Url,
  decryptOrgMatterMeta,
  decryptPersonalMatterMeta,
  type MatterMetadataPayload,
  unwrapMatterKeyForMember,
} from "@/lib/crypto";
import type { MatterListItem } from "@/lib/matters/validation";

/**
 * Decrypts accessible client/matter names in browser memory using either the unlocked Vault KEK
 * (personal matters) or X25519 private key envelopes (organization matters).
 */
export async function decryptAccessibleMatterLabels(params: {
  readonly matters: readonly MatterListItem[];
  readonly userId: string;
  readonly kek: CryptoKey | null;
  readonly getPrivateKey: (version?: number) => Uint8Array<ArrayBuffer> | null;
}): Promise<Record<string, MatterMetadataPayload>> {
  const { matters, userId, kek, getPrivateKey } = params;
  const result: Record<string, MatterMetadataPayload> = {};

  for (const matter of matters) {
    if (!matter.encrypted_matter_meta) continue;
    try {
      if (matter.organization_id === null) {
        if (!kek) continue;
        result[matter.id] = await decryptPersonalMatterMeta(
          decodeBase64Url(matter.encrypted_matter_meta),
          kek,
          matter.id,
          userId,
        );
      } else if (matter.key_envelope) {
        const privKey =
          getPrivateKey(matter.key_envelope.recipient_key_version) ??
          getPrivateKey();
        if (!privKey) continue;
        const matterKey = await unwrapMatterKeyForMember(
          decodeBase64Url(matter.key_envelope.wrapped_matter_key),
          decodeBase64Url(matter.key_envelope.ephemeral_public_key),
          privKey,
          matter.id,
          userId,
        );
        try {
          result[matter.id] = await decryptOrgMatterMeta(
            decodeBase64Url(matter.encrypted_matter_meta),
            matterKey,
            matter.id,
          );
        } finally {
          matterKey.fill(0);
        }
      }
    } catch {
      // Skip unreadable matter metadata so one failed envelope doesn't block the workspace
    }
  }

  return result;
}

export function formatMatterOptionLabel(
  matter: MatterListItem,
  decrypted: Record<string, MatterMetadataPayload>,
): string {
  const meta = decrypted[matter.id];
  const base = meta
    ? meta.clientRef
      ? `${meta.title} (${meta.clientRef})`
      : meta.title
    : `Encrypted Matter (${matter.id.slice(0, 8)})`;
  return matter.organization_name ? `${base} — ${matter.organization_name}` : base;
}
