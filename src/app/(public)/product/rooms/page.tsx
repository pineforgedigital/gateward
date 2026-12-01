import type { Metadata } from "next";
import {
  FeatureSplit,
  MarketingCtaBand,
  MarketingHero,
  MarketingSection,
} from "@/components/public/marketing/MarketingPrimitives";
import { RoomsMockup } from "@/components/public/marketing/ProductMockups";
import { getCurrentSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Client Rooms — Gateward",
  description:
    "Open temporary two-way encrypted Client Rooms where your team and clients exchange messages and files without creating accounts — then delete with a signed certificate.",
  openGraph: {
    title: "Client Rooms — Gateward",
    description:
      "Temporary two-way encrypted Client Rooms with optional passcodes, phone document scanning, and verified deletion certificates.",
    type: "website",
  },
};

const ROOM_BENEFITS = [
  {
    title: "Two-way back-and-forth without logins",
    description:
      "Instead of chaining five separate one-way links during a closing or audit, share one temporary room link where both sides post replies and files.",
  },
  {
    title: "Team visibility built in",
    description:
      "Scope a room to your team organization so every authorized colleague can view updates, reply privately, and download client uploads safely.",
  },
  {
    title: "Optional passcode with 5-strike burn",
    description:
      "Require a separate shared passcode before anyone — host or guest — can enter the room. Five wrong guesses immediately lock and purge the room.",
  },
  {
    title: "Phone camera page scanning",
    description:
      "Both hosts and guests can capture paper pages directly inside the room using mobile camera scanning without saving unencrypted photos to disk.",
  },
  {
    title: "Strict expiration & instant burn",
    description:
      "Choose a 1-hour, 24-hour, 3-day, or 7-day window (up to 30 days on Pro & Team) — or click Close & burn the moment a transaction closes to wipe all room items.",
  },
  {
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
        eyebrow="Product · Two-Way Collaboration"
        title="Temporary two-way encrypted Client Rooms for active client handoffs."
        description="When one-way links aren't enough, open an ephemeral Client Room. Trade encrypted notes and files back and forth without setting up a shared drive — then auto-delete everything cleanly."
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
        description="Perfect for wire verification, tax back-and-forth, credential rotation, and closing-day signatures — always scoped to a short countdown timer."
      >
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {ROOM_BENEFITS.map((item) => (
            <div
              key={item.title}
              className="rounded-2xl border border-border bg-surface p-6 gw-shadow-card"
            >
              <h3 className="font-display text-base font-semibold text-fg">
                {item.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                {item.description}
              </p>
            </div>
          ))}
        </div>
      </MarketingSection>

      <MarketingSection tone="white">
        <FeatureSplit
          eyebrow="Zero server plaintext"
          title="Room title, instructions, messages, and files stay encrypted"
          description="Guests verify knowledge of the room key inside their browser without ever sending the unlock key to Gateward. Every note and streamed file chunk uses unique per-item keys derived locally."
          bullets={[
            "Included free on every account for personal or team workflows",
            "Honors organization security rules (mandatory passcode & max lifetime caps)",
            "Memory keys wipe automatically when locking the room or closing the browser tab",
            "Signed deletion certificates can be checked offline in Live Verify Lab",
          ]}
          visual={<RoomsMockup />}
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
