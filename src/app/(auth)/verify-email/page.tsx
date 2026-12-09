import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { VerifyEmailForm } from "@/components/auth/VerifyEmailForm";

export const metadata: Metadata = {
  title: "Verify Email — Gateward",
  description: "Confirm your updated Gateward account email address.",
};

export default function VerifyEmailPage() {
  return (
    <AuthShell
      secondaryLinkHref="/login"
      secondaryLinkLabel="Sign In"
      maxWidth="md"
    >
      <VerifyEmailForm />
    </AuthShell>
  );
}
