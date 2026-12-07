"use client";

import { useMemo, useState } from "react";
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  Select,
} from "@/components/ui";
import { encodeBase64Url } from "@/lib/crypto";
import {
  combineShares,
  SHAMIR_MAX_SHARES,
  SHAMIR_MIN_THRESHOLD,
  type ShamirShare,
  splitSecret,
} from "@/lib/crypto/shamir";
import { bytesToHex } from "@/lib/verify/inspector";

interface ShamirDemoState {
  threshold: number;
  totalShares: number;
  secretHex: string;
  shares: ShamirShare[];
}

function areStringsEqualConstant(a: string, b: string): boolean {
  return a.length === b.length && a === b;
}

export function ShamirQuorumDemoTab() {
  const [thresholdInput, setThresholdInput] = useState(2);
  const [totalInput, setTotalInput] = useState(3);
  const [demo, setDemo] = useState<ShamirDemoState | null>(null);
  const [selectedShareIndices, setSelectedShareIndices] = useState<number[]>(
    [],
  );

  function handleTotalChange(nextTotal: number) {
    setTotalInput(nextTotal);
    if (thresholdInput > nextTotal) {
      setThresholdInput(nextTotal);
    }
  }

  function handleGenerateAndSplit() {
    const clampedTotal = Math.max(
      SHAMIR_MIN_THRESHOLD,
      Math.min(totalInput, SHAMIR_MAX_SHARES),
    );
    const clampedThreshold = Math.max(
      SHAMIR_MIN_THRESHOLD,
      Math.min(thresholdInput, clampedTotal),
    );

    const secret = globalThis.crypto.getRandomValues(new Uint8Array(32));
    try {
      const shares = splitSecret(secret, clampedThreshold, clampedTotal);
      setDemo({
        threshold: clampedThreshold,
        totalShares: clampedTotal,
        secretHex: bytesToHex(secret, 32),
        shares,
      });
      setSelectedShareIndices(
        shares.slice(0, clampedThreshold).map((s) => s.index),
      );
    } finally {
      secret.fill(0);
    }
  }

  function toggleShareIndex(index: number) {
    setSelectedShareIndices((prev) =>
      prev.includes(index)
        ? prev.filter((item) => item !== index)
        : [...prev, index].sort((a, b) => a - b),
    );
  }

  const reconstruction = useMemo(() => {
    if (!demo) return null;
    if (selectedShareIndices.length < demo.threshold) {
      return {
        ready: false as const,
        selectedCount: selectedShareIndices.length,
        requiredCount: demo.threshold,
      };
    }

    const picked = demo.shares.filter((share) =>
      selectedShareIndices.includes(share.index),
    );
    const recovered = combineShares(picked);
    const recoveredHex = bytesToHex(recovered, 32);
    const matchesOriginal = areStringsEqualConstant(
      recoveredHex,
      demo.secretHex,
    );
    recovered.fill(0);

    return {
      ready: true as const,
      selectedCount: picked.length,
      requiredCount: demo.threshold,
      recoveredHex,
      matchesOriginal,
    };
  }, [demo, selectedShareIndices]);

  return (
    <div className="space-y-6">
      <Card padding="md" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Badge variant="accent" size="sm" dot>
              GF(256) · Polynomial 0x11b
            </Badge>
            <h2 className="mt-2 text-base font-semibold text-fg">
              Interactive M-of-N Shamir Quorum Split &amp; Reconstruct
            </h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-fg-secondary">
              Gateward uses table-free GF(256) Shamir secret sharing in{" "}
              <span className="font-mono text-fg">src/lib/crypto/shamir.ts</span>{" "}
              so Team Quorum Dropboxes require M partner approvals before a 256-bit
              key can be recovered. Generate shares locally and toggle them below
              to test quorum reconstruction.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3 sm:items-end">
          <Select
            id="shamir-threshold-select"
            label="Quorum Threshold (M)"
            value={thresholdInput}
            onChange={(e) => setThresholdInput(Number(e.target.value))}
          >
            {Array.from(
              { length: totalInput - SHAMIR_MIN_THRESHOLD + 1 },
              (_, i) => SHAMIR_MIN_THRESHOLD + i,
            ).map((m) => (
              <option key={m} value={m}>
                {m} approvals required
              </option>
            ))}
          </Select>

          <Select
            id="shamir-total-select"
            label="Total Team Shares (N)"
            value={totalInput}
            onChange={(e) => handleTotalChange(Number(e.target.value))}
          >
            {Array.from(
              { length: SHAMIR_MAX_SHARES - SHAMIR_MIN_THRESHOLD + 1 },
              (_, i) => SHAMIR_MIN_THRESHOLD + i,
            ).map((n) => (
              <option key={n} value={n}>
                {n} total shares
              </option>
            ))}
          </Select>

          <Button
            type="button"
            variant="primary"
            size="md"
            onClick={handleGenerateAndSplit}
          >
            Generate &amp; Split 256-bit Key
          </Button>
        </div>
      </Card>

      {demo && (
        <Card padding="md" className="space-y-5">
          <div className="rounded-lg border border-warm-border bg-warm-canvas p-4">
            <p className="font-mono text-[10px] tracking-wider text-muted uppercase">
              Original Ephemeral 256-bit Key (32 Bytes)
            </p>
            <p className="mt-1.5 font-mono text-xs break-all text-fg">
              {demo.secretHex}
            </p>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-mono text-xs font-medium text-fg-secondary uppercase">
                Select Shares to Combine ({selectedShareIndices.length} of{" "}
                {demo.totalShares} selected · Need {demo.threshold})
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setSelectedShareIndices(demo.shares.map((s) => s.index))
                  }
                >
                  Select All
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setSelectedShareIndices([])}
                >
                  Clear Selection
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {demo.shares.map((share) => {
                const active = selectedShareIndices.includes(share.index);
                return (
                  <button
                    key={share.index}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleShareIndex(share.index)}
                    className={`cursor-pointer rounded-lg border p-3.5 text-left transition-colors ${
                      active
                        ? "border-accent bg-accent/10"
                        : "border-warm-border bg-warm-canvas hover:border-border-strong"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-fg">
                        Share #{share.index}
                      </span>
                      <Badge variant={active ? "accent" : "neutral"} size="sm">
                        {active ? "Selected" : "Excluded"}
                      </Badge>
                    </div>
                    <p className="mt-2 truncate font-mono text-[11px] text-muted">
                      {encodeBase64Url(share.data)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {reconstruction && !reconstruction.ready && (
            <AlertBanner
              variant="warning"
              title={`Quorum Not Met (${reconstruction.selectedCount} of ${reconstruction.requiredCount} shares selected)`}
            >
              Under Shamir&apos;s Secret Sharing over GF(256), any{" "}
              {reconstruction.requiredCount - 1} or fewer shares leak zero bits of
              the original 256-bit key. Reconstruction is mathematically
              impossible until at least {reconstruction.requiredCount} shares are
              selected.
            </AlertBanner>
          )}

          {reconstruction && reconstruction.ready && (
            <AlertBanner
              variant={reconstruction.matchesOriginal ? "success" : "danger"}
              title={
                reconstruction.matchesOriginal
                  ? `Quorum Met (${reconstruction.selectedCount}/${reconstruction.requiredCount} shares) · Exact 256-bit Key Reconstructed via Lagrange Interpolation`
                  : "Reconstruction mismatch detected"
              }
            >
              <p className="mt-1 font-mono text-[11px] break-all text-fg">
                {reconstruction.recoveredHex}
              </p>
            </AlertBanner>
          )}
        </Card>
      )}
    </div>
  );
}
