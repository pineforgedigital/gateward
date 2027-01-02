import type { Metadata } from "next";
import { OperatorFeedbackConsole } from "@/components/operator/OperatorFeedbackConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorBetaFeedback } from "@/lib/operator/feedback";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Beta Feedback",
};

interface OperatorFeedbackPageProps {
  searchParams?: Promise<{ q?: string | string[] }>;
}

export default async function OperatorFeedbackPage({
  searchParams,
}: OperatorFeedbackPageProps) {
  await requireUnlockedOperatorPage("/operator/feedback");
  const resolved = searchParams ? await searchParams : undefined;
  const rawQ = Array.isArray(resolved?.q) ? resolved?.q[0] : resolved?.q;
  const initialQuery = (rawQ ?? "").trim().slice(0, 120);
  const initialData = await listOperatorBetaFeedback({
    q: initialQuery,
    limit: 50,
    offset: 0,
  });

  return (
    <OperatorFeedbackConsole
      initialData={initialData}
      initialQuery={initialQuery}
    />
  );
}
