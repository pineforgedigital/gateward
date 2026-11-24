import { describe, expect, it } from "vitest";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  generateWebhookSigningSecret,
} from "@/lib/webhooks/secret-crypto";
import {
  computeWebhookRetryDelaySeconds,
  signWebhookPayload,
  verifyWebhookSignature,
} from "@/lib/webhooks/signing";

describe("Webhook HMAC signing & at-rest secret encryption", () => {
  it("encrypts and authenticates webhook secrets under webhookId AAD", async () => {
    const env = {
      NODE_ENV: "production",
      WEBHOOK_SECRET_ENCRYPTION_KEY: "test-webhook-secret-encryption-key-0001",
    };
    const webhookId = "12345678-1234-4123-8123-1234567890ab";
    const secret = generateWebhookSigningSecret();
    expect(secret.startsWith("whsec_")).toBe(true);

    const ciphertext = await encryptWebhookSecret(webhookId, secret, env);
    const decrypted = await decryptWebhookSecret(webhookId, ciphertext, env);
    expect(decrypted).toBe(secret);

    // Wrong webhook ID AAD must fail GCM tag verification
    await expect(
      decryptWebhookSecret(
        "aaaaaaaa-1234-4123-8123-1234567890ab",
        ciphertext,
        env,
      ),
    ).rejects.toThrow();

    // Production without explicit WEBHOOK_SECRET_ENCRYPTION_KEY must fail closed
    await expect(
      encryptWebhookSecret(webhookId, secret, {
        NODE_ENV: "production",
        NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      }),
    ).rejects.toThrow();
  });

  it("enforces replay window, constant-time HMAC verification, and exponential backoff schedule", async () => {
    const secret = generateWebhookSigningSecret();
    const body = JSON.stringify({ event: "transfer.burned", id: "abc" });
    const ts = 1_795_521_600;
    const signed = await signWebhookPayload(secret, body, ts);

    const ok = await verifyWebhookSignature(secret, body, signed.header, {
      nowSec: ts + 60,
    });
    expect(ok.valid).toBe(true);

    const expired = await verifyWebhookSignature(secret, body, signed.header, {
      nowSec: ts + 600,
    });
    expect(expired.valid).toBe(false);

    expect(computeWebhookRetryDelaySeconds(1)).toBe(30);
    expect(computeWebhookRetryDelaySeconds(2)).toBe(120);
    expect(computeWebhookRetryDelaySeconds(3)).toBe(600);
    expect(computeWebhookRetryDelaySeconds(4)).toBe(3600);
    expect(computeWebhookRetryDelaySeconds(5)).toBe(21600);
  });
});
