import { AuthShell } from "@/components/auth/AuthShell";
import { RecoveryForm } from "@/components/auth/RecoveryForm";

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
