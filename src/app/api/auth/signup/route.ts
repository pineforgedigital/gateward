import { encodeBase64Url, decodeBase64Url } from "@/lib/crypto";
import { withTransaction } from "@/lib/db";
import { insertGovernanceAuditEvent } from "@/lib/db/governance-audit";
import { hashAuthVerifier } from "@/lib/auth/password";
import { createSession, setSessionCookie } from "@/lib/auth/session";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import { signupSchema } from "@/lib/auth/validation";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import { sendEmailWithRetryFallback } from "@/lib/email/delivery";
import { resolveNotificationOrigin } from "@/lib/email/notifications";
import { renderWelcomeAccountEmail } from "@/lib/email/templates";
import { LEGAL_TERMS_VERSION } from "@/lib/legal/config";
import { issueSignupAccessCodeForUser } from "@/lib/operator/access-codes";
import { getEffectiveSystemSettingsForRequest } from "@/lib/operator/auth";
import {
  isEmailDomainBlocked,
  isIpHashBlocked,
} from "@/lib/operator/blocklist";
import { hashClientIp } from "@/lib/security/ip-hash";
import { enforcePow } from "@/lib/security/pow";
import { enforceIpRateLimit, RATE_LIMITS } from "@/lib/security/rate-limit";
import { emitSentinelSignal } from "@/lib/sentinel/runtime";
import { jsonNoStore } from "@/lib/transfers/responses";

export const dynamic = "force-dynamic";

interface SignupOutcome {
  user: InsertedUserRow;
  joinedOrganizations: Array<{ id: string; name: string; role: string }>;
}

interface PendingOrgEmailInviteRow {
  id: string;
  organization_id: string;
  organization_name: string;
  role: "admin" | "member";
  token_hash: string;
  invited_by: string | null;
}

class SignupTokenInvalidError extends Error {}

interface InsertedUserRow {
  id: string;
  email: string;
  first_name: string | null;
  last_name: string | null;
  public_key: Buffer;
  email_verified_at: Date | null;
  created_at: Date;
}

interface ConsumedOtpRow {
  id: string;
  email: string;
  first_name: string;
  last_name: string;
}

