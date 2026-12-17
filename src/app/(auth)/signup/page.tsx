import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignupForm } from "@/components/auth/SignupForm";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import { signupVerificationTokenSchema } from "@/lib/auth/validation";
import { isFreeOpenBetaEnabled } from "@/lib/billing/provider";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create Account | Gateward",
  description:
    "Create a free Gateward zero-knowledge account to send encrypted files, create File Requests, and open Client Rooms.",
  alternates: {
    canonical: "/signup",
  },
};

interface SignupPageProps {
  searchParams?: Promise<{
    plan?: string | string[];
    interval?: string | string[];
    orgInvite?: string | string[];
    email?: string | string[];
  }>;
}

export default async function SignupPage({ searchParams }: SignupPageProps) {
  const resolved = searchParams ? await searchParams : undefined;
  const rawPlan = Array.isArray(resolved?.plan)
    ? resolved?.plan[0]
    : resolved?.plan;
  const rawInterval = Array.isArray(resolved?.interval)
    ? resolved?.interval[0]
    : resolved?.interval;
  const rawOrgInvite = Array.isArray(resolved?.orgInvite)
    ? resolved?.orgInvite[0]
    : resolved?.orgInvite;
  const rawEmail = Array.isArray(resolved?.email)
    ? resolved?.email[0]
    : resolved?.email;
  const initialEmail =
    typeof rawEmail === "string" ? rawEmail.trim().slice(0, 254) : "";

  const openBetaMode = isFreeOpenBetaEnabled();
  const selectedPlan =
    !openBetaMode && (rawPlan === "pro" || rawPlan === "team")
      ? rawPlan
      : null;
  const selectedInterval =
    !openBetaMode && (rawInterval === "monthly" || rawInterval === "yearly")
      ? rawInterval
      : null;

  let orgInviteToken: string | null = null;
  let invitedOrg: {
    organizationName: string;
    role: string;
    email: string;
  } | null = null;
  let inviteExpiredOrInvalid = false;

  if (typeof rawOrgInvite === "string" && rawOrgInvite.trim().length > 0) {
    const validToken = signupVerificationTokenSchema.safeParse(
      rawOrgInvite.trim(),
    );
    if (validToken.success) {
      const tokenHash = hashOpaqueToken(validToken.data);
      const inviteRes = await query<{
        organization_name: string;
        role: string;
        email: string;
      }>(
        `SELECT o.name AS organization_name, oei.role, oei.email
         FROM organization_email_invites oei
         JOIN organizations o ON o.id = oei.organization_id
         WHERE oei.token_hash = $1
           AND oei.status = 'pending'
           AND oei.expires_at > NOW()
         LIMIT 1`,
        [tokenHash],
      ).catch(() => null);
      const row = inviteRes?.rows[0];
      if (row) {
        orgInviteToken = validToken.data;
        invitedOrg = {
          organizationName: row.organization_name,
          role: row.role,
          email: row.email,
        };
      } else {
        inviteExpiredOrInvalid = true;
      }
    } else {
      inviteExpiredOrInvalid = true;
    }
  }

  return (
    <AuthShell
      secondaryLinkHref="/login"
      secondaryLinkLabel="Sign In"
      maxWidth="lg"
    >
      <SignupForm
        initialEmail={initialEmail}
        selectedPlan={selectedPlan}
        selectedInterval={selectedInterval}
        orgInviteToken={orgInviteToken}
        invitedOrg={invitedOrg}
        inviteExpiredOrInvalid={inviteExpiredOrInvalid}
      />
    </AuthShell>
  );
}
