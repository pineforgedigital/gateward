import type { Metadata } from "next";
import Link from "next/link";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import { BetaFeedbackForm } from "@/components/shared/BetaFeedbackForm";
import { Card, CardContent } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Beta Feedback | Gateward",
  description:
    "Share bug reports, UX notes, or feature ideas directly with the Gateward team during Free Open Beta.",
  openGraph: {
    title: "Beta Feedback | Gateward",
    description:
      "Report bugs or suggest improvements for Gateward during Free Open Beta.",
    type: "website",
  },
};

export default async function FeedbackPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <section className="border-b border-border/80 bg-surface gw-hero-backdrop">
        <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
          <MarketingBreadcrumbs
            items={[{ label: "Home", href: "/" }, { label: "Beta feedback" }]}
            className="mb-3 sm:mb-4"
          />
          <h1 className="font-display text-[1.75rem] leading-[1.16] font-semibold tracking-tight text-fg sm:text-4xl">
            Share beta feedback
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-fg-secondary sm:text-base">
            Gateward is in Free Open Beta. Let us know what worked smoothly,
            what felt confusing on desktop or mobile, or what workflows you want
            to see next.
          </p>
        </div>
      </section>

      <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
        <Card variant="default" padding="lg">
          <CardContent className="p-0">
            <BetaFeedbackForm
              defaultEmail={session?.user.email ?? ""}
              pagePath="/feedback"
            />
          </CardContent>
        </Card>

        <p className="text-center text-xs leading-relaxed text-muted">
          Need direct support or team early access? Visit{" "}
          <Link href="/contact" className="text-accent underline hover:text-accent-hover">
            Contact Us
          </Link>
          . To flag abusive or prohibited links, use our{" "}
          <Link href="/report" className="text-accent underline hover:text-accent-hover">
            Report Abuse
          </Link>{" "}
          portal.
        </p>
      </div>
    </div>
  );
}
