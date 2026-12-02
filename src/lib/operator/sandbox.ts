import type { NextResponse } from "next/server";
import type { AuthenticatedSession } from "@/lib/auth/session";
import { query, withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { normalizePlanTier, type PlanTier } from "@/lib/entitlements/plans";
import { isVerifiedOperatorSession } from "@/lib/operator/auth";
import {
  OperatorActionError,
  updateSystemSettingsAction,
} from "@/lib/operator/service";
import {
  type AnnouncementLevel,
  getSystemSettings,
  hasConfiguredDatabase,
  invalidateSystemSettingsCache,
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
  maintenance_message?: string | null;
  maintenance_countdown_seconds?: number;
  signups_paused?: boolean;
  guest_uploads_paused?: boolean;
  announcement_banner?: string | null;
  announcement_level?: AnnouncementLevel;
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
    ...(input.signups_paused !== undefined
      ? { signups_paused: input.signups_paused }
      : {}),
    ...(input.guest_uploads_paused !== undefined
      ? { guest_uploads_paused: input.guest_uploads_paused }
      : {}),
    ...(input.announcement_banner !== undefined
      ? { announcement_banner: input.announcement_banner }
      : {}),
    ...(input.announcement_level !== undefined
      ? { announcement_level: input.announcement_level }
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
  ipHash: string;
}): Promise<{ readonly settings: SystemSettings }> {
  const { session, countdownSeconds, revokeNonOperatorSessions, ipHash } = params;
  const active = await getActiveOperatorSandbox(session);
  if (!active) {
    throw new OperatorActionError(404, "No active sandbox preview found.");
  }

  const draft = active.draft_settings;
  const settingsInput: {
    maintenance_mode?: boolean;
    maintenance_message?: string | null;
    countdown_seconds?: number;
    maintenance_revoke_sessions?: boolean;
    signups_paused?: boolean;
    guest_uploads_paused?: boolean;
    announcement_banner?: string | null;
    announcement_level?: AnnouncementLevel;
  } = {};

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
  if (draft.maintenance_message !== undefined) {
    settingsInput.maintenance_message = draft.maintenance_message;
  }
  if (draft.signups_paused !== undefined) {
    settingsInput.signups_paused = draft.signups_paused;
  }
  if (draft.guest_uploads_paused !== undefined) {
    settingsInput.guest_uploads_paused = draft.guest_uploads_paused;
  }
  if (draft.announcement_banner !== undefined) {
    settingsInput.announcement_banner = draft.announcement_banner;
  }
  if (draft.announcement_level !== undefined) {
    settingsInput.announcement_level = draft.announcement_level;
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
