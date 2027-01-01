import type { Metadata } from "next";
import { buildPublicMetadata } from "@/lib/seo/metadata";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import {
  RoomControlsMockup,
  RoomsMockup,
} from "@/components/public/marketing/ProductMockups";
import {
  FileCheckIcon,
  InboxIcon,
  KeyIcon,
  LockIcon,
  MessageSquareLockIcon,
  UsersIcon,
} from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = buildPublicMetadata({
  path: "/product/rooms",
  title: "Client Rooms | Gateward",
  description:
    "Open temporary two-way encrypted Client Rooms where your team and clients exchange messages and files without creating accounts, then delete with a signed certificate.",
  ogDescription:
    "Temporary two-way encrypted Client Rooms with optional passcodes, phone document scanning, and verified deletion certificates.",
});

const ROOM_BENEFITS = [
  {
    icon: MessageSquareLockIcon,
    title: "Two-way back-and-forth without logins",
    description:
      "Instead of chaining five separate one-way links during a closing or audit, share one temporary room link where both sides post replies and files.",
  },
  {
    icon: UsersIcon,
    title: "Team visibility built in",
    description:
      "Scope a room to your team organization so every authorized colleague can view updates, reply privately, and download client uploads safely.",
  },
  {
    icon: KeyIcon,
    title: "Optional passcode with 5-attempt lockout",
    description:
      "Require a separate shared passcode before anyone (host or guest) can enter the room. Rotate PINs cleanly anytime without losing uploaded files.",
  },
  {
    icon: InboxIcon,
    title: "Phone camera scan & ZIP packaging",
    description:
      "Both hosts and guests can snap paper pages straight inside the room or download every file bundled into one local ZIP archive.",
  },
  {
    icon: LockIcon,
    title: "Pause guest uploads & instant burn",
    description:
      "Pause new guest uploads while keeping existing files open until expiry, or click Close & burn the moment a transaction finishes.",
  },
  {
    icon: FileCheckIcon,
    title: "Verified deletion certificate",
    description:
      "Export a signed deletion certificate documenting when a room closed and confirming cryptographic erasure of every note and file.",
  },
] as const;

export default async function ProductRoomsPage() {
  const session = await getCurrentSession();

  return (
    <div>
      <MarketingHero
        breadcrumbs={[
          { label: "Home", href: "/" },
          { label: "Product" },
          { label: "Client Rooms" },
        ]}
        eyebrow="Product · Two-Way Collaboration"
        title="Temporary two-way encrypted Client Rooms for active client exchanges."
        description="When one-way links aren't enough, open a short-lived Client Room. Trade encrypted notes and files back and forth without setting up a shared drive, then auto-delete everything cleanly."
        primaryCta={{
          href: session ? "/app/rooms" : "/signup",
          label: session ? "Open Client Rooms" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "How Gateward works",
        }}
        visual={<RoomsMockup />}
      />

      <MarketingSection
        tone="canvas"
        eyebrow="Designed for real engagements"
        title="A temporary deal room that leaves zero permanent footprint"
        description="Perfect for wire verification, tax back-and-forth, credential rotation, and closing-day signatures, always scoped to a short countdown timer."
      >
        <div className="grid divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface gw-shadow-card sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-3">
          {ROOM_BENEFITS.map((item, idx) => {
            const Icon = item.icon;
            return (
              <div
                key={item.title}
                className={`p-6 transition-colors hover:bg-canvas/70 ${
                  idx < 4 ? "sm:border-b sm:border-border" : ""
                } ${idx < 3 ? "lg:border-b" : "lg:border-b-0"} ${
                  idx % 2 === 0 ? "sm:border-r sm:border-border lg:border-r-0" : ""
                } ${idx % 3 !== 2 ? "lg:border-r lg:border-border" : ""}`}
              >
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-accent/15 bg-accent-soft/75 text-accent">
                  <Icon className="h-4 w-4" />
                </span>
                <h3 className="mt-4 font-display text-base font-semibold tracking-[-0.015em] text-fg">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Zero server plaintext"
          title="Room title, instructions, messages, and files stay encrypted"
          description="Guests verify knowledge of the room key inside their browser without ever sending the unlock key to Gateward. Every note and streamed file chunk uses unique per-item keys derived locally."
          bullets={[
            "Included free on every account for personal or team workflows",
            "Rotate access PINs or pause new guest uploads without destroying existing items",
            "Memory keys wipe automatically when locking the room or closing the browser tab",
            "Signed deletion certificates can be checked offline in Verification Tools",
          ]}
          visual={<RoomControlsMockup />}
          cta={{ href: "/security", label: "Review Security Architecture" }}
        />
      </MarketingSection>

      <MarketingCtaBand
        title="Need a clean back-and-forth room for a client this week?"
        description="Spin up a Client Room in seconds and hand your client a single link with zero onboarding."
        primaryCta={{
          href: session ? "/app/rooms" : "/signup",
          label: session ? "Create a Client Room" : "Get started free",
        }}
        secondaryCta={{
          href: "/how-it-works",
          label: "See how it works",
        }}
        tertiaryCta={{
          href: "/product/matters",
          label: "Next: Client Folders",
        }}
      />
    </div>
  );
}
