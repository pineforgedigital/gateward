import type { ReactNode } from "react";
import {
  CheckCircleIcon,
  CheckIcon,
  EyeIcon,
  FileCheckIcon,
  FolderLockIcon,
  InboxIcon,
  KeyIcon,
  LockIcon,
  MessageSquareLockIcon,
  SendIcon,
  ShieldIcon,
  UsersIcon,
} from "@/components/ui";

const FRAME_BADGE_CLASSES = {
  accent: "bg-accent-soft text-accent",
  success: "bg-success-soft text-success-fg",
  warning: "bg-warning-soft text-warning-fg",
  slate: "bg-slate-soft text-slate-accent",
} as const;

function BrowserWindowFrame({
  url,
  badge,
  badgeTone = "accent",
  children,
}: {
  readonly url: string;
  readonly badge?: string;
  readonly badgeTone?: keyof typeof FRAME_BADGE_CLASSES;
  readonly children: ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border-strong/70 bg-surface gw-shadow-hero">
      <div className="flex items-center justify-between gap-2.5 border-b border-border bg-surface-subtle/90 px-3.5 py-2.5">
        <div className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-danger/45" />
          <span className="h-2.5 w-2.5 rounded-full bg-warning/45" />
          <span className="h-2.5 w-2.5 rounded-full bg-success/45" />
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-mono text-fg-secondary">
          <LockIcon className="h-3 w-3 shrink-0 text-success" />
          <span className="truncate">{url}</span>
        </div>
        {badge && (
          <span
            className={`hidden shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium sm:inline-flex ${FRAME_BADGE_CLASSES[badgeTone]}`}
          >
            {badge}
          </span>
        )}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

/**
 * Stylized Crisp Light browser-window mockup for `/` demonstrating the
 * zero-friction sender-to-recipient transfer without any recipient sign-up.
 */
export function HomepageHandoffMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/send"
      badge="Encrypted in browser"
      badgeTone="success"
    >
      <div className="grid gap-4 sm:grid-cols-[124px_1fr]">
        <div className="hidden space-y-1 border-r border-border pr-3 text-[11px] sm:block">
          <p className="px-2 py-1 font-semibold text-muted">Workspace</p>
          <div className="flex items-center gap-2 rounded-lg bg-accent-soft px-2 py-1.5 font-semibold text-accent">
            <SendIcon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Send</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-fg-secondary">
            <InboxIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">Requests</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-fg-secondary">
            <MessageSquareLockIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">Rooms</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg px-2 py-1.5 font-medium text-fg-secondary">
            <FolderLockIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="truncate">Folders</span>
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
            <div>
              <p className="text-xs font-semibold text-fg">
                Ready to share privately
              </p>
              <p className="text-[11px] text-muted">
                Locked locally with AES-256-GCM before upload
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
              24h auto-delete
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3 py-2.5 text-xs">
            <div className="min-w-0">
              <p className="truncate font-medium text-fg">
                2026_Tax_Return_Package.pdf
              </p>
              <p className="text-[11px] text-muted">18.4 MB · Key stays in link</p>
            </div>
            <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-fg">
              Locked
            </span>
          </div>

          <div className="rounded-xl border border-accent/25 bg-accent-soft/45 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 truncate font-mono text-[11px] text-fg-secondary">
                gateward.dev/d/8f3a…#9kP2…
              </span>
              <span
                aria-hidden="true"
                className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-fg"
              >
                Copy link
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-[11px] text-fg-secondary">
            <span className="inline-flex items-center gap-1.5 font-medium text-fg">
              <CheckCircleIcon className="h-3.5 w-3.5 shrink-0 text-success" />
              <span>Recipient opens in Chrome · 6-digit email code</span>
            </span>
            <span className="font-medium text-accent">Zero signup</span>
          </div>
        </div>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Stylized UI preview for `/product/send`.
 */
export function SendMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/send"
      badge="Passcode + Watermark"
      badgeTone="accent"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3.5">
        <div>
          <p className="font-display text-sm font-semibold text-fg">
            Send files or credentials
          </p>
          <p className="text-xs text-muted">
            One-click protection presets · Locked locally
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-surface-subtle p-0.5 text-[11px] font-medium">
          <span className="rounded-md bg-surface px-2.5 py-1 text-fg shadow-2xs">
            Upload files
          </span>
          <span className="px-2.5 py-1 text-muted">Secret note</span>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface-subtle px-2.5 py-2">
          <p className="font-medium text-fg-secondary">Quick send</p>
          <p className="text-[11px] text-muted">24h link</p>
        </div>
        <div className="rounded-lg border border-accent bg-accent-soft/60 px-2.5 py-2">
          <p className="font-semibold text-accent">High security</p>
          <p className="text-[11px] text-fg-secondary">Delete on open</p>
        </div>
        <div className="rounded-lg border border-border bg-surface-subtle px-2.5 py-2">
          <p className="font-medium text-fg-secondary">Formal receipt</p>
          <p className="text-[11px] text-muted">Signed receipt</p>
        </div>
      </div>

      <div className="mt-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs">
          <span className="min-w-0 break-all font-medium text-fg">
            Passport_Scan_Redacted.png
          </span>
          <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-fg">
            EXIF stripped · Masked
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-fg-secondary">
            <EyeIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>Safe in-browser preview</span>
          </span>
          <span className="shrink-0 text-[11px] font-medium text-fg">
            Watermarked overlay
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 text-fg-secondary">
            <KeyIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>Split-Key Email</span>
          </span>
          <span className="shrink-0 text-[11px] font-medium text-fg">
            6-digit code verification
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <CheckIcon className="h-3.5 w-3.5 text-success" />
          <span>24h auto-delete · Signed receipt</span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 rounded-md bg-accent px-3 py-1.5 font-semibold text-accent-fg"
        >
          Create private link
        </span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Stylized UI preview for `/product/dropboxes`.
 */
export function DropboxMockup() {
  return (
    <BrowserWindowFrame
      url="docs.milleradvisory.com/u/tax-2026"
      badge="2 of 3 team approval"
      badgeTone="accent"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sage text-accent-fg">
            <InboxIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              2026 Client Tax Intake
            </p>
            <p className="text-[11px] text-muted">
              Miller Advisory · No client login
            </p>
          </div>
        </div>
        <span className="text-[11px] font-medium text-sage-fg">
          2 of 3 uploaded
        </span>
      </div>

      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
        <div className="h-full w-2/3 rounded-full bg-sage" />
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">1. Signed W-2 Statements</p>
            <p className="text-[11px] text-muted">W2_2026_Final.pdf</p>
          </div>
          <span className="shrink-0 rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
            Approved
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">2. Government Photo ID</p>
            <p className="text-[11px] text-muted">Uploaded via phone QR scan</p>
          </div>
          <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
            Ready for review
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border-strong bg-surface-subtle px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">3. Q4 Bank Statement</p>
            <p className="text-[11px] text-muted">Client can upload PDF or scan</p>
          </div>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-fg"
          >
            Scan with phone QR
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <UsersIcon className="h-3.5 w-3.5 text-accent" />
          <span>Re-uploads replace blurry scans without lockout</span>
        </span>
        <span className="font-mono text-fg-secondary">/u/ac7f…</span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Stylized UI preview for `/product/rooms`.
 */
export function RoomsMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/r/9b4e#key"
      badge="Deletes in 47h 12m"
      badgeTone="warning"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-info-soft text-info-fg">
            <MessageSquareLockIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Closing Wire &amp; Settlement Room
            </p>
            <p className="text-[11px] text-muted">
              Two-way encrypted space · Client opens with link
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="mr-6 rounded-xl border border-info/20 bg-info-soft/45 p-3">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className="font-semibold text-info-fg">Partner (Host)</span>
            <span>2m ago</span>
          </div>
          <p className="mt-1 text-fg">
            Uploaded the updated escrow instructions. Please post your signed
            closing sheet here.
          </p>
        </div>

        <div className="ml-6 rounded-xl border border-border bg-canvas p-3">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className="font-semibold text-fg">Client (No account)</span>
            <span>Just now</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5">
            <span className="min-w-0 break-all font-mono text-[11px] text-fg">
              Signed_Settlement_Statement.pdf
            </span>
            <span
              aria-hidden="true"
              className="shrink-0 text-[11px] font-medium text-accent"
            >
              Save file
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2 text-[11px] text-muted">
          <span>Write an encrypted note…</span>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md bg-accent px-2.5 py-1 font-medium text-accent-fg"
          >
            Send
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-success" />
          <span>Verified deletion certificate issued on close</span>
        </span>
        <span className="font-mono text-fg-secondary">/r/9b4e…</span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Stylized UI preview for `/product/matters`.
 */
export function MattersMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/matters"
      badge="Active folder"
      badgeTone="success"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-bronze-soft text-bronze-fg">
            <FolderLockIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Acme Holdings: Q4 Audit
            </p>
            <p className="text-[11px] text-muted">
              Encrypted Client Folder label · Private to your team
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">3</p>
          <p className="text-[11px] text-muted">Transfers</p>
        </div>
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">1</p>
          <p className="text-[11px] text-muted">File Request</p>
        </div>
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">1</p>
          <p className="text-[11px] text-muted">Client Room</p>
        </div>
      </div>

      <div className="mt-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">3 outbound transfers</span>
          <span className="shrink-0 font-medium text-fg">Passcode + Watermark</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">1 checklist File Request</span>
          <span className="shrink-0 font-medium text-fg">4 of 4 slots approved</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">1 closing Client Room</span>
          <span className="shrink-0 font-medium text-fg">7-day max policy</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-fg-secondary">
          <FileCheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>Auditor Compliance Pack ready</span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1 font-medium text-danger-fg"
        >
          Close &amp; burn all
        </span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Secondary mockup showing Verified Deletion Certificates & Undo-Send safeguards.
 */
export function DeletionCertificateMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/verify#receipt"
      badge="Signature valid"
      badgeTone="success"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-success-soft text-success-fg">
            <FileCheckIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Verified Deletion Certificate
            </p>
            <p className="text-[11px] text-muted">
              Signed receipt issued immediately after purge
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">15-second Undo-Send buffer</span>
          <span className="shrink-0 font-medium text-fg">Cancel before dispatch</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">Storage chunks &amp; key share</span>
          <span className="shrink-0 font-medium text-success-fg">Permanently purged</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">Tamper-evident hash chain</span>
          <span className="shrink-0 font-mono text-[11px] text-fg-secondary">
            sha256:4d8e…f91a
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 shrink-0 text-accent" />
          <span>Verify offline in Verification Tools or CLI</span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 rounded-md border border-border bg-canvas px-2.5 py-1 font-medium text-fg"
        >
          Download JSON proof
        </span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Secondary mockup showing checklist slot approval & replacement request workflow.
 */
export function ChecklistReviewMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/dropboxes"
      badge="1 replacement open"
      badgeTone="warning"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <CheckCircleIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Slot Review &amp; Replacement Request
            </p>
            <p className="text-[11px] text-muted">
              Re-open one slot without forcing a new portal link
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-canvas px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">1. Signed W-9 Form</p>
            <p className="text-[11px] text-muted">Approved · Locked to folder</p>
          </div>
          <span className="shrink-0 rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
            Approved
          </span>
        </div>

        <div className="rounded-xl border border-warning/40 bg-warning-soft/50 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-fg">2. Passport / Driver&apos;s ID</p>
            <span className="shrink-0 rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-medium text-warning-fg">
              Replacement requested
            </span>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-fg-secondary">
            &ldquo;Edges are slightly cropped. Please re-capture with all four
            corners visible using Scan with phone QR.&rdquo;
          </p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span>Doesn&apos;t burn upload quota for clean replacements</span>
        <span aria-hidden="true" className="shrink-0 font-medium text-accent">
          Download all as ZIP
        </span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Secondary mockup showing host room controls: PIN rotation, guest pause, and ZIP bundling.
 */
export function RoomControlsMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/rooms"
      badge="Guest uploads open"
      badgeTone="success"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <KeyIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Live Host Room Controls
            </p>
            <p className="text-[11px] text-muted">
              Update access rules without losing existing messages
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">Rotate Room Access PIN</p>
            <p className="text-[11px] text-muted">
              Invalidates prior guest sessions cleanly
            </p>
          </div>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-fg"
          >
            Rotate PIN
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">Pause new guest uploads</p>
            <p className="text-[11px] text-muted">
              Keep existing files downloadable until closing
            </p>
          </div>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-fg-secondary"
          >
            Pause
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <div>
            <p className="font-medium text-fg">Bundle all room files locally</p>
            <p className="text-[11px] text-muted">
              Decrypts and packages ZIP strictly inside browser RAM
            </p>
          </div>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-fg"
          >
            Download ZIP
          </span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span>Zero plaintext exposed to server during ZIP export</span>
        <span className="font-medium text-fg">Ed25519 receipt ready</span>
      </div>
    </BrowserWindowFrame>
  );
}

/**
 * Secondary mockup showing Organization Policies & Auditor Compliance Pack readiness.
 */
export function CompliancePackMockup() {
  return (
    <BrowserWindowFrame
      url="gateward.dev/app/audit"
      badge="Policy active"
      badgeTone="accent"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <ShieldIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              Organization Policy &amp; Compliance Pack
            </p>
            <p className="text-[11px] text-muted">
              Applied across every staff transfer and folder
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">3</p>
          <p className="text-[11px] text-muted">Transfers</p>
        </div>
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">1</p>
          <p className="text-[11px] text-muted">File Request</p>
        </div>
        <div className="rounded-xl border border-border bg-canvas px-2 py-2">
          <p className="font-display text-sm font-semibold text-fg">1</p>
          <p className="text-[11px] text-muted">Client Room</p>
        </div>
      </div>

      <div className="mt-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">Member Passkey / TOTP MFA</span>
          <span className="shrink-0 rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-medium text-success-fg">
            Required
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">Maximum link retention</span>
          <span className="shrink-0 font-medium text-fg">Capped at 7 days</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3.5 py-2.5">
          <span className="text-fg-secondary">Storage destination</span>
          <span className="shrink-0 font-medium text-fg">Firm Custom S3 / R2</span>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5 text-fg-secondary">
          <CheckIcon className="h-3.5 w-3.5 text-success" />
          <span>Hash-chained audit + governance export</span>
        </span>
        <span className="font-mono text-fg-secondary">
          compliance-pack-v1.json
        </span>
      </div>
    </BrowserWindowFrame>
  );
}
