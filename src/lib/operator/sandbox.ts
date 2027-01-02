import type { NextResponse } from "next/server";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { normalizePlanTier, type PlanTier } from "@/lib/entitlements/plans";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  type UpdateSystemSettingsInput,
  updateSystemSettingsAction,
} from "@/lib/operator/service";
import {
  type AnnouncementAudience,
  type AnnouncementLevel,
  getSystemSettings,
  hasConfiguredDatabase,
  invalidateSystemSettingsCache,
  type MaintenanceScope,
  mergeSettingsWithSandbox,
  type SandboxDraftSettings,
  type SystemSettings,
} from "@/lib/operator/settings";

export const OPERATOR_SANDBOX_COOKIE_NAME = "gw_operator_sandbox";
export const OPERATOR_SANDBOX_TTL_MINUTES = 60;

export interface OperatorSandboxState {
  readonly session_id: string;
  readonly operator_user_id: string;
  readonly draft_settings: SandboxDraftSettings;
  readonly preview_plan_tier: PlanTier | null;
  readonly expires_at: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export function setOperatorSandboxCookie(
  response: NextResponse,
  expiresAt: Date | string,
): void {
  const expires =
    expiresAt instanceof Date ? expiresAt : new Date(String(expiresAt));
  response.cookies.set(OPERATOR_SANDBOX_COOKIE_NAME, "1", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    expires,
  });
}

