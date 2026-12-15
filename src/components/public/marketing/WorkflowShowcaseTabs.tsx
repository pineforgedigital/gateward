"use client";

import Link from "next/link";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  DropboxMockup,
  MattersMockup,
  RoomsMockup,
  SendMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  ArrowRightIcon,
  buttonStyles,
  CheckIcon,
  FolderLockIcon,
  InboxIcon,
  MessageSquareLockIcon,
  SendIcon,
} from "@/components/ui";

type WorkflowId = "send" | "dropboxes" | "rooms" | "matters";

interface WorkflowItem {
  readonly id: WorkflowId;
  readonly tabLabel: string;
  readonly bestWhen: string;
  readonly title: string;
  readonly description: string;
  readonly highlights: readonly string[];
  readonly href: string;
  readonly ctaLabel: string;
  readonly icon: (cls: string) => ReactNode;
}

const WORKFLOW_ITEMS: readonly WorkflowItem[] = [
  {
    id: "send",
    tabLabel: "Send files & secrets",
    bestWhen: "Best for sharing passwords, bank details, or client packages",
    title: "One-click encrypted transfers with zero recipient signup",
    description:
      "Share a private link or let Gateward email your recipient a 6-digit verification link. Works for everyday secrets or client files, with camera metadata stripping, image redaction, watermarked previews, and Sign-Off Receipts.",
    highlights: [
      "Delete after viewing or set a 1-hour to 30-day timer",
      "15-second Undo-Send before emails leave our relay",
      "5-strike passcode lock and bot-proof opening screen",
    ],
    href: "/product/send",
    ctaLabel: "Explore Send",
    icon: (cls) => <SendIcon className={cls} />,
  },
  {
    id: "dropboxes",
    tabLabel: "File Requests",
    bestWhen: "Best when collecting checklists, IDs, or W-9s from external clients",
    title: "Guided upload checklists clients actually finish",
    description:
      "Give clients a clean, branded upload link without portal logins. Name each document slot, review submissions individually, request blurry-scan replacements, and let clients snap forms straight from their phone QR camera.",
    highlights: [
      "Named checklist slots with Approved & Replacement states",
      "Pure-SVG QR phone camera scan directly into any slot",
      "Pause intake or clone checklists anytime · Custom domains supported",
    ],
    href: "/product/dropboxes",
    ctaLabel: "Explore File Requests",
    icon: (cls) => <InboxIcon className={cls} />,
  },
  {
    id: "rooms",
    tabLabel: "Client Rooms",
    bestWhen: "Best when two parties need to trade notes and revisions back and forth",
    title: "Temporary two-way workspaces that burn cleanly when closed",
    description:
      "Replace endless email threads and stale shared drives with a focused temporary room. Both sides post encrypted notes and files, pause guest uploads or rotate PINs without losing history, and download everything as a local ZIP.",
    highlights: [
      "Bi-directional encrypted notes and large file uploads",
      "Rotate access PINs or pause guest uploads anytime",
      "Signed deletion certificate issued when closed or expired",
    ],
    href: "/product/rooms",
    ctaLabel: "Explore Client Rooms",
    icon: (cls) => <MessageSquareLockIcon className={cls} />,
  },
  {
    id: "matters",
    tabLabel: "Client Folders",
    bestWhen: "Best when organizing multiple transfers across an entire client engagement",
    title: "Keep client names private and close engagements in one click",
    description:
      "Group outbound transfers, File Requests, and Client Rooms under an encrypted Client Folder whose title Gateward never reads. Enforce org security rules, apply templates, and export offline-verifiable compliance packs.",
    highlights: [
      "Folder titles and client notes stay encrypted to your team",
      "Org-wide MFA, passcode, watermark, and retention rules",
      "One-click Close & burn sweeps every linked item together",
    ],
    href: "/product/matters",
    ctaLabel: "Explore Client Folders",
    icon: (cls) => <FolderLockIcon className={cls} />,
  },
];

function renderMockup(id: WorkflowId) {
  if (id === "send") return <SendMockup />;
  if (id === "dropboxes") return <DropboxMockup />;
  if (id === "rooms") return <RoomsMockup />;
  return <MattersMockup />;
}

const WORKFLOW_ACCENTS: Readonly<
  Record<
    WorkflowId,
    {
      readonly tabBorder: string;
      readonly textAccent: string;
      readonly iconBg: string;
      readonly dotBg: string;
    }
  >
