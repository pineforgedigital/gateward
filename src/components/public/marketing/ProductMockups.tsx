import {
  ArrowRightIcon,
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

/**
 * Stylized Crisp Light split mockup for `/` demonstrating the zero-friction
 * sender-to-client handoff without any client sign-up.
 */
export function HomepageHandoffMockup() {
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border bg-surface p-5 gw-shadow-hero">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
              <SendIcon className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-fg">
                Step 1 · Sender creates link
              </p>
              <p className="text-[11px] text-muted">
                Locked inside Chrome before upload
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
            <span
              aria-hidden="true"
              className="gw-status-dot h-1.5 w-1.5 rounded-full bg-success text-success"
            />
            <span>End-to-end encrypted</span>
          </span>
        </div>

        <div className="mt-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3 py-2 text-xs">
            <span className="min-w-0 break-all font-medium text-fg">
              2026_Tax_Return_Package.pdf
            </span>
            <span className="shrink-0 text-muted">18.4 MB</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px]">
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 font-medium text-accent">
              <KeyIcon className="h-3 w-3" />
              <span>24-hour auto-delete</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-surface-subtle px-2.5 py-0.5 font-medium text-fg-secondary">
              <LockIcon className="h-3 w-3" />
              <span>6-digit email code</span>
            </span>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center">
        <span aria-hidden="true" className="gw-flow-line h-3 w-px" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-surface px-3 py-1 text-[11px] font-medium text-fg-secondary gw-shadow-card">
          <span>Client clicks email link</span>
          <ArrowRightIcon className="h-3 w-3 text-accent" />
        </span>
        <span aria-hidden="true" className="gw-flow-line h-3 w-px" />
      </div>

      <div className="rounded-2xl border border-border bg-surface p-5 gw-shadow-hero">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-success-soft text-success-fg">
              <CheckCircleIcon className="h-3.5 w-3.5" />
            </span>
            <div>
              <p className="text-xs font-semibold text-fg">
                Step 2 · Client opens in 10 seconds
              </p>
              <p className="text-[11px] text-muted">
                No password registration or app install
              </p>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
            No account needed
          </span>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-subtle px-3 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1.5 font-medium text-fg">
            <FileCheckIcon className="h-3.5 w-3.5 shrink-0 text-success" />
            <span>Files ready in browser · Safe preview</span>
          </span>
          <span
            aria-hidden="true"
            className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-fg"
          >
            Save file
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Stylized UI preview for `/product/send`.
 */
export function SendMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div>
          <p className="font-display text-sm font-semibold text-fg">
            Send files or credentials
          </p>
          <p className="text-xs text-muted">
            One-click protection presets · Locked locally
          </p>
        </div>
        <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
          Passcode + Watermark
        </span>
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
          <span>Signed delivery confirmation (2 of 2 signers)</span>
        </span>
        <span className="font-mono text-fg-secondary">/d/7a9f…</span>
      </div>
    </div>
  );
}

/**
 * Stylized UI preview for `/product/dropboxes`.
 */
export function DropboxMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent text-accent-fg">
            <InboxIcon className="h-4 w-4" />
          </span>
          <div>
            <p className="font-display text-sm font-semibold text-fg">
              2026 Client Tax Intake
            </p>
            <p className="text-[11px] text-muted">
              docs.milleradvisory.com · No client login
            </p>
          </div>
        </div>
        <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
          2 of 3 team approval
        </span>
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
    </div>
  );
}

/**
 * Stylized UI preview for `/product/rooms`.
 */
export function RoomsMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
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
        <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-medium text-warning-fg">
          Deletes in 47h 12m
        </span>
      </div>

      <div className="mt-4 space-y-2.5 text-xs">
        <div className="rounded-xl bg-surface-subtle p-3">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className="font-medium text-accent">Partner (Host)</span>
            <span>2m ago</span>
          </div>
          <p className="mt-1 text-fg">
            Uploaded the updated escrow instructions. Please post your signed
            closing sheet here.
          </p>
        </div>

        <div className="rounded-xl border border-border bg-canvas p-3">
          <div className="flex items-center justify-between text-[11px] text-muted">
            <span className="font-medium text-fg">Client (No account)</span>
            <span>Just now</span>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-subtle px-2.5 py-1.5">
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
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <ShieldIcon className="h-3.5 w-3.5 text-success" />
          <span>Verified deletion certificate issued on close</span>
        </span>
        <span className="font-mono text-fg-secondary">/r/9b4e…</span>
      </div>
    </div>
  );
}

/**
 * Stylized UI preview for `/product/matters`.
 */
export function MattersMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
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
        <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
          Active folder
        </span>
      </div>

      <div className="mt-4 space-y-2 text-xs">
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
    </div>
  );
}

/**
 * Secondary mockup showing Verified Deletion Certificates & Undo-Send safeguards.
 */
export function DeletionCertificateMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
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
        <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
          Signature valid
        </span>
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
    </div>
  );
}

/**
 * Secondary mockup showing checklist slot approval & replacement request workflow.
 */
export function ChecklistReviewMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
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
        <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-[11px] font-medium text-warning-fg">
          1 replacement open
        </span>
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
    </div>
  );
}

/**
 * Secondary mockup showing host room controls: PIN rotation, guest pause, and ZIP bundling.
 */
export function RoomControlsMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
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
        <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-[11px] font-medium text-success-fg">
          Guest uploads open
        </span>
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
    </div>
  );
}

/**
 * Secondary mockup showing Organization Policies & Auditor Compliance Pack readiness.
 */
export function CompliancePackMockup() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 gw-shadow-hero">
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
        <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
          Policy active
        </span>
      </div>

      <div className="mt-4 space-y-2 text-xs">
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
    </div>
  );
}
