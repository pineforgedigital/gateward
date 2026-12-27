import { describe, expect, it } from "vitest";
import {
  isSentinelWebhookConfigured,
  resolveSentinelWebhookConfig,
} from "@/lib/sentinel/alerts";

describe("resolveSentinelWebhookConfig fail-closed production policy", () => {
  it("returns null when SENTINEL_ALERT_WEBHOOK_URL is unset or blank", () => {
    expect(resolveSentinelWebhookConfig({ NODE_ENV: "production" })).toBeNull();
    expect(
      resolveSentinelWebhookConfig({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "   ",
        SENTINEL_ALERT_WEBHOOK_SECRET: "super-secret",
      }),
    ).toBeNull();
    expect(
      isSentinelWebhookConfigured({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "",
      }),
    ).toBe(false);
  });

  it("fails closed in production when SENTINEL_ALERT_WEBHOOK_SECRET is missing or whitespace", () => {
    expect(
      resolveSentinelWebhookConfig({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "https://alerts.example.com/sentinel",
      }),
    ).toBeNull();

    expect(
      resolveSentinelWebhookConfig({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "https://alerts.example.com/sentinel",
        SENTINEL_ALERT_WEBHOOK_SECRET: "   ",
      }),
    ).toBeNull();

    expect(
      isSentinelWebhookConfigured({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "https://alerts.example.com/sentinel",
      }),
    ).toBe(false);
  });

  it("returns config in production when both URL and secret are configured", () => {
    const config = resolveSentinelWebhookConfig({
      NODE_ENV: "production",
      SENTINEL_ALERT_WEBHOOK_URL: " https://alerts.example.com/sentinel ",
      SENTINEL_ALERT_WEBHOOK_SECRET: " whsec_prod_123 ",
    });

    expect(config).toEqual({
      url: "https://alerts.example.com/sentinel",
      secret: "whsec_prod_123",
    });
    expect(
      isSentinelWebhookConfigured({
        NODE_ENV: "production",
        SENTINEL_ALERT_WEBHOOK_URL: "https://alerts.example.com/sentinel",
        SENTINEL_ALERT_WEBHOOK_SECRET: "whsec_prod_123",
      }),
    ).toBe(true);
  });

  it("permits secretless webhook configuration in non-production environments", () => {
    expect(
      resolveSentinelWebhookConfig({
        NODE_ENV: "development",
        SENTINEL_ALERT_WEBHOOK_URL: "https://alerts.example.com/dev",
      }),
    ).toEqual({
      url: "https://alerts.example.com/dev",
      secret: null,
    });
  });
});
