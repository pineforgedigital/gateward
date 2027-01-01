"use client";

import { Button } from "@/components/ui";
import {
  PII_CATEGORY_LABELS,
  type PiiCategory,
  type PiiFileFinding,
} from "@/lib/privacy/pii-scanner";

interface PiiPreflightBannerProps {
  totalCount: number;
  byCategory: Record<PiiCategory, number>;
  fileFindings?: readonly PiiFileFinding[];
  canMaskText: boolean;
  needsSecurityHardening: boolean;
  onHardenSecurity: () => void;
  onMaskText?: () => void;
  onDismiss: () => void;
}

export function PiiPreflightBanner({
  totalCount,
  byCategory,
  fileFindings = [],
  canMaskText,
  needsSecurityHardening,
  onHardenSecurity,
  onMaskText,
  onDismiss,
}: PiiPreflightBannerProps) {
  if (totalCount <= 0) return null;

  const categorySummary = (Object.keys(byCategory) as PiiCategory[])
    .filter((cat) => byCategory[cat] > 0)
    .map((cat) => `${byCategory[cat]} ${PII_CATEGORY_LABELS[cat]}`);

  return (
    <div
      role="status"
      aria-live="polite"
      className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-fg"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <p className="font-semibold text-amber-900">
            Sensitive patterns detected locally in your browser ({totalCount} match
            {totalCount === 1 ? "" : "es"})
          </p>
          <p className="text-amber-900/90">
            {categorySummary.join(" · ")}
            {fileFindings.length > 0
              ? ` in ${fileFindings.map((f) => f.fileName).join(", ")}`
              : ""}
          </p>
          <p className="text-[11px] text-amber-800/80">
            Nothing was sent to the server. Consider enforcing Delete after
            viewing + PIN lock or masking matched secrets before encrypting.
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {needsSecurityHardening && (
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onHardenSecurity}
          >
            Enable PIN lock + Delete after viewing
          </Button>
        )}
        {canMaskText && onMaskText && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onMaskText}
          >
            Auto-mask in text
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}
