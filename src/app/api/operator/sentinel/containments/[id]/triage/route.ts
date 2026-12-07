import { z } from "zod";
import {
  abuseUuidSchema,
  stripFragmentKeysFromText,
} from "@/lib/abuse/validation";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { requireOperatorApiSession } from "@/lib/operator/auth";
import { requireOperatorStepUp } from "@/lib/operator/step-up";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforceUserRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import {
  getSentinelContainmentById,
  triageSentinelContainment,
} from "@/lib/sentinel/repository";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

const triageContainmentSchema = z.object({
  action: z.enum(["lift", "confirm_threat", "false_positive"]),
  note: z
    .string()
    .max(200)
    .optional()
    .transform((val) =>
      val === undefined ? undefined : stripFragmentKeysFromText(val).sanitized,
    ),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const auth = await requireOperatorApiSession(request);
  if (!auth.ok) return auth.response;

  const limited = await enforceUserRateLimit(
    auth.session.user.id,
    RATE_LIMITS.operatorAction,
  );
  if (limited) return limited;

  const { id } = await context.params;
  if (!abuseUuidSchema.safeParse(id).success) {
    return jsonNoStore({ error: "Invalid containment identifier." }, 400);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = triageContainmentSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error:
          parsed.error.issues[0]?.message ??
          "Invalid containment triage payload.",
      },
      400,
    );
  }

  if (parsed.data.action === "false_positive") {
    const stepUp = requireOperatorStepUp(auth.session);
    if (!stepUp.ok) return stepUp.response;
  }

  const existing = await getSentinelContainmentById(id);
  if (!existing) {
    return jsonNoStore({ error: "Sentinel containment not found." }, 404);
  }

  const updated =
    (await triageSentinelContainment({
      containmentId: id,
      triagedByUserId: auth.session.user.id,
      action: parsed.data.action,
      note: parsed.data.note,
      suppressionMinutes: 60,
    })) ?? existing;

  const ipHash = hashClientIp(request);
  await withTransaction(async (client) => {
    await insertGovernanceAuditEvent(client, {
      scopeType: "user",
      scopeId: auth.session.user.id,
      actorUserId: auth.session.user.id,
      eventType: "operator.report_triaged",
      targetId: id,
      metadata: {
        sentinel_action: parsed.data.action,
        containment_id: id,
        rule_key: updated.ruleKey,
        target_type: updated.targetType,
        resulting_state: updated.state,
        triage_status: updated.triageStatus ?? "unreviewed",
        suppress_until: updated.suppressUntil ?? null,
      },
      ipHash,
    });
  });

  return jsonNoStore({ ok: true, containment: updated });
}
