"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldIcon } from "@/components/ui";
import {
  LEGAL_CONTACT_EMAIL,
  LEGAL_DOCUMENTS,
  LEGAL_REPORT_ABUSE_MAILTO,
} from "@/lib/legal/config";

export interface LegalSectionAnchor {
  readonly id: string;
  readonly label: string;
}

interface LegalSidebarNavProps {
  readonly sections: readonly LegalSectionAnchor[];
}

export function LegalSidebarNav({ sections }: LegalSidebarNavProps) {
  const pathname = usePathname();

  return (
    <aside
      aria-label="Legal policies and contents"
      className="space-y-6 lg:sticky lg:top-24 lg:self-start print:hidden"
    >
      <div className="rounded-xl border border-border bg-surface p-4 shadow-2xs">
        <p className="text-xs font-semibold text-fg">Legal &amp; compliance</p>
        <nav aria-label="Gateward legal documents" className="mt-3 space-y-1">
          {LEGAL_DOCUMENTS.map((doc) => {
            const active = pathname === doc.href;
            return (
              <Link
                key={doc.slug}
                href={doc.href}
                aria-current={active ? "page" : undefined}
                className={`block rounded-lg px-2.5 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "bg-accent/10 text-accent"
                    : "text-fg-secondary hover:bg-elevated hover:text-fg"
                }`}
              >
                {doc.title}
              </Link>
            );
          })}
        </nav>
      </div>

      {sections.length > 0 && (
        <div className="rounded-xl border border-border bg-surface p-4 shadow-2xs">
          <p className="text-xs font-semibold text-fg">On this page</p>
          <nav aria-label="Document sections" className="mt-3 space-y-1">
            {sections.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className="block rounded-md px-2 py-1 text-xs leading-snug text-muted transition-colors hover:bg-surface-subtle hover:text-fg"
              >
                {section.label}
              </a>
            ))}
          </nav>
        </div>
      )}

      <div className="rounded-xl border border-border bg-surface-subtle p-4 text-xs text-fg-secondary">
        <div className="flex items-center gap-2 font-medium text-fg">
          <ShieldIcon className="h-3.5 w-3.5 text-accent" />
          <span>Trust &amp; enforcement</span>
        </div>
        <div className="mt-2.5 flex flex-col gap-1.5">
          <Link href="/security" className="text-accent underline hover:text-accent-hover">
            Security architecture
          </Link>
          <a
            href={LEGAL_REPORT_ABUSE_MAILTO}
            className="text-accent underline hover:text-accent-hover"
          >
            Report abuse or DMCA
          </a>
          <a
            href={`mailto:${LEGAL_CONTACT_EMAIL}`}
            className="text-muted hover:text-fg"
          >
            {LEGAL_CONTACT_EMAIL}
          </a>
        </div>
      </div>
    </aside>
  );
}
