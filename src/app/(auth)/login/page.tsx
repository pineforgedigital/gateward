import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";

export const metadata: Metadata = {
  title: "Sign in | Gateward",
  description:
    "Sign in to your Gateward zero-knowledge workspace using a passkey or split-key password.",
  alternates: {
    canonical: "/login",
  },
};

interface LoginPageProps {
  searchParams?: Promise<{ email?: string | string[] }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const resolved = searchParams ? await searchParams : undefined;
  const rawEmail = Array.isArray(resolved?.email)
    ? resolved?.email[0]
    : resolved?.email;
  const initialEmail =
    typeof rawEmail === "string" ? rawEmail.trim().slice(0, 254) : "";

  return (
    <AuthShell
      secondaryLinkHref="/signup"
      secondaryLinkLabel="Create Account"
      maxWidth="md"
    >
      <LoginForm initialEmail={initialEmail} />
    </AuthShell>
  );
}
