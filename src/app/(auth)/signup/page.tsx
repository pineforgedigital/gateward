import { AuthShell } from "@/components/auth/AuthShell";
import { SignupForm } from "@/components/auth/SignupForm";

interface SignupPageProps {
  searchParams?: Promise<{
    plan?: string | string[];
    interval?: string | string[];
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

  const selectedPlan =
    rawPlan === "pro" || rawPlan === "team" ? rawPlan : null;
  const selectedInterval =
    rawInterval === "monthly" || rawInterval === "yearly" ? rawInterval : null;

  return (
    <AuthShell
      secondaryLinkHref="/login"
      secondaryLinkLabel="Sign In"
      maxWidth="lg"
    >
      <SignupForm
        selectedPlan={selectedPlan}
        selectedInterval={selectedInterval}
      />
    </AuthShell>
  );
}
