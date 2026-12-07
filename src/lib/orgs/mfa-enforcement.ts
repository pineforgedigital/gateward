import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { query } from "@/lib/db";
import { jsonNoStore } from "@/lib/transfers/responses";

export const ORG_MFA_ENROLL_URL = "/app/settings?tab=passkeys";

export interface UserMfaFactors {
  readonly totpEnabled: boolean;
  readonly passkeyCount: number;
}

export interface NonCompliantMfaOrg {
  readonly id: string;
  readonly name: string;
}

interface QueryableRunner {
  query<R extends QueryResultRow = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<R>>;
}

function resolveRunner(client?: PoolClient): QueryableRunner {
  if (client) {
    return client as unknown as QueryableRunner;
  }
  return query as unknown as QueryableRunner;
}

/**
 * Pure compliance evaluator: Gateward org MFA policy is satisfied by EITHER
 * an active Authenticator App (TOTP) OR at least one enrolled WebAuthn Passkey.
 */
export function evaluateUserMfaCompliance(factors: UserMfaFactors): boolean {
  return factors.totpEnabled || factors.passkeyCount > 0;
}

export function orgMfaRequiredResponse(organizationId: string): Response {
  return jsonNoStore(
    {
      error:
        "Your organization requires a Passkey or Authenticator App (MFA) before accessing organization resources.",
      code: "ORG_MFA_REQUIRED",
      organization_id: organizationId,
      enroll_url: ORG_MFA_ENROLL_URL,
    },
    403,
  );
}

export function orgMfaPolicyLockResponse(orgNames: readonly string[]): Response {
  const listLabel =
    orgNames.length > 0 ? ` (${orgNames.join(", ")})` : "";
  return jsonNoStore(
    {
      error: `Cannot remove your last MFA factor while an active organization${listLabel} requires member MFA. Enroll another Passkey or leave the organization first.`,
      code: "ORG_MFA_POLICY_LOCK",
      organization_names: orgNames,
    },
    409,
  );
}

export async function getUserMfaFactorCounts(
  userId: string,
  client?: PoolClient,
): Promise<UserMfaFactors> {
  const runner = resolveRunner(client);
  const res = await runner.query<{
    totp_enabled: boolean;
    passkey_count: string;
  }>(
    `SELECT
       EXISTS (
         SELECT 1
         FROM user_totp_mfa
         WHERE user_id = $1
           AND enabled_at IS NOT NULL
       ) AS totp_enabled,
       (
         SELECT COUNT(*)::text
         FROM passkeys
         WHERE user_id = $1
       ) AS passkey_count`,
    [userId],
  );
  const row = res.rows[0];
  return {
    totpEnabled: Boolean(row?.totp_enabled),
    passkeyCount: Number.parseInt(row?.passkey_count ?? "0", 10) || 0,
  };
}

export async function isUserMfaCompliant(
  userId: string,
  client?: PoolClient,
): Promise<boolean> {
  const factors = await getUserMfaFactorCounts(userId, client);
  return evaluateUserMfaCompliance(factors);
}

/**
 * Enforces `org_policies.require_member_mfa` for org-scoped routes/keys.
 * No-ops when `organizationId` is null or when the org does not require member MFA.
 */
export async function assertOrgMemberMfa(
  userId: string,
  organizationId: string | null | undefined,
  client?: PoolClient,
): Promise<Response | null> {
  if (!organizationId) {
    return null;
  }

  const runner = resolveRunner(client);
  const policyRes = await runner.query<{
    require_member_mfa: boolean;
    mfa_compliant: boolean;
  }>(
    `SELECT
       COALESCE((
         SELECT op.require_member_mfa
         FROM org_policies op
         WHERE op.organization_id = $1
         LIMIT 1
       ), FALSE) AS require_member_mfa,
       (
         EXISTS (
           SELECT 1
           FROM user_totp_mfa tm
           WHERE tm.user_id = $2
             AND tm.enabled_at IS NOT NULL
         )
         OR EXISTS (
           SELECT 1
           FROM passkeys pk
           WHERE pk.user_id = $2
         )
       ) AS mfa_compliant`,
    [organizationId, userId],
  );

  const row = policyRes.rows[0];
  if (row?.require_member_mfa && !row.mfa_compliant) {
    return orgMfaRequiredResponse(organizationId);
  }
  return null;
}

/**
 * Lists active organizations enforcing `require_member_mfa = TRUE` for a user
 * who does not yet have an active Passkey or TOTP authenticator enrolled.
 */
export async function listUserMfaNonCompliantOrgs(
  userId: string,
  client?: PoolClient,
): Promise<NonCompliantMfaOrg[]> {
  const compliant = await isUserMfaCompliant(userId, client);
  if (compliant) {
    return [];
  }

  const runner = resolveRunner(client);
  const res = await runner.query<{ id: string; name: string }>(
    `SELECT o.id, o.name
     FROM organization_members om
     JOIN organizations o ON o.id = om.organization_id
     JOIN org_policies op ON op.organization_id = om.organization_id
     WHERE om.user_id = $1
       AND om.status = 'active'
       AND op.require_member_mfa = TRUE
     ORDER BY o.name ASC`,
    [userId],
  );
  return res.rows;
}

/**
 * Prevents a user from removing their last qualifying MFA factor while an active
 * organization policy requires member MFA.
 */
export async function assertCanDisableMfaFactor(
  userId: string,
  removing: "totp" | "passkey",
  client?: PoolClient,
): Promise<Response | null> {
  const factors = await getUserMfaFactorCounts(userId, client);
  const remainingCompliant = evaluateUserMfaCompliance({
    totpEnabled: removing === "totp" ? false : factors.totpEnabled,
    passkeyCount:
      removing === "passkey"
        ? Math.max(0, factors.passkeyCount - 1)
        : factors.passkeyCount,
  });

  if (remainingCompliant) {
    return null;
  }

  const runner = resolveRunner(client);
  const enforcingRes = await runner.query<{ name: string }>(
    `SELECT o.name
     FROM organization_members om
     JOIN organizations o ON o.id = om.organization_id
     JOIN org_policies op ON op.organization_id = om.organization_id
     WHERE om.user_id = $1
       AND om.status = 'active'
       AND op.require_member_mfa = TRUE
     ORDER BY o.name ASC`,
    [userId],
  );

  if (enforcingRes.rows.length > 0) {
    return orgMfaPolicyLockResponse(
      enforcingRes.rows.map((r: { name: string }) => r.name),
    );
  }
  return null;
}