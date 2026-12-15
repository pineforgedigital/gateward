import type { Metadata } from "next";
import { OperatorFeedbackConsole } from "@/components/operator/OperatorFeedbackConsole";
import { requireUnlockedOperatorPage } from "@/lib/operator/auth";
import { listOperatorBetaFeedback } from "@/lib/operator/feedback";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Beta Feedback",
};

export default async function OperatorFeedbackPage() {
  await requireUnlockedOperatorPage("/operator/feedback");
  const initialData = await listOperatorBetaFeedback({ limit: 50, offset: 0 });

  return <OperatorFeedbackConsole initialData={initialData} />;
}
