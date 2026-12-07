import Link from "next/link";
import type { ReactNode } from "react";
import { LegalSidebarNav, type LegalSectionAnchor } from "@/components/legal/LegalSidebarNav";
import { MarketingBreadcrumbs } from "@/components/public/marketing/MarketingPrimitives";
import { Badge, Card } from "@/components/ui";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
  LEGAL_EFFECTIVE_DATE_DISPLAY,
  LEGAL_ENTITY_NAME,
  LEGAL_LAST_UPDATED_DISPLAY,
  LEGAL_PLATFORM_NAME,
  LEGAL_PLATFORM_URL,
  type LegalDocumentMeta,
} from "@/lib/legal/config";

interface LegalDocumentLayoutProps {
  readonly currentSlug: LegalDocumentMeta["slug"];
  readonly title: string;
  readonly badgeLabel?: string;
  readonly sections: readonly LegalSectionAnchor[];
  readonly children: ReactNode;
}

export function LegalDocumentLayout({
  currentSlug,
  title,
  badgeLabel = "Legal Agreement",
  sections,
  children,
}: LegalDocumentLayoutProps) {
  const otherDocs = LEGAL_DOCUMENTS.filter((doc) => doc.slug !== currentSlug);

  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-10 sm:px-6 sm:py-12">
      <MarketingBreadcrumbs
        items={[
          { label: "Home", href: "/" },
          { label: "Legal" },
          { label: title },
        ]}
      />
      <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
        <LegalSidebarNav sections={sections} />

        <Card padding="lg" className="gw-animate-in sm:p-10 print:border-0 print:shadow-none">
          <article className="space-y-8">
            <header className="space-y-3 border-b border-warm-border/80 pb-6">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="accent" size="sm">
                  {badgeLabel}
                </Badge>
                <Badge variant="neutral" size="sm">
                  Last Updated: {LEGAL_LAST_UPDATED_DISPLAY}
                </Badge>
              </div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
                {title}
              </h1>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
                <span>
                  Effective Date:{" "}
                  <strong className="font-medium text-fg-secondary">
                    {LEGAL_EFFECTIVE_DATE_DISPLAY}
                  </strong>
                </span>
                <span>
                  Last Updated:{" "}
                  <strong className="font-medium text-fg-secondary">
                    {LEGAL_LAST_UPDATED_DISPLAY}
                  </strong>
                </span>
                <span>
                  Operator:{" "}
                  <strong className="font-medium text-fg-secondary">
                    {LEGAL_ENTITY_NAME}
                  </strong>
                </span>
                <span>
                  Platform:{" "}
                  <a
                    href={LEGAL_PLATFORM_URL}
                    className="text-accent underline hover:text-accent-hover"
                  >
                    {LEGAL_PLATFORM_NAME}
                  </a>
                </span>
                <span>
                  Contact:{" "}
                  <a
                    href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                    className="text-accent underline hover:text-accent-hover"
                  >
                    {LEGAL_CONTACT_EMAIL}
                  </a>
                </span>
              </div>
            </header>

            <div className="space-y-7 text-sm leading-relaxed text-fg-secondary">
              {children}
            </div>

            <footer className="border-t border-warm-border/80 pt-6 text-xs text-muted print:hidden">
              <p className="font-medium text-fg">Other Gateward legal policies</p>
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-2">
                {otherDocs.map((doc) => (
                  <Link
                    key={doc.slug}
                    href={doc.href}
                    className="text-accent underline hover:text-accent-hover"
                  >
                    {doc.title}
                  </Link>
                ))}
                <Link
                  href="/security"
                  className="text-accent underline hover:text-accent-hover"
                >
                  Security architecture
                </Link>
                <a
                  href={`mailto:${LEGAL_CONTACT_EMAIL}`}
                  className="text-accent underline hover:text-accent-hover"
                >
                  {LEGAL_CONTACT_EMAIL}
                </a>
              </div>
            </footer>
          </article>
        </Card>
      </div>
    </div>
  );
}
