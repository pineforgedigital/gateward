import { describe, expect, it } from "vitest";
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  isNotificationEventEnabled,
  isSecurityEmailAlwaysEnabled,
  NOTIFICATION_EVENT_PREF_COLUMN,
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
  });
});
