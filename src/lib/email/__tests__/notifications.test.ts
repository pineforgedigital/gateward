import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  isNotificationEventEnabled,
  isSecurityEmailAlwaysEnabled,
  NOTIFICATION_EVENT_PREF_COLUMN,
  resolveNotificationOrigin,
  type NotificationPreferenceEvent,
  type SecurityCriticalEmailKind,
} from "@/lib/email/notifications";

const ALL_EVENTS: readonly NotificationPreferenceEvent[] = [
  "transfer_viewed",
  "transfer_burned",
  "dropbox_submission",
  "attestation_completed",
  "room_item",
  "expiry_summary",
];

const SECURITY_EMAILS: readonly SecurityCriticalEmailKind[] = [
  "email_verification",
  "password_reset",
  "split_key_otp",
  "split_key_handoff",
  "org_invite",
  "contact_drop",
];

describe("Granular notification preference gating (P2-5)", () => {
  it("defaults all 6 configurable activity notifications to enabled", () => {
    for (const event of ALL_EVENTS) {
      expect(isNotificationEventEnabled(event, undefined)).toBe(true);
      expect(isNotificationEventEnabled(event, null)).toBe(true);
      expect(isNotificationEventEnabled(event, {})).toBe(true);
      expect(
        isNotificationEventEnabled(event, DEFAULT_NOTIFICATION_PREFERENCES),
      ).toBe(true);
    }
  });

  it("suppresses only the specific event toggled to false while leaving others enabled", () => {
    for (const disabledEvent of ALL_EVENTS) {
      const col = NOTIFICATION_EVENT_PREF_COLUMN[disabledEvent];
      const partial = {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        [col]: false,
      };
      for (const candidate of ALL_EVENTS) {
        expect(isNotificationEventEnabled(candidate, partial)).toBe(
          candidate !== disabledEvent,
        );
      }
    }
  });

  it("keeps security-critical and explicit delivery emails always enabled", () => {
    for (const kind of SECURITY_EMAILS) {
      expect(isSecurityEmailAlwaysEnabled(kind)).toBe(true);
    }
    expect(isSecurityEmailAlwaysEnabled("operator_account_action")).toBe(true);
  });

  describe("resolveNotificationOrigin", () => {
    const origAppUrl = process.env.NEXT_PUBLIC_APP_URL;

    afterEach(() => {
      if (origAppUrl === undefined) {
        delete process.env.NEXT_PUBLIC_APP_URL;
      } else {
        process.env.NEXT_PUBLIC_APP_URL = origAppUrl;
      }
      vi.unstubAllEnvs();
    });

    it("normalizes NEXT_PUBLIC_APP_URL even if trailing slash or scheme is missing", () => {
      process.env.NEXT_PUBLIC_APP_URL = "gateward.dev/";
      expect(resolveNotificationOrigin()).toBe("https://gateward.dev");
    });

    it("uses forwarded host headers behind reverse proxies and ignores internal 0.0.0.0 bind addresses", () => {
      delete process.env.NEXT_PUBLIC_APP_URL;
      vi.stubEnv("NODE_ENV", "production");

      const proxiedReq = new Request("http://0.0.0.0:3000/api/operator/users/1", {
        headers: {
          "x-forwarded-host": "gateward.dev",
          "x-forwarded-proto": "https",
        },
      });
      expect(resolveNotificationOrigin(proxiedReq)).toBe("https://gateward.dev");

      const internalOnlyReq = new Request("http://0.0.0.0:3000/api/operator/users/1");
      expect(resolveNotificationOrigin(internalOnlyReq)).toBe("https://gateward.dev");
    });
  });
});
