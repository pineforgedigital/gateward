"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { MarketingSection } from "@/components/public/marketing/MarketingPrimitives";
import {
  Button,
  buttonStyles,
  ChevronRightIcon,
  EmptyState,
  ExternalLinkIcon,
  HelpCircleIcon,
  Input,
} from "@/components/ui";

export interface HelpTopicCta {
  readonly label: string;
  readonly href: string;
  readonly external?: boolean;
}

export interface HelpTopic {
  readonly q: string;
  readonly a: string;
  readonly cta?: HelpTopicCta;
}

function HelpTopicList({
  topics,
  isItemOpen,
  toggleItemOpen,
}: {
  readonly topics: readonly HelpTopic[];
  readonly isItemOpen: (itemKey: string) => boolean;
  readonly toggleItemOpen: (itemKey: string) => void;
}) {
  return (
    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card">
      {topics.map((item) => (
        <details key={item.q} open={isItemOpen(item.q)} className="group">
          <summary
            onClick={(e) => {
              e.preventDefault();
              toggleItemOpen(item.q);
            }}
            className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-sm font-semibold text-fg transition-colors hover:bg-canvas/60 sm:px-6 sm:text-base"
          >
            <span>{item.q}</span>
            <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-90" />
          </summary>
          <div className="space-y-3 border-t border-border/70 bg-canvas/40 px-5 py-4 text-sm leading-relaxed text-fg-secondary sm:px-6">
            <p>{item.a}</p>
            {item.cta && (
              <div>
                {item.cta.external ? (
                  <a
                    href={item.cta.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonStyles({ variant: "secondary", size: "sm" })}
                  >
                    <span>{item.cta.label}</span>
                    <ExternalLinkIcon className="h-3.5 w-3.5" />
                  </a>
                ) : (
                  <Link
                    href={item.cta.href}
                    className={buttonStyles({ variant: "secondary", size: "sm" })}
                  >
                    {item.cta.label}
                  </Link>
                )}
              </div>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}

interface HelpCenterClientProps {
  readonly clientTopics: readonly HelpTopic[];
  readonly ownerTopics: readonly HelpTopic[];
}

type AudienceFilter = "all" | "clients" | "owners";

export function HelpCenterClient({
  clientTopics,
  ownerTopics,
}: HelpCenterClientProps) {
  const [query, setQuery] = useState("");
  const [audience, setAudience] = useState<AudienceFilter>("all");
  const [disclosureOverrides, setDisclosureOverrides] = useState<{
    queryKey: string;
    items: Record<string, boolean>;
  }>({ queryKey: "", items: {} });

  const normalizedQuery = query.trim().toLowerCase();

  const filteredClients = useMemo(() => {
    if (audience === "owners") return [];
    if (!normalizedQuery) return clientTopics;
    return clientTopics.filter(
      (item) =>
        item.q.toLowerCase().includes(normalizedQuery) ||
        item.a.toLowerCase().includes(normalizedQuery),
    );
  }, [audience, clientTopics, normalizedQuery]);

  const filteredOwners = useMemo(() => {
    if (audience === "clients") return [];
    if (!normalizedQuery) return ownerTopics;
    return ownerTopics.filter(
      (item) =>
        item.q.toLowerCase().includes(normalizedQuery) ||
        item.a.toLowerCase().includes(normalizedQuery),
    );
  }, [audience, ownerTopics, normalizedQuery]);

  const totalMatches = filteredClients.length + filteredOwners.length;

  function isItemOpen(itemKey: string): boolean {
    const overrides =
      disclosureOverrides.queryKey === normalizedQuery
        ? disclosureOverrides.items
        : {};
    if (Object.prototype.hasOwnProperty.call(overrides, itemKey)) {
      return Boolean(overrides[itemKey]);
    }
    return Boolean(normalizedQuery);
  }

  function toggleItemOpen(itemKey: string) {
    const overrides =
      disclosureOverrides.queryKey === normalizedQuery
        ? disclosureOverrides.items
        : {};
    const currentlyOpen = Object.prototype.hasOwnProperty.call(
      overrides,
      itemKey,
    )
      ? Boolean(overrides[itemKey])
      : Boolean(normalizedQuery);
    setDisclosureOverrides({
      queryKey: normalizedQuery,
      items: {
        ...overrides,
        [itemKey]: !currentlyOpen,
      },
    });
  }

  return (
    <>
      {/* Pure-HTML sticky filter & jump bar */}
      <div className="sticky top-[57px] z-20 border-b border-border bg-surface/90 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-4 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-medium text-muted">Filter topics:</span>
            {(
              [
                { id: "all", label: "All topics" },
                { id: "clients", label: "Clients & recipients" },
                { id: "owners", label: "Account & team owners" },
              ] as const
            ).map((pill) => {
              const active = audience === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAudience(pill.id)}
                  className={`cursor-pointer rounded-lg border px-3 py-1.5 font-medium transition-colors ${
                    active
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
            <Link
              href="/docs"
              className="rounded-lg border border-border bg-surface px-3 py-1.5 font-medium text-accent transition-colors hover:border-accent/50"
            >
              Developer docs →
            </Link>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-full sm:w-72">
              <Input
                type="search"
                aria-label="Search help topics"
                placeholder="Search e.g. PIN, ZIP, recovery, MFA..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="py-1.5 text-xs"
              />
            </div>
            <span className="shrink-0 text-xs tabular-nums text-muted">
              {totalMatches} {totalMatches === 1 ? "guide" : "guides"}
            </span>
          </div>
        </div>
      </div>

      {totalMatches === 0 ? (
        <MarketingSection tone="canvas">
          <EmptyState
            icon={<HelpCircleIcon className="h-5 w-5" />}
            title="No help guides match your search"
            description="Try searching a broader keyword like 'email', 'recovery', 'QR', or 'MFA', or browse all topics."
            action={
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setAudience("all");
                }}
              >
                Clear search
              </Button>
            }
          />
        </MarketingSection>
      ) : (
        <>
          {filteredClients.length > 0 && (
            <MarketingSection
              id="for-clients"
              copyableAnchor
              tone="canvas"
              eyebrow="For clients & recipients"
              title="Opening links, verifying codes, and uploading documents"
              description="You never need a Gateward login to open files someone sent you or submit documents into a checklist."
            >
              <HelpTopicList
                topics={filteredClients}
                isItemOpen={isItemOpen}
                toggleItemOpen={toggleItemOpen}
              />
            </MarketingSection>
          )}

          {filteredOwners.length > 0 && (
            <MarketingSection
              id="for-teams"
              copyableAnchor
              tone={filteredClients.length > 0 ? "white" : "canvas"}
              eyebrow="For account & team owners"
              title="Account recovery, deletion certificates, team rules & domains"
              description="Guides for managing your Gateward workspace, protecting account keys, and configuring firm portals."
            >
              <HelpTopicList
                topics={filteredOwners}
                isItemOpen={isItemOpen}
                toggleItemOpen={toggleItemOpen}
              />
              <p className="mt-6 text-xs text-fg-secondary">
                Still need help with an account, billing question, or abuse
                report? Visit our{" "}
                <Link href="/contact" className="text-accent underline">
                  Contact page
                </Link>{" "}
                or email{" "}
                <a
                  href="mailto:support@gateward.dev"
                  className="text-accent underline"
                >
                  support@gateward.dev
                </a>
                .
              </p>
            </MarketingSection>
          )}
        </>
      )}
    </>
  );
}
