import { describe, expect, it } from "vitest";
import {
  evaluateDropboxAgainstPolicy,
  evaluateTransferAgainstPolicy,
  mergeEffectiveOrgPolicies,
  updateOrgPolicySchema,
} from "@/lib/orgs/policies";

describe("Organization Security Policy Engine", () => {
  it("validates policy schema bounds and normalizes recipient domains", () => {
    const parsed = updateOrgPolicySchema.safeParse({
      require_pin: true,
      require_split_key_email: false,
      force_burn_after_view: true,
      max_ttl_seconds: 3600,
      allowed_recipient_domains: [" ACME.com ", "partner.org", "acme.com"],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.allowed_recipient_domains).toEqual([
        "acme.com",
        "partner.org",
      ]);
    }

    expect(
      updateOrgPolicySchema.safeParse({
        require_pin: false,
        require_split_key_email: false,
        force_burn_after_view: false,
        max_ttl_seconds: 120,
        allowed_recipient_domains: [],
      }).success,
    ).toBe(false);
  });

  it("enforces unrestricted (null), single-org, and disjoint multi-org domain intersections", () => {
    const unrestricted = mergeEffectiveOrgPolicies([
      {
        organizationId: "org-1",
        requirePin: false,
        requireSplitKeyEmail: false,
        forceBurnAfterView: false,
        maxTtlSeconds: null,
        allowedRecipientDomains: [],
        updatedBy: null,
        updatedAt: null,
      },
    ]);
    expect(unrestricted.allowedRecipientDomains).toBeNull();
    expect(
      evaluateTransferAgainstPolicy(unrestricted, {
        hasPin: false,
        deliveryMode: "magic_link",
        burnAfterView: false,
        ttlSeconds: 86400,
      }).ok,
    ).toBe(true);

    // Multi-org disjoint domain allowlists MUST produce [] (block all domains), never null!
    const disjoint = mergeEffectiveOrgPolicies([
      {
        organizationId: "org-1",
        requirePin: true,
        requireSplitKeyEmail: false,
        forceBurnAfterView: false,
        maxTtlSeconds: 7200,
        allowedRecipientDomains: ["alpha.example"],
        updatedBy: null,
        updatedAt: null,
      },
      {
        organizationId: "org-2",
        requirePin: false,
        requireSplitKeyEmail: false,
        forceBurnAfterView: true,
        maxTtlSeconds: 3600,
        allowedRecipientDomains: ["beta.example"],
        updatedBy: null,
        updatedAt: null,
      },
    ]);
    expect(disjoint.requirePin).toBe(true);
    expect(disjoint.forceBurnAfterView).toBe(true);
    expect(disjoint.maxTtlSeconds).toBe(3600);
    expect(disjoint.allowedRecipientDomains).toEqual([]);

    const blockedByDisjoint = evaluateTransferAgainstPolicy(disjoint, {
      hasPin: true,
      deliveryMode: "split_key_email",
      burnAfterView: true,
      ttlSeconds: 3600,
      recipientEmail: "alice@alpha.example",
    });
    expect(blockedByDisjoint.ok).toBe(false);
    if (!blockedByDisjoint.ok) {
      expect(blockedByDisjoint.violation.rule).toBe("allowed_recipient_domains");
    }
  });

  it("blocks anonymous magic_link bypass when allowed_recipient_domains is set and enforces dropbox max_ttl_seconds", () => {
    const strict = mergeEffectiveOrgPolicies([
      {
        organizationId: "org-strict",
        requirePin: false,
        requireSplitKeyEmail: false,
        forceBurnAfterView: false,
        maxTtlSeconds: 3600,
        allowedRecipientDomains: ["trusted.corp"],
        updatedBy: null,
        updatedAt: null,
      },
    ]);

    const magicLinkBypass = evaluateTransferAgainstPolicy(strict, {
      hasPin: false,
      deliveryMode: "magic_link",
      burnAfterView: false,
      ttlSeconds: 3600,
    });
    expect(magicLinkBypass.ok).toBe(false);

    const dropboxViolation = evaluateDropboxAgainstPolicy(
      {
        organizationId: "org-strict",
        requirePin: false,
        requireSplitKeyEmail: false,
        forceBurnAfterView: false,
        maxTtlSeconds: 3600,
        allowedRecipientDomains: ["trusted.corp"],
        updatedBy: null,
        updatedAt: null,
      },
      86400,
    );
    expect(dropboxViolation.ok).toBe(false);
  });

  it("rejects max_downloads > 1 or unlimited when force_burn_after_view is active", () => {
    const forceBurnPolicy = mergeEffectiveOrgPolicies([
      {
        organizationId: "org-burn",
        requirePin: false,
        requireSplitKeyEmail: false,
        forceBurnAfterView: true,
        maxTtlSeconds: null,
        allowedRecipientDomains: [],
        updatedBy: null,
        updatedAt: null,
      },
    ]);

    expect(
      evaluateTransferAgainstPolicy(forceBurnPolicy, {
        hasPin: false,
        deliveryMode: "magic_link",
        burnAfterView: true,
        maxDownloads: 1,
        ttlSeconds: 3600,
      }).ok,
    ).toBe(true);

    expect(
      evaluateTransferAgainstPolicy(forceBurnPolicy, {
        hasPin: false,
        deliveryMode: "magic_link",
        burnAfterView: false,
        maxDownloads: 3,
        ttlSeconds: 3600,
      }).ok,
    ).toBe(false);

    expect(
      evaluateTransferAgainstPolicy(forceBurnPolicy, {
        hasPin: false,
        deliveryMode: "magic_link",
        burnAfterView: false,
        maxDownloads: null,
        ttlSeconds: 3600,
      }).ok,
    ).toBe(false);
  });
});
