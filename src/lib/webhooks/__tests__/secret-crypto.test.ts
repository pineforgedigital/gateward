import { describe, expect, it } from "vitest";
import {
  decryptWebhookSecret,
  encryptWebhookSecret,
  generateWebhookSigningSecret,
} from "@/lib/webhooks/secret-crypto";

const WEBHOOK_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_WEBHOOK_ID = "22222222-3333-4444-8555-666666666666";

const OLD_ENV = {
  NODE_ENV: "production",
  NEXT_PUBLIC_APP_URL: "https://gateward.dev",
  WEBHOOK_SECRET_ENCRYPTION_KEY:
    "old-webhook-master-key-material-000000000000000000000000",
};

describe("Envelope-encrypted webhook signing secrets", () => {
  it("encrypts and decrypts webhook secrets bound to webhookId AAD", async () => {
    const rawSecret = generateWebhookSigningSecret();
    expect(rawSecret.startsWith("whsec_")).toBe(true);

    const encrypted = await encryptWebhookSecret(WEBHOOK_ID, rawSecret, OLD_ENV);
    expect(await decryptWebhookSecret(WEBHOOK_ID, encrypted, OLD_ENV)).toBe(
      rawSecret,
    );

    await expect(
      decryptWebhookSecret(OTHER_WEBHOOK_ID, encrypted, OLD_ENV),
    ).rejects.toThrow();
  });

  it("supports zero-downtime key rotation via WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS decrypt fallback", async () => {
    const rawSecret = generateWebhookSigningSecret();
    const oldEncrypted = await encryptWebhookSecret(
      WEBHOOK_ID,
      rawSecret,
      OLD_ENV,
    );

    const rotatedEnv = {
      NODE_ENV: "production",
      NEXT_PUBLIC_APP_URL: "https://gateward.dev",
      WEBHOOK_SECRET_ENCRYPTION_KEY:
        "new-webhook-master-key-material-111111111111111111111111",
      WEBHOOK_SECRET_ENCRYPTION_KEY_PREVIOUS:
        OLD_ENV.WEBHOOK_SECRET_ENCRYPTION_KEY,
    };

    expect(
      await decryptWebhookSecret(WEBHOOK_ID, oldEncrypted, rotatedEnv),
    ).toBe(rawSecret);

    const newEncrypted = await encryptWebhookSecret(
      WEBHOOK_ID,
      "whsec_fresh_secret",
      rotatedEnv,
    );
    expect(
      await decryptWebhookSecret(WEBHOOK_ID, newEncrypted, rotatedEnv),
    ).toBe("whsec_fresh_secret");
    await expect(
      decryptWebhookSecret(WEBHOOK_ID, newEncrypted, OLD_ENV),
    ).rejects.toThrow();
  });
});