> = {
  send: {
    tabBorder: "border-accent bg-surface text-accent gw-shadow-card",
    textAccent: "text-accent",
    iconBg: "bg-accent-soft text-accent",
    dotBg: "bg-accent",
  },
  dropboxes: {
    tabBorder: "border-sage bg-surface text-sage-fg gw-shadow-card",
    textAccent: "text-sage-fg",
    iconBg: "bg-sage-soft text-sage-fg",
    dotBg: "bg-sage",
  },
  rooms: {
    tabBorder: "border-info bg-surface text-info-fg gw-shadow-card",
    textAccent: "text-info-fg",
    iconBg: "bg-info-soft text-info-fg",
    dotBg: "bg-info",
  },
  matters: {
    tabBorder: "border-bronze bg-surface text-bronze-fg gw-shadow-card",
    textAccent: "text-bronze-fg",
    iconBg: "bg-bronze-soft text-bronze-fg",
    dotBg: "bg-bronze",
  },
};

export function WorkflowShowcaseTabs() {
  const [activeId, setActiveId] = useState<WorkflowId>("send");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeItem =
    WORKFLOW_ITEMS.find((item) => item.id === activeId) ?? WORKFLOW_ITEMS[0]!;
  const activeAccent = WORKFLOW_ACCENTS[activeItem.id];

  function handleTabKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIdx: number | null = null;
    if (event.key === "ArrowRight") {
      nextIdx = (index + 1) % WORKFLOW_ITEMS.length;
    } else if (event.key === "ArrowLeft") {
      nextIdx = (index - 1 + WORKFLOW_ITEMS.length) % WORKFLOW_ITEMS.length;
    } else if (event.key === "Home") {
      nextIdx = 0;
    } else if (event.key === "End") {
      nextIdx = WORKFLOW_ITEMS.length - 1;
    }
    if (nextIdx === null) return;

    event.preventDefault();
    const target = WORKFLOW_ITEMS[nextIdx];
    if (target) {
      setActiveId(target.id);
      tabRefs.current[nextIdx]?.focus();
    }
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div
        role="tablist"
        aria-label="Explore Gateward workflows"
        className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap"
      >
        {WORKFLOW_ITEMS.map((item, idx) => {
          const selected = item.id === activeId;
          const itemAccent = WORKFLOW_ACCENTS[item.id];
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`workflow-tab-${item.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`workflow-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveId(item.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-all sm:justify-start sm:px-4 sm:text-sm ${
                selected
                  ? itemAccent.tabBorder
                  : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:text-fg"
              }`}
            >
              {item.icon(
                `h-4 w-4 shrink-0 ${selected ? itemAccent.textAccent : "text-muted"}`,
              )}
              <span className="truncate">{item.tabLabel}</span>
            </button>
          );
        })}
      </div>

      <div
        id={`workflow-panel-${activeItem.id}`}
        role="tabpanel"
        aria-labelledby={`workflow-tab-${activeItem.id}`}
        className="rounded-2xl border border-border bg-surface p-4 gw-shadow-card sm:p-8"
      >
        <div
          key={activeItem.id}
          className="gw-animate-panel grid items-center gap-8 lg:grid-cols-12 lg:gap-10"
        >
          <div className="space-y-4 lg:col-span-5">
            <p className={`text-xs font-semibold ${activeAccent.textAccent}`}>
              {activeItem.bestWhen}
            </p>
            <h3 className="font-display text-2xl font-semibold tracking-tight text-fg">
              {activeItem.title}
            </h3>
            <p className="text-sm leading-relaxed text-fg-secondary">
              {activeItem.description}
            </p>

            <ul className="space-y-2.5 pt-2 text-sm text-fg-secondary">
              {activeItem.highlights.map((bullet) => (
                <li key={bullet} className="flex items-start gap-2.5">
                  <span
                    className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${activeAccent.iconBg}`}
                  >
                    <CheckIcon className="h-3.5 w-3.5" />
                  </span>
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>

            <div className="pt-3">
              <Link
                href={activeItem.href}
                className={buttonStyles({ variant: "secondary", size: "md" })}
              >
                <span>{activeItem.ctaLabel}</span>
                <ArrowRightIcon className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>

          <div className="min-w-0 lg:col-span-7">
            <div className="sm:rounded-2xl sm:border sm:border-accent/15 sm:bg-gradient-to-br sm:from-accent-soft/50 sm:via-canvas sm:to-sage-soft/40 sm:p-5">
              {renderMockup(activeItem.id)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
