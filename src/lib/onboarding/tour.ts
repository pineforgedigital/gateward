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
  readonly visualKind?: "encryption-flow";
  readonly highlights?: readonly TourHighlight[];
}

export interface InteractiveTourStep extends TourStep {
  readonly section: "optional";
  readonly route: string;
  readonly targetId: string;
  readonly mobileTargetId?: string;
  readonly nextActionLabel: string;
}

export const REQUIRED_TOUR_STEPS: readonly TourStep[] = [
  {
    id: "welcome-protection",
    section: "required",
    eyebrow: "Welcome to Gateward · 1 of 3",
    title: "Your files lock before they leave your browser",
    summary:
      "Gateward encrypts every file, note, and label inside your device memory so only the intended recipients can ever open them.",
    visualKind: "encryption-flow",
    bullets: [
      "Your share key stays inside the #fragment of the link, which web servers never receive.",
      "No plaintext filenames, secrets, or keys are readable by Gateward or stored on disk.",
    ],
  },
  {
    id: "core-workflows",
    section: "required",
    eyebrow: "Core workflows · 2 of 3",
    title: "Four ways to exchange files with clients and teammates",
    summary:
      "Recipients never need a login or app install to open a file or upload requested documents back to you.",
    bullets: [
      "Choose the workflow below that matches how you are working together today.",
    ],
    highlights: [
      {
        label: "Send",
        detail: "Share files or secrets via private link or 6-digit email verification.",
        tone: "accent",
      },
      {
        label: "File Requests",
        detail: "Collect client documents using guided checklists or phone camera uploads.",
        tone: "sage",
      },
      {
        label: "Client Rooms",
        detail: "Open a temporary two-way encrypted room to trade notes and files.",
        tone: "info",
      },
      {
        label: "Client Folders",
        detail: "Keep a client's transfers and requests grouped, then close and delete together.",
        tone: "bronze",
      },
    ],
  },
  {
    id: "auto-delete-vault",
    section: "required",
    eyebrow: "Safety & Recovery · 3 of 3",
    title: "Auto-delete countdowns and your personal Vault",
    summary:
      "Nothing lingers on Gateward forever. Every delivery runs on an automatic timer, and your private keys stay protected by your Vault.",
    bullets: [
      "Links auto-delete in 24 hours by default (configurable from Delete after 1 view up to 7 or 30 days).",
      "Click Unlock Vault in the top bar anytime to view private file labels and open incoming client uploads.",
      "Keep your downloaded Recovery Key and consider adding a passkey in Settings so you never lose access.",
    ],
  },
] as const;

export const OPTIONAL_TOUR_STEPS: readonly InteractiveTourStep[] = [
  {
    id: "tour-overview",
    section: "optional",
    eyebrow: "Interactive Tour · Stop 1 of 5",
    title: "Your workspace home and Vault",
    summary:
      "Overview tracks every active link and your 3 Getting Started steps. Click Unlock Vault in the top bar anytime you want to decrypt private labels in memory.",
    bullets: [
      "The vault locks automatically when you step away or click Lock Vault.",
    ],
    route: "/app",
    targetId: "vault-status",
    mobileTargetId: "vault-status",
    nextActionLabel: "Go to Send",
  },
  {
    id: "tour-send",
    section: "optional",
    eyebrow: "Interactive Tour · Stop 2 of 5",
    title: "Send encrypted files or secrets",
    summary:
      "Pick files or paste a password, choose Private link or Send via email, and set an auto-delete window or optional passcode.",
    bullets: [
      "You can also redact sensitive images or bundle multi-page PDFs right in the browser before uploading.",
    ],
    route: "/app/send",
    targetId: "nav-send",
    mobileTargetId: "page-send",
    nextActionLabel: "Go to File Requests",
  },
  {
    id: "tour-dropboxes",
    section: "optional",
    eyebrow: "Interactive Tour · Stop 3 of 5",
    title: "Collect client files with zero login",
    summary:
      "Create a File Request link or document checklist. Clients upload straight from desktop or take a photo directly with their phone camera.",
    bullets: [
      "Turn on automated reminders so unfinished client checklists nudge recipients before expiring.",
    ],
    route: "/app/dropboxes",
    targetId: "nav-dropboxes",
    mobileTargetId: "page-dropboxes",
    nextActionLabel: "Go to Client Rooms",
  },
  {
    id: "tour-rooms",
    section: "optional",
    eyebrow: "Interactive Tour · Stop 4 of 5",
    title: "Two-way encrypted Client Rooms",
    summary:
      "Share one room link when a project needs back-and-forth notes, questions, and multiple file drops before closing cleanly.",
    bullets: [
      "Click Download all as ZIP to package shared room files locally inside your browser.",
    ],
    route: "/app/rooms",
    targetId: "nav-rooms",
    mobileTargetId: "page-rooms",
    nextActionLabel: "Go to Settings",
  },
  {
    id: "tour-settings",
    section: "optional",
    eyebrow: "Interactive Tour · Stop 5 of 5",
    title: "Security, branding, and quick shortcuts",
    summary:
      "Add passkeys or an authenticator app, customize your firm logo and portal colors, or press Ctrl+K anytime to jump across Gateward.",
    bullets: [
      "Press ? anywhere in the workspace whenever you want to check keyboard shortcuts.",
    ],
    route: "/app/settings",
    targetId: "nav-settings",
    mobileTargetId: "page-settings",
    nextActionLabel: "Finish & return to Overview",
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

export function findInteractiveStepIndexForRoute(pathname: string): number {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  return OPTIONAL_TOUR_STEPS.findIndex((step) => step.route === normalized);
}
