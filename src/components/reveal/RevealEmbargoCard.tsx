"use client";

import { AlertBanner, Badge, Card } from "@/components/ui";

interface RevealEmbargoCardProps {
  availableAt: string;
  nowMs: number;
}

export function RevealEmbargoCard({
  availableAt,
  nowMs,
}: RevealEmbargoCardProps) {
  const remainingSec = Math.max(
    0,
    Math.ceil((new Date(availableAt).getTime() - nowMs) / 1000),
  );

  return (
    <Card variant="warning" padding="lg">
      <Badge variant="warning" size="sm" dot>
        Scheduled Release · Embargoed
      </Badge>
      <h1 className="mt-3 text-xl font-semibold text-fg sm:text-2xl">
        Transfer opens at scheduled release time
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-fg-secondary">
        The sender configured an embargo until{" "}
        <span className="font-mono text-fg">
          {new Date(availableAt).toLocaleString()}
        </span>
        . Decryption unlocks automatically once the release time is reached.
      </p>
      <AlertBanner variant="warning" className="mt-5">
        <span className="font-mono">
          Time remaining until unlock:{" "}
          <strong className="text-fg">{remainingSec}s</strong>
        </span>
      </AlertBanner>
    </Card>
  );
}
