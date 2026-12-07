export const FORBIDDEN_EXPORT_KEYS = [
  "password_verifier_hash",
  "passwordVerifierHash",
  "kdf_salt",
  "kdfSalt",
  "encrypted_private_key",
  "encryptedPrivateKey",
  "recovery_encrypted_private_key",
  "recoveryEncryptedPrivateKey",
  "secret_ciphertext",
  "secretCiphertext",
  "code_hash",
  "codeHash",
  "token_hash",
  "tokenHash",
  "prf_wrapped_vault_key",
  "prfWrappedVaultKey",
  "prf_salt",
  "prfSalt",
  "server_key_share",
  "serverKeyShare",
  "pin_verifier_hash",
  "pinVerifierHash",
  "pin_salt",
  "pinSalt",
  "access_verifier_hash",
  "accessVerifierHash",
  "wrapped_mtk",
  "wrappedMtk",
  "wrapped_room_key",
  "wrappedRoomKey",
  "wrapped_content_pin_key",
  "wrappedContentPinKey",
  "encrypted_metadata",
  "encryptedMetadata",
  "encrypted_note",
  "encryptedNote",
  "encrypted_sender_label",
  "encryptedSenderLabel",
  "ip_hash",
  "ipHash",
  "reminder_email",
  "reminderEmail",
] as const;

export interface AccountMetadataExportInput {
  readonly exportedAt: string;
  readonly account: {
    readonly id: string;
    readonly email: string;
    readonly firstName: string | null;
    readonly lastName: string | null;
    readonly planTier: string;
    readonly createdAt: string;
    readonly emailVerifiedAt: string | null;
    readonly keyFingerprint: string;
  };
  readonly preferences: {
    readonly vaultAutoLockMinutes: number;
    readonly notifyOnTransferViewed: boolean;
    readonly notifyOnTransferBurned: boolean;
    readonly notifyOnDropboxSubmission: boolean;
    readonly notifyOnAttestationCompleted: boolean;
    readonly notifyOnRoomItem: boolean;
    readonly notifyOnExpirySummary: boolean;
    readonly emergencyKitSavedAt: string | null;
    readonly recoveryKeyRotatedAt: string | null;
  };
  readonly security: {
    readonly totpEnabled: boolean;
    readonly totpEnabledAt: string | null;
    readonly unusedBackupCodes: number;
    readonly passkeys: readonly {
      readonly id: string;
      readonly label: string | null;
      readonly prfSupported: boolean;
      readonly createdAt: string;
      readonly lastUsedAt: string | null;
    }[];
    readonly activeSessions: readonly {
      readonly id: string;
      readonly userAgentFamily: string | null;
      readonly createdAt: string;
      readonly lastSeenAt: string | null;
      readonly expiresAt: string;
    }[];
  };
  readonly organizations: readonly {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly role: string;
    readonly status: string;
    readonly joinedAt: string | null;
    readonly requireMemberMfa: boolean;
  }[];
  readonly workspaceSummary: {
    readonly transfersCount: number;
    readonly dropboxesCount: number;
    readonly roomsCount: number;
    readonly mattersCount: number;
    readonly contactsCount: number;
  };
  readonly recentTransfers: readonly {
    readonly id: string;
    readonly direction: string;
    readonly deliveryMode: string;
    readonly status: string;
    readonly chunkCount: number;
    readonly totalSizeBytes: number;
    readonly downloadCount: number;
    readonly maxDownloads: number | null;
    readonly createdAt: string;
    readonly expiresAt: string;
  }[];
  readonly recentDropboxes: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: string;
    readonly submissionCount: number;
    readonly maxSubmissions: number;
    readonly maxSizeBytes: number;
    readonly createdAt: string;
    readonly expiresAt: string;
  }[];
  readonly recentRooms: readonly {
    readonly id: string;
    readonly status: string;
    readonly guestUploadsPaused: boolean;
    readonly pinRequired: boolean;
    readonly usedBytes: number;
    readonly maxTotalBytes: number;
    readonly createdAt: string;
    readonly expiresAt: string;
  }[];
  readonly recentGovernanceEvents: readonly {
    readonly seq: number;
    readonly eventType: string;
    readonly targetId: string | null;
    readonly createdAt: string;
  }[];
}

export interface AccountMetadataExportPayload {
  readonly schema_version: 1;
  readonly exported_at: string;
  readonly zero_knowledge_notice: string;
  readonly account: {
    readonly id: string;
    readonly email: string;
    readonly first_name: string | null;
    readonly last_name: string | null;
    readonly plan_tier: string;
    readonly created_at: string;
    readonly email_verified_at: string | null;
    readonly key_fingerprint: string;
  };
  readonly preferences: {
    readonly vault_auto_lock_minutes: number;
    readonly notify_on_transfer_viewed: boolean;
    readonly notify_on_transfer_burned: boolean;
    readonly notify_on_dropbox_submission: boolean;
    readonly notify_on_attestation_completed: boolean;
    readonly notify_on_room_item: boolean;
    readonly notify_on_expiry_summary: boolean;
    readonly emergency_kit_saved_at: string | null;
    readonly recovery_key_rotated_at: string | null;
  };
  readonly security: {
    readonly totp_enabled: boolean;
    readonly totp_enabled_at: string | null;
    readonly unused_backup_codes: number;
    readonly passkeys: readonly {
      readonly id: string;
      readonly label: string | null;
      readonly prf_supported: boolean;
      readonly created_at: string;
      readonly last_used_at: string | null;
    }[];
    readonly active_sessions: readonly {
      readonly id: string;
      readonly user_agent_family: string | null;
      readonly created_at: string;
      readonly last_seen_at: string | null;
      readonly expires_at: string;
    }[];
  };
  readonly organizations: readonly {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly role: string;
    readonly status: string;
    readonly joined_at: string | null;
    readonly require_member_mfa: boolean;
  }[];
  readonly workspace_summary: {
    readonly transfers_count: number;
    readonly dropboxes_count: number;
    readonly rooms_count: number;
    readonly matters_count: number;
    readonly contacts_count: number;
  };
  readonly recent_transfers: readonly {
    readonly id: string;
    readonly direction: string;
    readonly delivery_mode: string;
    readonly status: string;
    readonly chunk_count: number;
    readonly total_size_bytes: number;
    readonly download_count: number;
    readonly max_downloads: number | null;
    readonly created_at: string;
    readonly expires_at: string;
  }[];
  readonly recent_dropboxes: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: string;
    readonly submission_count: number;
    readonly max_submissions: number;
    readonly max_size_bytes: number;
    readonly created_at: string;
    readonly expires_at: string;
  }[];
  readonly recent_rooms: readonly {
    readonly id: string;
    readonly status: string;
    readonly guest_uploads_paused: boolean;
    readonly pin_required: boolean;
    readonly used_bytes: number;
    readonly max_total_bytes: number;
    readonly created_at: string;
    readonly expires_at: string;
  }[];
  readonly recent_governance_events: readonly {
    readonly seq: number;
    readonly event_type: string;
    readonly target_id: string | null;
    readonly created_at: string;
  }[];
}

