import { describe, expect, it } from "vitest";
import type { EffectiveOrgPolicy } from "../../orgs/policies";
import { STARTER_TEMPLATE_PRESETS } from "../presets";
import {
  clampTemplateDefaultsWithPolicy,
  createTemplateSchema,
} from "../validation";

describe("Request Templates Validation & Org Policy Clamping", () => {
  it("validates all starter blueprints against createTemplateSchema", () => {
    expect(STARTER_TEMPLATE_PRESETS.length).toBeGreaterThanOrEqual(4);
    for (const preset of STARTER_TEMPLATE_PRESETS) {
      const parsed = createTemplateSchema.safeParse({
        name: preset.name,
        category: preset.category,
        target_kind: preset.target_kind,
        default_ttl_seconds: preset.default_ttl_seconds,
        require_pin: preset.require_pin,
        burn_after_view: preset.burn_after_view,
        max_downloads: preset.max_downloads,
        max_submissions: preset.max_submissions,
        ...(preset.intake_schema.length > 0
          ? { intake_schema: preset.intake_schema }
          : {}),
      });
      expect(parsed.success, `Preset ${preset.slug} failed schema`).toBe(true);
    }
  });

  it("rejects personal quorum_threshold and non-dropbox intake_schema", () => {
    const personalQuorum = createTemplateSchema.safeParse({
      name: "Invalid Quorum",
      target_kind: "dropbox",
      organization_id: null,
      quorum_threshold: 2,
    });
    expect(personalQuorum.success).toBe(false);

    const roomIntake = createTemplateSchema.safeParse({
      name: "Room With Intake",
      target_kind: "room",
      intake_schema: [
        { key: "tax_id", label: "Tax ID", kind: "text", required: true },
      ],
    });
    expect(roomIntake.success).toBe(false);
  });

  it("clamps weaker template defaults against stricter organization security policy", () => {
    const strictPolicy: EffectiveOrgPolicy = {
      organizationIds: ["org-1"],
      requirePin: true,
      requireSplitKeyEmail: true,
      forceBurnAfterView: true,
      maxTtlSeconds: 86_400,
      allowedRecipientDomains: ["partner.com"],
    };

    const clamped = clampTemplateDefaultsWithPolicy(
      {
        default_ttl_seconds: 604_800,
        require_pin: false,
        burn_after_view: false,
        require_attestation: false,
        max_downloads: 5,
        max_submissions: 10,
        quorum_threshold: null,
        intake_schema: null,
      },
      strictPolicy,
    );

    expect(clamped.clampedByPolicy).toBe(true);
    expect(clamped.requirePin).toBe(true);
    expect(clamped.burnAfterView).toBe(true);
    expect(clamped.maxDownloads).toBe(1);
    expect(clamped.ttlSeconds).toBe(86_400);
  });
});
