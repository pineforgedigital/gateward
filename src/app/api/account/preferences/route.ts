import { z } from "zod";
import { getCurrentSession } from "@/lib/auth/session";
import { query } from "@/lib/db";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface PreferencesRow {
  vault_auto_lock_minutes: number;
  notify_on_transfer_viewed: boolean;
  notify_on_transfer_burned: boolean;
  notify_on_dropbox_submission: boolean;
  notify_on_attestation_completed: boolean;
  notify_on_room_item: boolean;
  notify_on_expiry_summary: boolean;
  onboarding_dismissed_at: Date | null;
  tour_completed_at: Date | null;
  emergency_kit_saved_at: Date | null;
  recovery_key_rotated_at: Date | null;
}

const updatePreferencesSchema = z
  .object({
    vault_auto_lock_minutes: z
      .union([z.literal(0), z.literal(15), z.literal(60)])
      .optional(),
    notify_on_transfer_viewed: z.boolean().optional(),
    notify_on_transfer_burned: z.boolean().optional(),
    notify_on_dropbox_submission: z.boolean().optional(),
    notify_on_attestation_completed: z.boolean().optional(),
    notify_on_room_item: z.boolean().optional(),
    notify_on_expiry_summary: z.boolean().optional(),
    onboarding_dismissed: z.boolean().optional(),
    tour_completed: z.boolean().optional(),
    mark_emergency_kit_saved: z.boolean().optional(),
  })
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one preference field is required.",
  );

function serializePreferences(row: PreferencesRow) {
  return {
    vault_auto_lock_minutes: row.vault_auto_lock_minutes,
    notify_on_transfer_viewed: row.notify_on_transfer_viewed,
    notify_on_transfer_burned: row.notify_on_transfer_burned,
    notify_on_dropbox_submission: row.notify_on_dropbox_submission,
    notify_on_attestation_completed: row.notify_on_attestation_completed,
    notify_on_room_item: row.notify_on_room_item,
    notify_on_expiry_summary: row.notify_on_expiry_summary,
    onboarding_dismissed_at: row.onboarding_dismissed_at
      ? row.onboarding_dismissed_at.toISOString()
      : null,
    tour_completed_at: row.tour_completed_at
      ? row.tour_completed_at.toISOString()
      : null,
    emergency_kit_saved_at: row.emergency_kit_saved_at
      ? row.emergency_kit_saved_at.toISOString()
      : null,
    recovery_key_rotated_at: row.recovery_key_rotated_at
      ? row.recovery_key_rotated_at.toISOString()
      : null,
  };
}

export async function GET(): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const res = await query<PreferencesRow>(
    `SELECT
       vault_auto_lock_minutes,
       notify_on_transfer_viewed,
       notify_on_transfer_burned,
       notify_on_dropbox_submission,
       notify_on_attestation_completed,
       notify_on_room_item,
       notify_on_expiry_summary,
       onboarding_dismissed_at,
       tour_completed_at,
       emergency_kit_saved_at,
       recovery_key_rotated_at
     FROM users
     WHERE id = $1
     LIMIT 1`,
    [session.user.id],
  );
  const row = res.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  return jsonNoStore({ preferences: serializePreferences(row) });
}

export async function PATCH(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session) {
    return jsonNoStore({ error: "Authentication required." }, 401);
  }

  const limited = await enforceUserRateLimit(
    session.user.id,
    RATE_LIMITS.labelUpdate,
  );
  if (limited) return limited;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = updatePreferencesSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ?? "Invalid account preference values.",
      },
      400,
    );
  }

  const d = parsed.data;
  const sets: string[] = ["updated_at = NOW()"];
  const values: unknown[] = [session.user.id];

  if (d.vault_auto_lock_minutes !== undefined) {
    values.push(d.vault_auto_lock_minutes);
    sets.push(`vault_auto_lock_minutes = $${values.length}`);
  }
  if (d.notify_on_transfer_viewed !== undefined) {
    values.push(d.notify_on_transfer_viewed);
    sets.push(`notify_on_transfer_viewed = $${values.length}`);
  }
  if (d.notify_on_transfer_burned !== undefined) {
    values.push(d.notify_on_transfer_burned);
    sets.push(`notify_on_transfer_burned = $${values.length}`);
  }
  if (d.notify_on_dropbox_submission !== undefined) {
    values.push(d.notify_on_dropbox_submission);
    sets.push(`notify_on_dropbox_submission = $${values.length}`);
  }
  if (d.notify_on_attestation_completed !== undefined) {
    values.push(d.notify_on_attestation_completed);
    sets.push(`notify_on_attestation_completed = $${values.length}`);
  }
  if (d.notify_on_room_item !== undefined) {
    values.push(d.notify_on_room_item);
    sets.push(`notify_on_room_item = $${values.length}`);
  }
  if (d.notify_on_expiry_summary !== undefined) {
    values.push(d.notify_on_expiry_summary);
    sets.push(`notify_on_expiry_summary = $${values.length}`);
  }
  if (d.onboarding_dismissed !== undefined) {
    sets.push(
      d.onboarding_dismissed
        ? `onboarding_dismissed_at = COALESCE(onboarding_dismissed_at, NOW())`
        : `onboarding_dismissed_at = NULL`,
    );
  }
  if (d.tour_completed !== undefined) {
    sets.push(
      d.tour_completed
        ? `tour_completed_at = COALESCE(tour_completed_at, NOW())`
        : `tour_completed_at = NULL`,
    );
  }
  if (d.mark_emergency_kit_saved === true) {
    sets.push(
      `emergency_kit_saved_at = COALESCE(emergency_kit_saved_at, NOW())`,
    );
  }

  const res = await query<PreferencesRow>(
    `UPDATE users
     SET ${sets.join(", ")}
     WHERE id = $1
     RETURNING
       vault_auto_lock_minutes,
       notify_on_transfer_viewed,
       notify_on_transfer_burned,
       notify_on_dropbox_submission,
       notify_on_attestation_completed,
       notify_on_room_item,
       notify_on_expiry_summary,
       onboarding_dismissed_at,
       tour_completed_at,
       emergency_kit_saved_at,
       recovery_key_rotated_at`,
    values,
  );
  const row = res.rows[0];
  if (!row) {
    return jsonNoStore({ error: "Account not found." }, 404);
  }

  return jsonNoStore({
    ok: true,
    preferences: serializePreferences(row),
  });
}