/**
 * Assembles a strictly non-secret account metadata export safe for self-service download.
 * Gateward never stores or exports plaintext files, notes, passwords, or private keys.
 */
export function buildAccountMetadataExport(
  input: AccountMetadataExportInput,
): AccountMetadataExportPayload {
  return {
    schema_version: 1,
    exported_at: input.exportedAt,
    zero_knowledge_notice:
      "Gateward zero-knowledge export: contains non-secret account metadata only. Plaintext files, secrets, notes, passwords, private keys, TOTP secrets, and IP hashes are never stored in recoverable form or exported.",
    account: {
      id: input.account.id,
      email: input.account.email,
      first_name: input.account.firstName,
      last_name: input.account.lastName,
      plan_tier: input.account.planTier,
      created_at: input.account.createdAt,
      email_verified_at: input.account.emailVerifiedAt,
      key_fingerprint: input.account.keyFingerprint,
    },
    preferences: {
      vault_auto_lock_minutes: input.preferences.vaultAutoLockMinutes,
      notify_on_transfer_viewed: input.preferences.notifyOnTransferViewed,
      notify_on_transfer_burned: input.preferences.notifyOnTransferBurned,
      notify_on_dropbox_submission: input.preferences.notifyOnDropboxSubmission,
      notify_on_attestation_completed:
        input.preferences.notifyOnAttestationCompleted,
      notify_on_room_item: input.preferences.notifyOnRoomItem,
      notify_on_expiry_summary: input.preferences.notifyOnExpirySummary,
      emergency_kit_saved_at: input.preferences.emergencyKitSavedAt,
      recovery_key_rotated_at: input.preferences.recoveryKeyRotatedAt,
    },
    security: {
      totp_enabled: input.security.totpEnabled,
      totp_enabled_at: input.security.totpEnabledAt,
      unused_backup_codes: input.security.unusedBackupCodes,
      passkeys: input.security.passkeys.map((p) => ({
        id: p.id,
        label: p.label,
        prf_supported: p.prfSupported,
        created_at: p.createdAt,
        last_used_at: p.lastUsedAt,
      })),
      active_sessions: input.security.activeSessions.map((s) => ({
        id: s.id,
        user_agent_family: s.userAgentFamily,
        created_at: s.createdAt,
        last_seen_at: s.lastSeenAt,
        expires_at: s.expiresAt,
      })),
    },
    organizations: input.organizations.map((org) => ({
      id: org.id,
      name: org.name,
      slug: org.slug,
      role: org.role,
      status: org.status,
      joined_at: org.joinedAt,
      require_member_mfa: org.requireMemberMfa,
    })),
    workspace_summary: {
      transfers_count: input.workspaceSummary.transfersCount,
      dropboxes_count: input.workspaceSummary.dropboxesCount,
      rooms_count: input.workspaceSummary.roomsCount,
      matters_count: input.workspaceSummary.mattersCount,
      contacts_count: input.workspaceSummary.contactsCount,
    },
    recent_transfers: input.recentTransfers.map((t) => ({
      id: t.id,
      direction: t.direction,
      delivery_mode: t.deliveryMode,
      status: t.status,
      chunk_count: t.chunkCount,
      total_size_bytes: t.totalSizeBytes,
      download_count: t.downloadCount,
      max_downloads: t.maxDownloads,
      created_at: t.createdAt,
      expires_at: t.expiresAt,
    })),
    recent_dropboxes: input.recentDropboxes.map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status,
      submission_count: d.submissionCount,
      max_submissions: d.maxSubmissions,
      max_size_bytes: d.maxSizeBytes,
      created_at: d.createdAt,
      expires_at: d.expiresAt,
    })),
    recent_rooms: input.recentRooms.map((r) => ({
      id: r.id,
      status: r.status,
      guest_uploads_paused: r.guestUploadsPaused,
      pin_required: r.pinRequired,
      used_bytes: r.usedBytes,
      max_total_bytes: r.maxTotalBytes,
      created_at: r.createdAt,
      expires_at: r.expiresAt,
    })),
    recent_governance_events: input.recentGovernanceEvents.map((e) => ({
      seq: e.seq,
      event_type: e.eventType,
      target_id: e.targetId,
      created_at: e.createdAt,
    })),
  };
}
