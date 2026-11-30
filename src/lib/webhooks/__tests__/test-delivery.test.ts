import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  AUTOMATION_RECIPES,
  type AutomationRecipe,
} from "@/lib/webhooks/recipes";
import {
  buildWebhookTestPayload,
  deliverWebhookTestEvent,
  MAX_TEST_RESPONSE_BYTES,
  readBoundedWebhookResponseSnippet,
  WEBHOOK_TEST_EVENT,
} from "@/lib/webhooks/test-delivery";
import { WEBHOOK_EVENTS } from "@/lib/webhooks/validation";

describe("webhook test-event delivery & automation recipes", () => {
  it("builds metadata-only webhook.test payloads with zero plaintext or key leakage", () => {
    const payload = buildWebhookTestPayload(
      "11111111-2222-4333-8444-555555555555",
      "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      "2026-11-29T20:00:00.000Z",
    );

    expect(payload).toEqual({
      id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      event: "webhook.test",
      occurred_at: "2026-11-29T20:00:00.000Z",
      data: {
        webhookId: "11111111-2222-4333-8444-555555555555",
        message: "Signed Gateward webhook test event (metadata-only, zero-knowledge)",
        zeroKnowledge: true,
      },
    });
  });

  it("caps response snippet reads strictly at 4 KiB", async () => {
    const chunksToSend = [
      new Uint8Array(3000).fill(65), // 'A'
      new Uint8Array(3000).fill(66), // 'B'
      new Uint8Array(3000).fill(67), // 'C' — should never be needed after cancel
    ];
    let idx = 0;
    let cancelled = false;

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const next = chunksToSend[idx++];
        if (next) {
          controller.enqueue(next);
        } else {
          controller.close();
        }
      },
      cancel() {
        cancelled = true;
      },
    });

    const response = new Response(stream, { status: 200 });
    const snippet = await readBoundedWebhookResponseSnippet(
      response,
      MAX_TEST_RESPONSE_BYTES,
    );

    expect(Buffer.byteLength(snippet, "utf8")).toBe(4096);
    expect(snippet.slice(0, 5)).toBe("AAAAA");
    expect(snippet.slice(-5)).toBe("BBBBB");
    expect(cancelled).toBe(true);
  });

  it("blocks private SSRF targets before dispatching fetch", async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const result = await deliverWebhookTestEvent({
      webhookId: "11111111-2222-4333-8444-555555555555",
      targetUrl: "http://127.0.0.1:9999/hook",
      signingSecret: "whsec_test_secret_12345",
      fetchImpl: fetchMock,
    });

    expect(result.delivered).toBe(false);
    expect(result.statusCode).toBeNull();
    expect(result.error).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signs webhook.test requests using HMAC-SHA-256 and enforces redirect: manual", async () => {
    const secret = "whsec_test_signing_key_abcdef";
    let capturedInit: RequestInit | undefined;

    const fetchMock = vi.fn<typeof fetch>(async (_input, init) => {
      capturedInit = init;
      return new Response("ok", { status: 200 });
    });

    const result = await deliverWebhookTestEvent({
      webhookId: "11111111-2222-4333-8444-555555555555",
      targetUrl: "https://example.com/webhooks/gateward",
      signingSecret: secret,
      fetchImpl: fetchMock,
    });

    expect(result.delivered).toBe(true);
    expect(result.statusCode).toBe(200);
    expect(result.responseSnippet).toBe("ok");
    expect(capturedInit?.redirect).toBe("manual");

    const rawBody = String(capturedInit?.body ?? "");
    const headers = result.headers;
    expect(headers["X-Gateward-Event"]).toBe(WEBHOOK_TEST_EVENT);
    const ts = headers["X-Gateward-Timestamp"];
    const expectedHex = createHmac("sha256", secret)
      .update(`${ts}.${rawBody}`, "utf8")
      .digest("hex");
    expect(headers["X-Gateward-Signature"]).toBe(`t=${ts},v1=${expectedHex}`);
  });

  it("treats 3xx redirect responses as failed deliveries instead of following", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(null, { status: 302, headers: { Location: "http://169.254.169.254" } }),
    );

    const result = await deliverWebhookTestEvent({
      webhookId: "11111111-2222-4333-8444-555555555555",
      targetUrl: "https://example.com/redirect",
      signingSecret: "whsec_redirect_test",
      fetchImpl: fetchMock,
    });

    expect(result.delivered).toBe(false);
    expect(result.statusCode).toBe(302);
    expect(result.error).toContain("redirect");
  });

  it("exposes metadata-only zero-knowledge automation recipes for Slack, Teams, Zapier, and n8n", () => {
    const ids = AUTOMATION_RECIPES.map((r: AutomationRecipe) => r.id);
    expect(ids).toEqual(["slack", "teams", "zapier", "n8n"]);

    for (const recipe of AUTOMATION_RECIPES) {
      for (const ev of recipe.recommendedEvents) {
        expect(WEBHOOK_EVENTS).toContain(ev);
      }
      expect(WEBHOOK_EVENTS).toContain(recipe.sampleEventPayload.event);
      expect(recipe.sampleRequestHeaders["X-Gateward-Event"]).toBe(
        recipe.sampleEventPayload.event,
      );
      const jsonText = JSON.stringify(recipe.sampleEventPayload);
      expect(jsonText).toContain('"zeroKnowledge":true');
      expect(jsonText).not.toContain("masterKey");
      expect(jsonText).not.toContain("mtk");
      expect(recipe.hmacVerificationSnippet).not.toContain("console.");
      expect(recipe.setupSteps.length).toBeGreaterThanOrEqual(3);
    }
  });
});
