export type TourPhase = "required" | "checkpoint" | "optional" | "completed";

export type TourTone = "accent" | "sage" | "info" | "bronze";

export interface TourHighlight {
  readonly label: string;
  readonly detail: string;
  readonly tone: TourTone;
}

export interface TourStep {
  readonly id: string;
  readonly section: "required" | "optional";
  readonly eyebrow: string;
  readonly title: string;
  readonly summary: string;
  readonly bullets: readonly string[];
  readonly highlights?: readonly TourHighlight[];
  readonly cta?: {
    readonly label: string;
    readonly href: string;
  };
  readonly secondaryCta?: {
    readonly label: string;
    readonly href: string;
  };
}

export const REQUIRED_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "browser-protection",
    section: "required",
    eyebrow: "Part 1 · Essentials",
    title: "How Gateward protects your files",
    summary:
      "Every file, note, and title is encrypted inside your browser memory before anything uploads.",
    bullets: [
      "Your unlock key stays inside the #fragment of the share link, which browsers never send to servers.",
      "Gateward only stores encrypted bytes and metadata timelines, never plaintext filenames or messages.",
      "Even if someone intercepts an email notification, they still need the separate link or 6-digit verification code.",
    ],
  },
  {
    id: "four-tools",
    section: "required",
    eyebrow: "Part 1 · Essentials",
    title: "Four ways to work with clients and teammates",
    summary:
      "Pick the workflow that matches what you need to share or collect right now.",
    bullets: [
      "Clients never have to create an account or install software to open links or send documents back.",
    ],
    highlights: [
      {
        label: "Send",
        detail: "Push files, passwords, or notes with a private link or email verification code.",
        tone: "accent",
      },
      {
        label: "File Requests",
        detail: "Collect documents into a structured checklist or phone camera upload link.",
        tone: "sage",
      },
      {
        label: "Client Rooms",
        detail: "Open a short-lived two-way space to trade notes and files back and forth.",
        tone: "info",
      },
      {
        label: "Client Folders",
        detail: "Group transfers and requests by client or matter, then close and delete in one click.",
        tone: "bronze",
      },
    ],
  },
  {
    id: "auto-delete-vault",
    section: "required",
    eyebrow: "Part 1 · Essentials",
    title: "Auto-delete timers and Vault Unlock",
    summary:
      "Gateward never acts as a permanent drive. Every transfer runs on an automatic countdown.",
    bullets: [
      "Default transfers auto-delete in 24 hours (or set 1 hour up to 7 to 30 days depending on your plan).",
      "Turn on Burn after viewing to permanently delete a secret or file the moment your recipient opens it.",
      "Click Unlock Vault anytime in the top bar to decrypt private labels and incoming client uploads in browser RAM.",
    ],
  },
] as const;

export const OPTIONAL_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "extra-controls",
    section: "optional",
    eyebrow: "Part 2 · Optional tips",
    title: "Add passcodes, watermarks, and delivery proof",
    summary:
      "Layer stronger controls onto sensitive financial, legal, or credential transfers.",
    bullets: [
      "Require a 6-character passcode (locks and permanently deletes after 5 wrong guesses).",
      "Watermark image and PDF previews, enable Privacy Curtain against shoulder-surfing, or collect signed delivery receipts.",
      "Use Quick Secret mode or photo redaction directly inside Send before encrypting.",
    ],
    cta: {
      label: "Explore Send options",
      href: "/app/send",
    },
  },
  {
    id: "checklists-portals",
    section: "optional",
    eyebrow: "Part 2 · Optional tips",
    title: "Collect exact documents with branded portals",
    summary:
      "Guide clients through multi-item checklists under your own logo, colors, or custom domain.",
    bullets: [
      "Add accepted-format hints (such as PDF-only W-2 or photo ID) and local auto-rename rules per checklist slot.",
      "Enable automated 48h and 24h expiry reminders so clients finish checklists without manual chasing.",
      "Customize your firm portal slug or domain under Settings -> Branding.",
    ],
    cta: {
      label: "Open File Requests",
      href: "/app/dropboxes",
    },
    secondaryCta: {
      label: "Customize branding",
      href: "/app/settings?tab=branding",
    },
  },
  {
    id: "integrations-extension",
    section: "optional",
    eyebrow: "Part 2 · Optional tips",
    title: "Automate workflows and share from your toolbar",
    summary:
      "Connect Gateward events to your team chat or automate transfers from scripts.",
    bullets: [
      "Pick a ready-made Automation Recipe for Slack, Microsoft Teams, Zapier, or n8n with HMAC-signed webhooks.",
      "Generate scoped API keys with plain-English permissions for the CLI or CI runners.",
      "Send encrypted snippets or up to 50 files directly from your browser toolbar using the Gateward extension.",
    ],
    cta: {
      label: "Open API & Integrations",
      href: "/app/developer",
    },
  },
] as const;

export function canDismissTour(phase: TourPhase): boolean {
  return phase === "checkpoint" || phase === "optional";
}

export function advanceRequiredStep(currentIndex: number): {
  phase: "required" | "checkpoint";
  stepIndex: number;
} {
  if (currentIndex + 1 >= REQUIRED_TOUR_STEPS.length) {
    return { phase: "checkpoint", stepIndex: 0 };
  }
  return { phase: "required", stepIndex: Math.max(0, currentIndex + 1) };
}

export function advanceOptionalStep(currentIndex: number): {
  phase: "optional" | "completed";
  stepIndex: number;
} {
  if (currentIndex + 1 >= OPTIONAL_TOUR_STEPS.length) {
    return { phase: "completed", stepIndex: 0 };
  }
  return { phase: "optional", stepIndex: Math.max(0, currentIndex + 1) };
}
