"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card";
import { CheckIcon, CopyIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/ToastProvider";
import {
  AUTOMATION_RECIPES,
  type AutomationRecipe,
} from "@/lib/webhooks/recipes";

export interface AutomationRecipesTabProps {
  onSelectRecipeEvents?: (
    recipe: AutomationRecipe,
  ) => void;
}

export function AutomationRecipesTab({
  onSelectRecipeEvents,
}: AutomationRecipesTabProps) {
  const { toast } = useToast();
  const [selectedId, setSelectedId] = useState<AutomationRecipe["id"]>("slack");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const selected =
    AUTOMATION_RECIPES.find((recipe) => recipe.id === selectedId) ??
    AUTOMATION_RECIPES[0]!;

  async function handleCopy(label: string, key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast({
        variant: "success",
        title: `${label} copied`,
      });
      setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      toast({
        variant: "error",
        title: "Clipboard unavailable",
        description: "Copy the snippet manually from the code block.",
      });
    }
  }

  const samplePayloadJson = JSON.stringify(selected.sampleEventPayload, null, 2);
  const sampleHeadersText = Object.entries(selected.sampleRequestHeaders)
    .map(([name, val]) => `${name}: ${val}`)
    .join("\n");

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Automation recipes</CardTitle>
            <CardDescription>
              Connect Slack, Microsoft Teams, Zapier, or n8n with HMAC-SHA-256
              verified metadata events. Plaintext filenames, secrets, and
              decryption keys never leave the client.
            </CardDescription>
          </div>
          <Badge variant="accent">Zero-knowledge events</Badge>
        </div>
      </CardHeader>

      <CardContent className="mt-5 space-y-6">
        <div className="grid gap-3 rounded-xl border border-border bg-canvas p-4 sm:grid-cols-3">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-accent">1. Pick a recipe</p>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Choose Slack, Microsoft Teams, Zapier, or n8n below.
            </p>
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-accent">
              2. Paste your webhook URL
            </p>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Click &quot;Pre-fill webhook events&quot; and paste your endpoint URL.
            </p>
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-semibold text-accent">
              3. Click Send Test Event
            </p>
            <p className="text-xs leading-relaxed text-fg-secondary">
              Verify the signed event arrives cleanly with HTTP 200.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-border bg-canvas p-4 text-xs leading-relaxed text-fg-secondary space-y-1.5">
          <p className="font-semibold text-fg">
            Direct paste vs. small relay
          </p>
          <p>
            <strong className="font-semibold text-fg">
              Direct paste (Zapier Catch Hook &amp; n8n):
            </strong>{" "}
            Paste your webhook URL straight into Gateward&apos;s{" "}
            <strong className="font-semibold text-fg">
              Webhooks &amp; Deliveries
            </strong>{" "}
            tab.
          </p>
          <p>
            <strong className="font-semibold text-fg">
              Requires a small relay (Slack &amp; Microsoft Teams):
            </strong>{" "}
            Slack Incoming Webhooks and Teams Workflows expect a formatted chat
            payload rather than raw signed JSON, so point Gateward at a tiny
            relay (for example, a Cloudflare Worker, Vercel Edge Function, or
            Zapier/n8n formatter step) that checks{" "}
            <code className="font-mono text-fg">X-Gateward-Signature</code>{" "}
            using the snippet below before posting to chat.
          </p>
        </div>

        <div
          role="group"
          aria-label="Automation recipe templates"
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          {AUTOMATION_RECIPES.map((recipe) => {
            const isSelected = recipe.id === selected.id;
            return (
              <button
                key={recipe.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setSelectedId(recipe.id)}
                className={`rounded-xl border p-4 text-left transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  isSelected
                    ? "border-accent bg-accent-soft/50 shadow-2xs ring-1 ring-accent/25"
                    : "border-border bg-surface hover:border-border-strong hover:bg-canvas/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold text-fg">
                    {recipe.name}
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium text-muted">
                  {recipe.category}
                </p>
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-fg-secondary">
                  {recipe.summary}
                </p>
              </button>
            );
          })}
        </div>

        <div className="min-w-0 space-y-5 rounded-xl border border-border bg-canvas p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-semibold text-fg">
                  {selected.name}
                </h3>
                <Badge variant="neutral" size="sm">
                  {selected.category}
                </Badge>
              </div>
              <p className="text-sm text-fg-secondary">{selected.summary}</p>
            </div>
            {onSelectRecipeEvents && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onSelectRecipeEvents(selected)}
              >
                Pre-fill webhook events
              </Button>
            )}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <div className="min-w-0 space-y-2.5">
              <h4 className="text-sm font-semibold text-fg">Setup steps</h4>
              <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-fg-secondary">
                {selected.setupSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>

            <div className="min-w-0 space-y-3">
              <h4 className="text-sm font-semibold text-fg">
                Recommended event subscriptions
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {selected.recommendedEvents.map((ev) => (
                  <span
                    key={ev}
                    className="rounded-md border border-border bg-surface px-2.5 py-1 font-mono text-xs text-fg"
                  >
                    {ev}
                  </span>
                ))}
              </div>
              <div className="pt-1">
                <p className="text-xs font-medium text-muted">
                  Example endpoint format
                </p>
                <code className="mt-1 block overflow-x-auto rounded-lg border border-border bg-surface px-3 py-2 font-mono text-xs text-fg">
                  {selected.endpointHint}
                </code>
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  Sample signed headers
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void handleCopy(
                      "Sample headers",
                      `${selected.id}-headers`,
                      sampleHeadersText,
                    )
                  }
                >
                  {copiedKey === `${selected.id}-headers` ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg">
                {sampleHeadersText}
              </pre>
            </div>

            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  Sample metadata-only event payload
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void handleCopy(
                      "Sample payload",
                      `${selected.id}-payload`,
                      samplePayloadJson,
                    )
                  }
                >
                  {copiedKey === `${selected.id}-payload` ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg">
                {samplePayloadJson}
              </pre>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  Downstream payload mapping template
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void handleCopy(
                      "Mapping template",
                      `${selected.id}-template`,
                      selected.transformerTemplate,
                    )
                  }
                >
                  {copiedKey === `${selected.id}-template` ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg">
                {selected.transformerTemplate}
              </pre>
            </div>

            <div className="min-w-0 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-fg">
                  HMAC-SHA-256 signature verification
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    void handleCopy(
                      "Verification snippet",
                      `${selected.id}-verify`,
                      selected.hmacVerificationSnippet,
                    )
                  }
                >
                  {copiedKey === `${selected.id}-verify` ? (
                    <>
                      <CheckIcon className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <CopyIcon className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </Button>
              </div>
              <pre className="overflow-x-auto rounded-lg border border-border bg-surface p-3 font-mono text-xs text-fg">
                {selected.hmacVerificationSnippet}
              </pre>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