export async function POST(request: Request): Promise<Response> {
  const { effective: settings, operator } =
    await getEffectiveSystemSettingsForRequest(request);
  if (settings.signupsPaused) {
    return jsonNoStore(
      {
        error:
          "New account signups are temporarily paused. Please try again later.",
        code: "SIGNUPS_PAUSED",
      },
      503,
    );
  }

  if (
    !operator.isVerifiedOperator &&
    (await isIpHashBlocked(hashClientIp(request)))
  ) {
    return jsonNoStore(
      {
        error: "Access from this network has been restricted.",
        code: "IP_BLOCKED",
      },
      403,
    );
  }

  const limited = await enforceIpRateLimit(request, RATE_LIMITS.auth);
  if (limited) return limited;

  const powBlocked = await enforcePow(request, "auth_signup");
  if (powBlocked) return powBlocked;

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: "Invalid JSON request body." }, 400);
  }

  const parsed = signupSchema.safeParse(rawBody);
  if (!parsed.success) {
    return jsonNoStore(
      {
        error: parsed.error.issues[0]?.message ?? "Invalid signup parameters.",
      },
      400,
    );
  }

  const {
    email,
    signup_verification_token,
    org_invite_token,
    auth_verifier,
    kdf_salt,
    public_key,
    encrypted_private_key,
    recovery_encrypted_private_key,
  } = parsed.data;

  if (await isEmailDomainBlocked(email)) {
    return jsonNoStore(
      {
        error: "Signups from this email domain are not permitted.",
        code: "EMAIL_DOMAIN_BLOCKED",
      },
      403,
    );
  }

  const tokenHash = hashOpaqueToken(signup_verification_token);
  const matchedOrgInviteHash = org_invite_token
    ? hashOpaqueToken(org_invite_token)
    : null;
  const passwordVerifierHash = await hashAuthVerifier(auth_verifier);
  const ipHash = hashClientIp(request);

  let signupOutcome: SignupOutcome | undefined;
  try {
    signupOutcome = await withTransaction(async (client) => {
      // Atomically consume the single-use verified email token inside the user creation transaction.
      const consumedRes = await client.query<ConsumedOtpRow>(
        `UPDATE signup_email_otps
         SET consumed_at = NOW()
         WHERE verification_token_hash = $1
           AND email = $2
           AND verified_at IS NOT NULL
           AND consumed_at IS NULL
           AND token_expires_at > NOW()
         RETURNING id, email, first_name, last_name`,
        [tokenHash, email],
      );

      const consumed = consumedRes.rows[0];
      if (!consumed) {
        throw new SignupTokenInvalidError(
          "Email verification session expired or already used.",
        );
      }

      const signedUpDuringBeta = isFreeOpenBetaEnabled();
      const result = await client.query<InsertedUserRow>(
        `INSERT INTO users (
           email,
           first_name,
           last_name,
           password_verifier_hash,
           kdf_salt,
           public_key,
           encrypted_private_key,
           recovery_encrypted_private_key,
           email_verified_at,
           terms_accepted_at,
           terms_version,
           signed_up_during_beta
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NOW(), $9, $10)
         RETURNING id, email, first_name, last_name, public_key, email_verified_at, created_at`,
        [
          consumed.email,
          consumed.first_name,
          consumed.last_name,
          passwordVerifierHash,
          Buffer.from(decodeBase64Url(kdf_salt)),
          Buffer.from(decodeBase64Url(public_key)),
          Buffer.from(decodeBase64Url(encrypted_private_key)),
          Buffer.from(decodeBase64Url(recovery_encrypted_private_key)),
          LEGAL_TERMS_VERSION,
          signedUpDuringBeta,
        ],
      );
      const created = result.rows[0];
      if (!created) {
        return undefined;
      }

      await client.query(
        `INSERT INTO user_keys (
           user_id,
           version,
           public_key,
           encrypted_private_key,
           recovery_encrypted_private_key,
           status
         )
         VALUES ($1, 1, $2, $3, $4, 'active')`,
        [
          created.id,
          Buffer.from(decodeBase64Url(public_key)),
          Buffer.from(decodeBase64Url(encrypted_private_key)),
          Buffer.from(decodeBase64Url(recovery_encrypted_private_key)),
        ],
      );

      const pendingInvitesRes = await client.query<PendingOrgEmailInviteRow>(
        `SELECT
           oei.id,
           oei.organization_id,
           o.name AS organization_name,
           oei.role,
           oei.token_hash,
           oei.invited_by
         FROM organization_email_invites oei
         JOIN organizations o ON o.id = oei.organization_id
         WHERE oei.email = $1
           AND oei.status = 'pending'
           AND oei.expires_at > NOW()
         FOR UPDATE OF oei`,
        [consumed.email],
      );

      const joinedOrganizations: Array<{
        id: string;
        name: string;
        role: string;
      }> = [];

      for (const invite of pendingInvitesRes?.rows ?? []) {
        const autoAccept =
          matchedOrgInviteHash !== null &&
          invite.token_hash === matchedOrgInviteHash;
        const memberStatus = autoAccept ? "active" : "pending";
        await client.query(
          `INSERT INTO organization_members (
             organization_id,
             user_id,
             role,
             status,
             invited_by,
             joined_at
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (organization_id, user_id) DO NOTHING`,
          [
            invite.organization_id,
            created.id,
            invite.role,
            memberStatus,
            invite.invited_by,
            autoAccept ? new Date() : null,
          ],
        );

        await client.query(
          `UPDATE organization_email_invites
           SET status = 'accepted',
               accepted_at = NOW()
           WHERE id = $1`,
          [invite.id],
        );

        if (autoAccept) {
          await insertGovernanceAuditEvent(client, {
            scopeType: "org",
            scopeId: invite.organization_id,
            actorUserId: created.id,
            eventType: "member.joined",
            targetId: created.id,
            metadata: {
              role: invite.role,
              invite_id: invite.id,
            },
            ipHash,
          });
          joinedOrganizations.push({
            id: invite.organization_id,
            name: invite.organization_name,
            role: invite.role,
          });
        }
      }

      return {
        user: created,
        joinedOrganizations,
      };
    });
  } catch (error) {
    if (error instanceof SignupTokenInvalidError) {
      void emitSentinelSignal({
        signalType: "auth.login_failed",
        severity: "low",
        routeKey: "POST /api/auth/signup",
        statusCode: 401,
        ruleKey: "auth.credential_stuffing",
        actor: operator.isVerifiedOperator
          ? { isVerifiedOperator: true }
          : undefined,
        ipHash,
        targetType: "ip_hash",
        targetId: ipHash,
        metadata: { reason: "invalid_signup_token" },
      }).catch(() => undefined);
      return jsonNoStore(
        {
          error:
            "Your email verification session has expired or was already used. Please verify your email again.",
          code: "INVALID_SIGNUP_TOKEN",
        },
        401,
      );
    }
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505"
    ) {
      return jsonNoStore(
        { error: "An account with this email already exists." },
        409,
      );
    }
    throw error;
  }

  const createdUser = signupOutcome?.user;
  if (!createdUser || !signupOutcome) {
    return jsonNoStore({ error: "Failed to create account." }, 500);
  }

  const session = await createSession(createdUser.id, request);
  const origin = resolveNotificationOrigin(request);
  const issuedTrialCode = await issueSignupAccessCodeForUser({
    userId: createdUser.id,
    email: createdUser.email,
    signedUpDuringBeta: isFreeOpenBetaEnabled(),
    joinedOrganization: signupOutcome.joinedOrganizations.length > 0,
    settings,
  }).catch(() => null);

  void sendEmailWithRetryFallback(
    renderWelcomeAccountEmail({
      to: createdUser.email,
      firstName: createdUser.first_name,
      workspaceUrl: `${origin}/app`,
      helpUrl: `${origin}/help`,
      trialCode: issuedTrialCode
        ? {
            code: issuedTrialCode.code,
            planTier: issuedTrialCode.plan_tier,
            durationDays: issuedTrialCode.duration_days,
            expiresAt: issuedTrialCode.expires_at,
            redeemUrl: `${origin}/app/billing?code=${encodeURIComponent(issuedTrialCode.code)}`,
          }
        : null,
    }),
  ).catch(() => undefined);

  const response = jsonNoStore(
    {
      user: {
        id: createdUser.id,
        email: createdUser.email,
        firstName: createdUser.first_name,
        lastName: createdUser.last_name,
        emailVerifiedAt: createdUser.email_verified_at
          ? createdUser.email_verified_at.toISOString()
          : null,
        publicKeyBase64Url: encodeBase64Url(
          new Uint8Array(createdUser.public_key),
        ),
        createdAt: createdUser.created_at.toISOString(),
      },
      joined_organizations: signupOutcome.joinedOrganizations,
    },
    201,
  );
  setSessionCookie(response, session.token, session.expiresAt);
  return response;
}
