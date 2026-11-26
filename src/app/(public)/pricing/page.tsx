import type { Metadata } from "next";
import { PricingSection } from "@/components/public/PricingSection";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pricing — Gateward",
  description:
    "Transparent SaaS pricing for Gateward zero-knowledge encrypted file & secret transfers.",
};

export default async function PricingPage() {
  const session = await getCurrentSession();

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-12">
      <PricingSection isAuthenticated={Boolean(session)} />
    </div>
  );
}