export function clearOperatorSandboxCookie(response: NextResponse): void {
  response.cookies.set(OPERATOR_SANDBOX_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

function mapSandboxRow(row: {
  session_id: string;
  operator_user_id: string;
  draft_settings_json: SandboxDraftSettings | null;
  preview_plan_tier: string | null;
  expires_at: Date;
  created_at: Date;
  updated_at: Date;
}): OperatorSandboxState {
  return {
    session_id: row.session_id,
    operator_user_id: row.operator_user_id,
    draft_settings: row.draft_settings_json ?? {},
    preview_plan_tier: row.preview_plan_tier
      ? normalizePlanTier(row.preview_plan_tier)
      : null,
    expires_at:
      row.expires_at instanceof Date
        ? row.expires_at.toISOString()
        : new Date(String(row.expires_at)).toISOString(),
    created_at:
      row.created_at instanceof Date
        ? row.created_at.toISOString()
        : new Date(String(row.created_at)).toISOString(),
    updated_at:
      row.updated_at instanceof Date
        ? row.updated_at.toISOString()
        : new Date(String(row.updated_at)).toISOString(),
  };
}

export async function getActiveOperatorSandbox(
  session: AuthenticatedSession | null,
): Promise<OperatorSandboxState | null> {
  if (!isVerifiedOperatorSession(session) || !hasConfiguredDatabase()) {
    return null;
  }

  try {
    const res = await query<{
      session_id: string;
      operator_user_id: string;
      draft_settings_json: SandboxDraftSettings | null;
      preview_plan_tier: string | null;
      expires_at: Date;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT
         session_id,
         operator_user_id,
         draft_settings_json,
         preview_plan_tier,
         expires_at,
         created_at,
         updated_at
       FROM operator_sandbox_sessions
       WHERE session_id = $1
         AND operator_user_id = $2
         AND expires_at > NOW()
       LIMIT 1`,
      [session.sessionId, session.user.id],
    );
    const row = res.rows[0];
    return row ? mapSandboxRow(row) : null;
  } catch {
    return null;
  }
}

export async function getEffectiveSystemSettingsForSession(
  session: AuthenticatedSession | null,
): Promise<{
  readonly settings: SystemSettings;
  readonly sandbox: OperatorSandboxState | null;
}> {
  const [live, sandbox] = await Promise.all([
    getSystemSettings(),
    getActiveOperatorSandbox(session),
  ]);

  if (!sandbox) {
    return { settings: live, sandbox: null };
  }

  return {
    settings: mergeSettingsWithSandbox(live, sandbox.draft_settings),
    sandbox,
  };
}

export interface UpsertOperatorSandboxInput {
  maintenance_mode?: boolean;
  maintenance_scope?: MaintenanceScope;
  maintenance_message?: string | null;
  maintenance_countdown_seconds?: number;
  maintenance_ends_at?: string | null;
  maintenance_auto_end?: boolean;
  maintenance_warning_seconds?: number;
  signups_paused?: boolean;
  guest_uploads_paused?: boolean;
  workspace_writes_paused?: boolean;
  api_keys_paused?: boolean;
  non_critical_emails_paused?: boolean;
  pow_strict_mode?: boolean;
  show_public_pricing?: boolean;
  show_billing_interval_toggle?: boolean;
  beta_feedback_enabled?: boolean;
  access_codes_enabled?: boolean;
  early_access_requests_enabled?: boolean;
  announcement_banner?: string | null;
  announcement_level?: AnnouncementLevel;
  announcement_audience?: AnnouncementAudience;
  announcement_cta_label?: string | null;
  announcement_cta_href?: string | null;
  announcement_expires_at?: string | null;
  preview_plan_tier?: PlanTier | null;
}

export async function upsertOperatorSandbox(params: {
  session: AuthenticatedSession;
  input: UpsertOperatorSandboxInput;
  ipHash: string;
}): Promise<OperatorSandboxState> {
  const { session, input, ipHash } = params;

  const countdownSec =
    typeof input.maintenance_countdown_seconds === "number"
      ? input.maintenance_countdown_seconds
      : 30;

  const draftSettings: SandboxDraftSettings = {
    ...(input.maintenance_mode !== undefined
      ? { maintenance_mode: input.maintenance_mode }
      : {}),
    ...(input.maintenance_scope !== undefined
      ? { maintenance_scope: input.maintenance_scope }
      : {}),
    ...(input.maintenance_message !== undefined
      ? { maintenance_message: input.maintenance_message }
      : {}),
    ...(input.maintenance_countdown_seconds !== undefined
      ? { maintenance_countdown_seconds: countdownSec }
      : {}),
    ...(input.maintenance_mode === true
      ? {
          maintenance_starts_at:
            countdownSec > 0
              ? new Date(Date.now() + countdownSec * 1000).toISOString()
              : new Date().toISOString(),
        }
      : input.maintenance_mode === false
        ? { maintenance_starts_at: null }
        : {}),
    ...(input.maintenance_ends_at !== undefined
      ? { maintenance_ends_at: input.maintenance_ends_at }
      : {}),
    ...(input.maintenance_auto_end !== undefined
      ? { maintenance_auto_end: input.maintenance_auto_end }
      : {}),
    ...(input.maintenance_warning_seconds !== undefined
      ? { maintenance_warning_seconds: input.maintenance_warning_seconds }
      : {}),
    ...(input.signups_paused !== undefined
      ? { signups_paused: input.signups_paused }
      : {}),
    ...(input.guest_uploads_paused !== undefined
      ? { guest_uploads_paused: input.guest_uploads_paused }
      : {}),
    ...(input.workspace_writes_paused !== undefined
      ? { workspace_writes_paused: input.workspace_writes_paused }
      : {}),
    ...(input.api_keys_paused !== undefined
      ? { api_keys_paused: input.api_keys_paused }
      : {}),
    ...(input.non_critical_emails_paused !== undefined
      ? { non_critical_emails_paused: input.non_critical_emails_paused }
      : {}),
    ...(input.pow_strict_mode !== undefined
      ? { pow_strict_mode: input.pow_strict_mode }
      : {}),
    ...(input.show_public_pricing !== undefined
      ? { show_public_pricing: input.show_public_pricing }
      : {}),
    ...(input.show_billing_interval_toggle !== undefined
      ? { show_billing_interval_toggle: input.show_billing_interval_toggle }
      : {}),
    ...(input.beta_feedback_enabled !== undefined
      ? { beta_feedback_enabled: input.beta_feedback_enabled }
      : {}),
    ...(input.access_codes_enabled !== undefined
      ? { access_codes_enabled: input.access_codes_enabled }
      : {}),
    ...(input.early_access_requests_enabled !== undefined
      ? { early_access_requests_enabled: input.early_access_requests_enabled }
      : {}),
    ...(input.announcement_banner !== undefined
      ? { announcement_banner: input.announcement_banner }
      : {}),
    ...(input.announcement_level !== undefined
      ? { announcement_level: input.announcement_level }
      : {}),
    ...(input.announcement_audience !== undefined
      ? { announcement_audience: input.announcement_audience }
      : {}),
    ...(input.announcement_cta_label !== undefined
      ? { announcement_cta_label: input.announcement_cta_label }
      : {}),
    ...(input.announcement_cta_href !== undefined
      ? { announcement_cta_href: input.announcement_cta_href }
      : {}),
    ...(input.announcement_expires_at !== undefined
      ? { announcement_expires_at: input.announcement_expires_at }
      : {}),
  };

  const previewPlanTier =
    input.preview_plan_tier !== undefined ? input.preview_plan_tier : null;

  return withTransaction(async (client) => {
    const res = await client.query<{
      session_id: string;
      operator_user_id: string;
      draft_settings_json: SandboxDraftSettings | null;
      preview_plan_tier: string | null;
      expires_at: Date;
      created_at: Date;
      updated_at: Date;
    }>(
      `INSERT INTO operator_sandbox_sessions (
         session_id,
         operator_user_id,
         draft_settings_json,
         preview_plan_tier,
         expires_at
       )
       VALUES ($1, $2, $3::jsonb, $4, NOW() + make_interval(mins => $5))
       ON CONFLICT (session_id) DO UPDATE
       SET operator_user_id = EXCLUDED.operator_user_id,
           draft_settings_json = EXCLUDED.draft_settings_json,
           preview_plan_tier = EXCLUDED.preview_plan_tier,
           expires_at = EXCLUDED.expires_at,
           updated_at = NOW()
       RETURNING
         session_id,
         operator_user_id,
         draft_settings_json,
         preview_plan_tier,
         expires_at,
         created_at,
         updated_at`,
      [
        session.sessionId,
        session.user.id,
        JSON.stringify(draftSettings),
        previewPlanTier,
        OPERATOR_SANDBOX_TTL_MINUTES,
      ],
    );

    const mapped = mapSandboxRow(res.rows[0]!);

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "operator.sandbox_updated",
      targetId: session.sessionId,
      metadata: {
        preview_plan_tier: mapped.preview_plan_tier,
        has_maintenance_override: draftSettings.maintenance_mode !== undefined,
        has_signups_override: draftSettings.signups_paused !== undefined,
        has_guest_uploads_override:
          draftSettings.guest_uploads_paused !== undefined,
        has_announcement_override:
          draftSettings.announcement_banner !== undefined,
      },
      ipHash,
    });

    return mapped;
  });
}

export async function deleteOperatorSandbox(params: {
  session: AuthenticatedSession;
  ipHash: string;
}): Promise<{ readonly existed: boolean }> {
  const { session, ipHash } = params;

  return withTransaction(async (client) => {
    const del = await client.query<{ session_id: string }>(
      `DELETE FROM operator_sandbox_sessions
       WHERE session_id = $1
         AND operator_user_id = $2
       RETURNING session_id`,
      [session.sessionId, session.user.id],
    );

    const existed = (del.rowCount ?? 0) > 0;
    if (existed) {
      await insertGovernanceAuditEvent(client, {
        scopeType: "user",
        scopeId: session.user.id,
        actorUserId: session.user.id,
        eventType: "operator.sandbox_exited",
        targetId: session.sessionId,
        metadata: {},
        ipHash,
      });
    }

    return { existed };
  });
}

export async function publishOperatorSandbox(params: {
  session: AuthenticatedSession;
  countdownSeconds?: number;
  revokeNonOperatorSessions?: boolean;
  expectedDraft?: SandboxDraftSettings;
  ipHash: string;
}): Promise<{ readonly settings: SystemSettings }> {
  const {
    session,
    countdownSeconds,
    revokeNonOperatorSessions,
    expectedDraft,
    ipHash,
  } = params;
  const active = await withTransaction(async (client) => {
    const res = await client.query<{
      draft_settings_json: SandboxDraftSettings | null;
    }>(
      `SELECT draft_settings_json
       FROM operator_sandbox_sessions
       WHERE session_id = $1
         AND operator_user_id = $2
         AND expires_at > NOW()
       FOR UPDATE`,
      [session.sessionId, session.user.id],
    );
    const row = res.rows[0];
    if (!row) {
      throw new OperatorActionError(404, "No active sandbox preview found.");
    }
    const lockedDraft: SandboxDraftSettings =
      row.draft_settings_json && typeof row.draft_settings_json === "object"
        ? row.draft_settings_json
        : {};
    if (
      expectedDraft !== undefined &&
      JSON.stringify(lockedDraft) !== JSON.stringify(expectedDraft)
    ) {
      throw new OperatorActionError(
        409,
        "Sandbox draft changed while publishing. Please review and try again.",
      );
    }
    return lockedDraft;
  });

  const draft = active;
  const settingsInput: UpdateSystemSettingsInput = {};

  if (draft.maintenance_mode !== undefined) {
    settingsInput.maintenance_mode = draft.maintenance_mode;
    if (draft.maintenance_mode === true) {
      settingsInput.countdown_seconds =
        countdownSeconds ?? draft.maintenance_countdown_seconds ?? 30;
      settingsInput.maintenance_revoke_sessions = Boolean(
        revokeNonOperatorSessions,
      );
    }
  }
  if (draft.maintenance_scope !== undefined) {
    settingsInput.maintenance_scope = draft.maintenance_scope;
  }
  if (draft.maintenance_message !== undefined) {
    settingsInput.maintenance_message = draft.maintenance_message;
  }
  if (draft.maintenance_ends_at !== undefined) {
    settingsInput.maintenance_ends_at = draft.maintenance_ends_at;
  }
  if (draft.maintenance_auto_end !== undefined) {
    settingsInput.maintenance_auto_end = draft.maintenance_auto_end;
  }
  if (draft.maintenance_warning_seconds !== undefined) {
    settingsInput.maintenance_warning_seconds =
      draft.maintenance_warning_seconds;
  }
  if (draft.signups_paused !== undefined) {
    settingsInput.signups_paused = draft.signups_paused;
  }
  if (draft.guest_uploads_paused !== undefined) {
    settingsInput.guest_uploads_paused = draft.guest_uploads_paused;
  }
  if (draft.workspace_writes_paused !== undefined) {
    settingsInput.workspace_writes_paused = draft.workspace_writes_paused;
  }
  if (draft.api_keys_paused !== undefined) {
    settingsInput.api_keys_paused = draft.api_keys_paused;
  }
  if (draft.non_critical_emails_paused !== undefined) {
    settingsInput.non_critical_emails_paused =
      draft.non_critical_emails_paused;
  }
  if (draft.pow_strict_mode !== undefined) {
    settingsInput.pow_strict_mode = draft.pow_strict_mode;
  }
  if (draft.show_public_pricing !== undefined) {
    settingsInput.show_public_pricing = draft.show_public_pricing;
  }
  if (draft.show_billing_interval_toggle !== undefined) {
    settingsInput.show_billing_interval_toggle =
      draft.show_billing_interval_toggle;
  }
  if (draft.beta_feedback_enabled !== undefined) {
    settingsInput.beta_feedback_enabled = draft.beta_feedback_enabled;
  }
  if (draft.access_codes_enabled !== undefined) {
    settingsInput.access_codes_enabled = draft.access_codes_enabled;
  }
  if (draft.early_access_requests_enabled !== undefined) {
    settingsInput.early_access_requests_enabled =
      draft.early_access_requests_enabled;
  }
  if (draft.announcement_banner !== undefined) {
    settingsInput.announcement_banner = draft.announcement_banner;
  }
  if (draft.announcement_level !== undefined) {
    settingsInput.announcement_level = draft.announcement_level;
  }
  if (draft.announcement_audience !== undefined) {
    settingsInput.announcement_audience = draft.announcement_audience;
  }
  if (draft.announcement_cta_label !== undefined) {
    settingsInput.announcement_cta_label = draft.announcement_cta_label;
  }
  if (draft.announcement_cta_href !== undefined) {
    settingsInput.announcement_cta_href = draft.announcement_cta_href;
  }
  if (draft.announcement_expires_at !== undefined) {
    settingsInput.announcement_expires_at = draft.announcement_expires_at;
  }

  let updatedSettings: SystemSettings;
  if (Object.keys(settingsInput).length > 0) {
    updatedSettings = await updateSystemSettingsAction({
      input: settingsInput,
      operatorUserId: session.user.id,
      ipHash,
    });
  } else {
    updatedSettings = await getSystemSettings();
  }

  await withTransaction(async (client) => {
    await client.query(
      `DELETE FROM operator_sandbox_sessions
       WHERE session_id = $1
         AND operator_user_id = $2`,
      [session.sessionId, session.user.id],
    );

    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: session.user.id,
      actorUserId: session.user.id,
      eventType: "operator.sandbox_published",
      targetId: "system_settings:1",
      metadata: {
        published_maintenance_mode:
          settingsInput.maintenance_mode ?? null,
        published_signups_paused: settingsInput.signups_paused ?? null,
        published_guest_uploads_paused:
          settingsInput.guest_uploads_paused ?? null,
        published_has_announcement:
          settingsInput.announcement_banner !== undefined
            ? Boolean(settingsInput.announcement_banner)
            : null,
      },
      ipHash,
    });
  });

  invalidateSystemSettingsCache();
  return { settings: updatedSettings };
}
