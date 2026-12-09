import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { RecoveryForm } from "@/components/auth/RecoveryForm";

export const metadata: Metadata = {
  title: "Account Recovery — Gateward",
  description:
    "Recover access to your Gateward workspace using a Recovery Key, Passkey, or verified email reset.",
};

export default function RecoveryPage() {
  return (
    <AuthShell
      secondaryLinkHref="/login"
      secondaryLinkLabel="Sign In"
      maxWidth="lg"
    >
      <RecoveryForm />
    </AuthShell>
  );
}
