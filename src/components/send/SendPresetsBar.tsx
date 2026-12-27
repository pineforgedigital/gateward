"use client";

import type { ExpirationPresetId } from "@/components/send/types";
import type { EffectiveOrgPolicy } from "@/lib/orgs/policies";

export type SendPresetKey = "quick_send" | "high_security" | "formal_handoff";

export interface ResolvedSendPreset {
  presetId: ExpirationPresetId;
  maxDownloads: number | null;
  pinEnabled: boolean;
  requireAttestation: boolean;
  requiredAttestationCount: number;
  watermarkPreview: boolean;
}

function clampTtlToPresetId(
  targetSeconds: number,
  burnAfterView: boolean,
  maxAllowedSeconds: number,
): ExpirationPresetId {
  if (burnAfterView) return "burn";
  const capped = Math.min(targetSeconds, maxAllowedSeconds);
  if (capped <= 3600) return "1h";
  if (capped <= 86400) return "24h";
  if (capped <= 259200) return "3d";
  if (capped <= 604800) return "7d";
  return "30d";
}

/**
 * Resolves a one-click Send preset while strictly honoring active plan limits
 * and organization policy floors (never clearing required PIN, burn, watermark,
 * or TTL ceilings).
 */
export function resolveSendPresetValues(
  key: SendPresetKey,
  policy: EffectiveOrgPolicy | null,
  maxPlanTtlSeconds: number,
): ResolvedSendPreset {
  const maxAllowedTtl = policy?.maxTtlSeconds
    ? Math.min(policy.maxTtlSeconds, maxPlanTtlSeconds)
    : maxPlanTtlSeconds;

  const forceBurn = Boolean(policy?.forceBurnAfterView);
  const enforcePin = Boolean(policy?.requirePin);
  const enforceWatermark = Boolean(policy?.enforceWatermarkPreview);

  if (key === "high_security") {
    return {
      presetId: "burn",
      maxDownloads: 1,
      pinEnabled: true,
      requireAttestation: false,
      requiredAttestationCount: 1,
      watermarkPreview: true,
    };
  }

  if (key === "formal_handoff") {
    return {
      presetId: forceBurn
        ? "burn"
        : clampTtlToPresetId(259200, false, maxAllowedTtl),
      maxDownloads: forceBurn ? 1 : null,
      pinEnabled: enforcePin,
      requireAttestation: true,
      requiredAttestationCount: 1,
      watermarkPreview: true,
    };
  }

  // quick_send
  return {
    presetId: forceBurn
      ? "burn"
      : clampTtlToPresetId(86400, false, maxAllowedTtl),
    maxDownloads: forceBurn ? 1 : null,
    pinEnabled: enforcePin,
    requireAttestation: false,
    requiredAttestationCount: 1,
    watermarkPreview: enforceWatermark,
  };
}

interface SendPresetsBarProps {
  activePreset: SendPresetKey | null;
  disabled?: boolean;
  onSelectPreset: (key: SendPresetKey) => void;
}

const PRESET_CARDS: readonly {
  key: SendPresetKey;
  title: string;
  subtitle: string;
}[] = [
  {
    key: "quick_send",
    title: "Quick send",
    subtitle: "24h link · simplest for routine documents",
  },
  {
    key: "high_security",
    title: "High security",
    subtitle: "Delete after viewing · passcode + watermark",
  },
  {
    key: "formal_handoff",
    title: "Formal receipt",
    subtitle: "Sign-Off Receipt + watermark",
  },
];

export function SendPresetsBar({
  activePreset,
  disabled = false,
  onSelectPreset,
}: SendPresetsBarProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-fg-secondary">
          Start with a preset
        </span>
        <span className="text-xs text-muted">
          Organization rules stay enforced automatically
        </span>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {PRESET_CARDS.map((card) => {
          const isActive = activePreset === card.key;
          return (
            <button
              key={card.key}
              type="button"
              aria-pressed={isActive}
              disabled={disabled}
              onClick={() => onSelectPreset(card.key)}
              className={`cursor-pointer rounded-xl border px-3.5 py-3 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-60 ${
                isActive
                  ? "border-accent bg-accent-soft/60 text-fg shadow-2xs ring-1 ring-accent/25"
                  : "border-border bg-surface text-fg-secondary hover:border-border-strong hover:bg-canvas/70 hover:text-fg"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">{card.title}</span>
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full transition-colors ${
                    isActive ? "bg-accent" : "border border-border-strong bg-transparent"
                  }`}
                />
              </div>
              <div className="mt-1 text-[11px] leading-snug text-muted">
                {card.subtitle}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
