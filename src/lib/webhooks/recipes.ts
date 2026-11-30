import type { WebhookEventType } from "@/lib/webhooks/validation";

export interface AutomationRecipe {
  id: "slack" | "teams" | "zapier" | "n8n";
  name: string;
  category: string;
  summary: string;
  recommendedEvents: readonly WebhookEventType[];
  setupSteps: readonly string[];
  endpointHint: string;
  sampleRequestHeaders: Record<string, string>;
  sampleEventPayload: Record<string, unknown>;
  transformerTemplate: string;
  hmacVerificationSnippet: string;
}

export const AUTOMATION_RECIPES: readonly AutomationRecipe[] = [
  {
    id: "slack",
    name: "Slack Channel Alerts",
    category: "ChatOps",
    summary:
      "Post real-time encrypted dropbox and intake notifications to a Slack channel using a signed webhook relay without exposing file names or keys.",
    recommendedEvents: [
      "dropbox.submission_received",
      "transfer.revealed",
      "transfer.burned",
      "room.item_added",
    ],
    setupSteps: [
      "Create an Incoming Webhook or Workflow Builder webhook in your Slack workspace.",
      "Deploy a small HTTPS relay (Cloudflare Worker, Vercel Edge Function, or internal API) that verifies X-Gateward-Signature.",
      "Register your relay URL under Webhooks in Gateward and click Send Test Event to verify HTTP 200 delivery.",
      "Format only metadata fields (transferId, dropboxId, submissionId, occurred_at) into a Slack Block Kit message.",
    ],
    endpointHint: "https://hooks.example.com/gateward-slack-relay",
    sampleRequestHeaders: {
      "Content-Type": "application/json",
      "User-Agent": "Gateward-Webhooks/1.0",
      "X-Gateward-Event": "dropbox.submission_received",
      "X-Gateward-Delivery": "8b9a3d10-4b2c-4f88-9a12-7b4d90e1f234",
      "X-Gateward-Timestamp": "1764450000",
      "X-Gateward-Signature": "t=1764450000,v1=3f8a9c...",
    },
    sampleEventPayload: {
      id: "8b9a3d10-4b2c-4f88-9a12-7b4d90e1f234",
      event: "dropbox.submission_received",
      occurred_at: "2026-11-29T20:00:00.000Z",
      data: {
        dropboxId: "4d11932e-8a6b-4d0e-bc52-1a2b3c4d5e6f",
        transferId: "f90a1b2c-3d4e-4567-890a-bcdef1234567",
        submissionId: "91c2d3e4-f5a6-4789-9012-3456789abcde",
        zeroKnowledge: true,
      },
    },
    transformerTemplate: JSON.stringify(
      {
        text: "Gateward encrypted submission received",
        blocks: [
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: "*New Encrypted Dropbox Submission*\n*Event:* `{{event}}`\n*Transfer ID:* `{{data.transferId}}`\n*Occurred:* `{{occurred_at}}`\n*Zero-Knowledge:* Plaintext filenames and keys stay client-side.",
            },
          },
        ],
      },
      null,
      2,
    ),
    hmacVerificationSnippet: [
      'import { createHmac, timingSafeEqual } from "node:crypto";',
      "",
      "export function verifyGatewardSignature(rawBody, signatureHeader, secret) {",
      '  const parts = Object.fromEntries(signatureHeader.split(",").map((p) => p.split("=")));',
      "  if (!parts.t || !parts.v1) return false;",
      '  const expected = createHmac("sha256", secret).update(`${parts.t}.${rawBody}`).digest("hex");',
      '  return timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"));',
      "}",
    ].join("\n"),
  },
  {
    id: "teams",
    name: "Microsoft Teams Workflows",
    category: "Team Notifications",
    summary:
      "Send Adaptive Card alerts to a Microsoft Teams channel when a client opens a package, receives a dropbox slot review, or completes a transfer attestation.",
    recommendedEvents: [
      "transfer.revealed",
      "transfer.burned",
      "transfer.attested",
      "dropbox.slot_reviewed",
    ],
    setupSteps: [
      "In Microsoft Teams, open the target channel and add a Workflows webhook ('Post to a channel when a webhook request is received').",
      "Place an HMAC verification gateway in front of the Teams Workflow URL (Teams expects Adaptive Card JSON rather than raw Gateward envelopes).",
      "Subscribe to the recommended lifecycle events and run Send Test Event to validate signature checks.",
    ],
    endpointHint: "https://relay.example.com/gateward-teams-card",
    sampleRequestHeaders: {
      "Content-Type": "application/json",
      "User-Agent": "Gateward-Webhooks/1.0",
      "X-Gateward-Event": "transfer.revealed",
      "X-Gateward-Delivery": "e512008a-20c1-44dd-a980-41d0f81e2c11",
      "X-Gateward-Timestamp": "1764450015",
      "X-Gateward-Signature": "t=1764450015,v1=7a12f0...",
    },
    sampleEventPayload: {
      id: "e512008a-20c1-44dd-a980-41d0f81e2c11",
      event: "transfer.revealed",
      occurred_at: "2026-11-29T20:00:15.000Z",
      data: {
        transferId: "7a8b9c0d-1e2f-43a4-b5c6-7d8e9f0a1b2c",
        viewsRemaining: 0,
        zeroKnowledge: true,
      },
    },
    transformerTemplate: JSON.stringify(
      {
        type: "message",
        attachments: [
          {
            contentType: "application/vnd.microsoft.card.adaptive",
            content: {
              $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
              type: "AdaptiveCard",
              version: "1.4",
              body: [
                {
                  type: "TextBlock",
                  size: "Medium",
                  weight: "Bolder",
                  text: "Gateward Transfer Revealed",
                },
                {
                  type: "FactSet",
                  facts: [
                    { title: "Event", value: "{{event}}" },
                    { title: "Transfer ID", value: "{{data.transferId}}" },
                    { title: "Occurred At", value: "{{occurred_at}}" },
                  ],
                },
              ],
            },
          },
        ],
      },
      null,
      2,
    ),
    hmacVerificationSnippet: [
      "import hmac, hashlib",
      "",
      "def verify_gateward_signature(raw_body: bytes, sig_header: str, secret: str) -> bool:",
      '    parts = dict(item.split("=", 1) for item in sig_header.split(",") if "=" in item)',
      '    ts, sig = parts.get("t"), parts.get("v1")',
      "    if not ts or not sig:",
      "        return False",
      '    signed = f"{ts}.".encode("utf-8") + raw_body',
      '    expected = hmac.new(secret.encode("utf-8"), signed, hashlib.sha256).hexdigest()',
      "    return hmac.compare_digest(expected, sig)",
    ].join("\n"),
  },
  {
    id: "zapier",
    name: "Zapier Catch Hook",
    category: "No-Code Automation",
    summary:
      "Trigger downstream CRM tasks, billing updates, or case-management notes in Zapier whenever encrypted client intake events occur.",
    recommendedEvents: [
      "dropbox.submission_received",
      "dropbox.slot_reviewed",
      "matter.created",
      "transfer.attested",
    ],
    setupSteps: [
      "Create a Zap with 'Webhooks by Zapier' -> 'Catch Raw Hook' (required so the unparsed request body is preserved for HMAC checks).",
      "Copy your Zapier Catch Hook URL into Gateward Webhooks and select the intake/matter events.",
      "Add a Code by Zapier step to verify X-Gateward-Signature against your Gateward webhook signing secret before routing data.",
      "Click Send Test Event in Gateward to populate Zapier sample fields with a signed webhook.test payload.",
    ],
    endpointHint: "https://hooks.zapier.com/hooks/catch/0000000/abc1234/",
    sampleRequestHeaders: {
      "Content-Type": "application/json",
      "User-Agent": "Gateward-Webhooks/1.0",
      "X-Gateward-Event": "matter.created",
      "X-Gateward-Delivery": "19a04e55-7e20-4c9a-9f12-001122334455",
      "X-Gateward-Timestamp": "1764450030",
      "X-Gateward-Signature": "t=1764450030,v1=91de42...",
    },
    sampleEventPayload: {
      id: "19a04e55-7e20-4c9a-9f12-001122334455",
      event: "matter.created",
      occurred_at: "2026-11-29T20:00:30.000Z",
      data: {
        matterId: "c3d4e5f6-1122-4334-a556-77889900aabb",
        slotCount: 4,
        zeroKnowledge: true,
      },
    },
    transformerTemplate: JSON.stringify(
      {
        zapAction: "Update CRM Record",
        mappedFields: {
          deliveryId: "{{id}}",
          eventType: "{{event}}",
          matterId: "{{data.matterId}}",
          createdAt: "{{occurred_at}}",
        },
        note: "Matter metadata only — attachments and titles remain zero-knowledge encrypted inside Gateward.",
      },
      null,
      2,
    ),
    hmacVerificationSnippet: [
      'const crypto = require("node:crypto");',
      "",
      "// In Zapier: use 'Catch Raw Hook' + Code step with inputData.rawBody",
      "const parts = Object.fromEntries(",
      '  (inputData.signature || "").split(",").map((entry) => entry.split("=")),',
      ");",
      'const expected = crypto.createHmac("sha256", inputData.secret).update(`${parts.t}.${inputData.rawBody}`).digest("hex");',
      'const valid = Boolean(parts.v1) && crypto.timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"));',
      "output = [{ valid, payload: JSON.parse(inputData.rawBody) }];",
    ].join("\n"),
  },
  {
    id: "n8n",
    name: "n8n Self-Hosted Workflow",
    category: "Workflow Orchestration",
    summary:
      "Connect self-hosted n8n nodes to Gateward webhook events and scoped CLI/REST API actions with strict signature verification.",
    recommendedEvents: [
      "transfer.created",
      "transfer.burned",
      "room.item_added",
      "compliance.pack_exported",
    ],
    setupSteps: [
      "Add a Webhook node in n8n (HTTP Method: POST) and turn on 'Raw Body' in options so HMAC verification reads exact bytes.",
      "Follow with a Code/Crypto node that checks X-Gateward-Signature using t=<timestamp>.<rawBody>.",
      "Optionally store a scoped GATEWARD_API_KEY (transfers:read, transfers:write) in n8n credentials to query non-sensitive metadata via REST or gateward CLI.",
      "Use Send Test Event in Gateward to capture an immediate webhook.test sample schema in n8n.",
    ],
    endpointHint: "https://n8n.example.com/webhook/gateward-events",
    sampleRequestHeaders: {
      "Content-Type": "application/json",
      "User-Agent": "Gateward-Webhooks/1.0",
      "X-Gateward-Event": "room.item_added",
      "X-Gateward-Delivery": "71f42c10-9c88-4f10-8112-aa55bb66cc77",
      "X-Gateward-Timestamp": "1764450045",
      "X-Gateward-Signature": "t=1764450045,v1=5c30e1...",
    },
    sampleEventPayload: {
      id: "71f42c10-9c88-4f10-8112-aa55bb66cc77",
      event: "room.item_added",
      occurred_at: "2026-11-29T20:00:45.000Z",
      data: {
        roomId: "99aabbcc-1122-4334-8556-ddeeff001122",
        itemId: "55443322-1122-4334-8556-ddeeff001122",
        zeroKnowledge: true,
      },
    },
    transformerTemplate: JSON.stringify(
      {
        n8nNode: "Gateward Signature Guard + Router",
        routes: {
          "webhook.test": "Respond 200 OK + record probe check",
          "room.item_added": "Notify legal ops + archive metadata record",
          "compliance.pack_exported": "Store signed compliance archive reference",
        },
        cliFollowUp:
          "GATEWARD_URL=https://gateward.dev GATEWARD_API_KEY=gw_live_... npx gateward transfers list --json",
      },
      null,
      2,
    ),
    hmacVerificationSnippet: [
      "// n8n Code node (after Webhook node with Raw Body enabled)",
      'const crypto = require("node:crypto");',
      'const sig = $input.first().headers["x-gateward-signature"] || "";',
      "const rawBody = $input.first().binary?.data ? Buffer.from($input.first().binary.data.data, 'base64').toString('utf8') : JSON.stringify($input.first().json);",
      'const parts = Object.fromEntries(sig.split(",").map((s) => s.split("=")));',
      'const expected = crypto.createHmac("sha256", $env.GATEWARD_WEBHOOK_SECRET).update(`${parts.t}.${rawBody}`).digest("hex");',
      'if (!parts.v1 || !crypto.timingSafeEqual(Buffer.from(parts.v1, "hex"), Buffer.from(expected, "hex"))) {',
      '  throw new Error("Invalid Gateward webhook signature");',
      "}",
      "return $input.all();",
    ].join("\n"),
  },
];
