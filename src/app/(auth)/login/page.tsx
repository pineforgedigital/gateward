import { AuthShell } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";

export default function LoginPage() {
  return (
    <AuthShell
      secondaryLinkHref="/signup"
      secondaryLinkLabel="Create Account"
      maxWidth="md"
    >
      <LoginForm />
    </AuthShell>
  );
}
