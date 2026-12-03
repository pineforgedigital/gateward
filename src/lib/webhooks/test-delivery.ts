import { randomUUID } from "node:crypto";
import {
  assertSafeWebhookTarget,
  sendPinnedHttpRequest,
} from "@/lib/security/ssrf";
import { signWebhookPayload } from "@/lib/webhooks/signing";

export const WEBHOOK_TEST_EVENT = "webhook.test" as const;
export const MAX_TEST_RESPONSE_BYTES = 4096;
export const WEBHOOK_TEST_TIMEOUT_MS = 10_000;

export interface WebhookTestPayload {
  id: string;
  event: typeof WEBHOOK_TEST_EVENT;
  occurred_at: string;
  data: {
    webhookId: string;
    message: string;
    zeroKnowledge: true;
  };
}

export interface WebhookTestDeliveryHeaders {
  "User-Agent": string;
  "Content-Type": string;
  "X-Gateward-Event": string;
  "X-Gateward-Delivery": string;
  "X-Gateward-Timestamp": string;
  "X-Gateward-Signature": string;
}

export interface WebhookTestDeliveryResult {
  delivered: boolean;
  deliveryId: string;
  statusCode: number | null;
  latencyMs: number;
  error: string | null;
  responseSnippet: string | null;
  headers: WebhookTestDeliveryHeaders;
  payload: WebhookTestPayload;
}

/**
 * Builds the zero-knowledge test event envelope for an interactive webhook probe.
 */
export function buildWebhookTestPayload(
  webhookId: string,
  deliveryId: string = randomUUID(),
  occurredAt: string = new Date().toISOString(),
): WebhookTestPayload {
  return {
    id: deliveryId,
    event: WEBHOOK_TEST_EVENT,
    occurred_at: occurredAt,
    data: {
      webhookId,
      message: "Signed Gateward webhook test event (metadata-only, zero-knowledge)",
      zeroKnowledge: true,
    },
  };
}

/**
 * Reads at most MAX_TEST_RESPONSE_BYTES from a Response body stream before cancelling,
 * preventing oversized or slow endpoints from exhausting server memory.
 */
export async function readBoundedWebhookResponseSnippet(
  response: Response,
  maxBytes: number = MAX_TEST_RESPONSE_BYTES,
): Promise<string> {
  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }

      const remaining = maxBytes - totalBytes;
      const slice =
        value.byteLength > remaining ? value.subarray(0, remaining) : value;
      chunks.push(slice);
      totalBytes += slice.byteLength;

      if (totalBytes >= maxBytes) {
        await reader.cancel();
        break;
      }
    }
  } catch {
    // Ignore stream cancellation or read termination errors on truncated snippets.
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) {
    return "";
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/**
 * Performs live SSRF re-validation, signs a metadata-only webhook.test payload with
 * HMAC-SHA-256, and dispatches a single direct POST (redirects blocked) with a bounded response read.
 */
export async function deliverWebhookTestEvent(params: {
  webhookId: string;
  targetUrl: string;
  signingSecret: string;
  fetchImpl?: typeof fetch;
}): Promise<WebhookTestDeliveryResult> {
  const deliveryId = randomUUID();
  const payload = buildWebhookTestPayload(params.webhookId, deliveryId);
  const rawBody = JSON.stringify(payload);
  const signed = await signWebhookPayload(params.signingSecret, rawBody);

  const headers: WebhookTestDeliveryHeaders = {
    "User-Agent": "Gateward-Webhooks/1.0",
    "Content-Type": "application/json",
    "X-Gateward-Event": WEBHOOK_TEST_EVENT,
    "X-Gateward-Delivery": deliveryId,
    "X-Gateward-Timestamp": String(signed.timestamp),
    "X-Gateward-Signature": signed.header,
  };

  const ssrf = await assertSafeWebhookTarget(params.targetUrl);
  if (!ssrf.ok || !ssrf.normalizedUrl || !ssrf.resolvedAddresses) {
    return {
      delivered: false,
      deliveryId,
      statusCode: null,
      latencyMs: 0,
      error: ssrf.error ?? "Target URL blocked by SSRF policy",
      responseSnippet: null,
      headers,
      payload,
    };
  }

  const startedAt = Date.now();

  try {
    let statusCode: number;
    let snippet: string;

    if (params.fetchImpl) {
      const response = await params.fetchImpl(ssrf.normalizedUrl, {
        method: "POST",
        headers: { ...headers },
        body: rawBody,
        redirect: "manual",
        signal: AbortSignal.timeout(WEBHOOK_TEST_TIMEOUT_MS),
      });
      statusCode = response.status;
      snippet = await readBoundedWebhookResponseSnippet(response);
    } else {
      const pinnedRes = await sendPinnedHttpRequest({
        url: ssrf.normalizedUrl,
        resolvedAddresses: ssrf.resolvedAddresses,
        method: "POST",
        headers: { ...headers },
        body: rawBody,
        timeoutMs: WEBHOOK_TEST_TIMEOUT_MS,
        maxResponseBytes: MAX_TEST_RESPONSE_BYTES,
      });
      statusCode = pinnedRes.status;
      snippet =
        pinnedRes.bodyBuffer.byteLength > 0
          ? new TextDecoder("utf-8", { fatal: false }).decode(
              pinnedRes.bodyBuffer,
            )
          : "";
    }

    const latencyMs = Math.max(0, Date.now() - startedAt);

    if (statusCode >= 300 && statusCode < 400) {
      return {
        delivered: false,
        deliveryId,
        statusCode,
        latencyMs,
        error: `Endpoint responded with HTTP ${statusCode} redirect (redirects are blocked)`,
        responseSnippet: snippet || null,
        headers,
        payload,
      };
    }

    if (statusCode >= 200 && statusCode < 300) {
      return {
        delivered: true,
        deliveryId,
        statusCode,
        latencyMs,
        error: null,
        responseSnippet: snippet || null,
        headers,
        payload,
      };
    }

    return {
      delivered: false,
      deliveryId,
      statusCode,
      latencyMs,
      error: snippet
        ? `HTTP ${statusCode}: ${snippet.slice(0, 200)}`
        : `HTTP ${statusCode}`,
      responseSnippet: snippet || null,
      headers,
      payload,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const message =
      err instanceof Error ? err.message : "Webhook test delivery request failed";
    return {
      delivered: false,
      deliveryId,
      statusCode: null,
      latencyMs,
      error: message.slice(0, 300),
      responseSnippet: null,
      headers,
      payload,
    };
  }
}
