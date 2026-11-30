import { describe, expect, it } from "vitest";
import { STARTER_TEMPLATE_PRESETS } from "@/lib/templates/presets";
import { createTemplateSchema } from "@/lib/templates/validation";

describe("Starter Template Packs", () => {
  it("contains unique slugs and passes createTemplateSchema validation for every pack", () => {
    expect(STARTER_TEMPLATE_PRESETS.length).toBeGreaterThanOrEqual(4);
    const slugs = new Set<string>();

    for (const preset of STARTER_TEMPLATE_PRESETS) {
      expect(slugs.has(preset.slug)).toBe(false);
      slugs.add(preset.slug);

      const parsed = createTemplateSchema.safeParse({
        name: preset.name,
        category: preset.category,
        target_kind: preset.target_kind,
        organization_id: null,
        default_ttl_seconds: preset.default_ttl_seconds,
        require_pin: preset.require_pin,
        burn_after_view: preset.burn_after_view,
        ...(preset.require_attestation ? { require_attestation: true } : {}),
        ...(preset.required_attestation_count
          ? { required_attestation_count: preset.required_attestation_count }
          : {}),
        ...(preset.watermark_preview ? { watermark_preview: true } : {}),
        ...(preset.max_downloads !== null
          ? { max_downloads: preset.max_downloads }
          : {}),
        ...(preset.max_submissions !== null
          ? { max_submissions: preset.max_submissions }
          : {}),
        ...(preset.intake_schema.length > 0
          ? { intake_schema: preset.intake_schema }
          : {}),
        ...(preset.checklist_slots.length > 0
          ? { checklist_slots: preset.checklist_slots }
          : {}),
      });

      expect(
        parsed.success,
        `Starter preset "${preset.slug}" failed schema validation: ${
          parsed.success ? "" : parsed.error.issues[0]?.message
        }`,
      ).toBe(true);
    }
  });

  it("includes M22 instructions, format hints, and safe structural rename patterns on intake packs", () => {
    const taxPack = STARTER_TEMPLATE_PRESETS.find(
      (p) => p.slug === "tax-return-client-intake",
    );
    const legalPack = STARTER_TEMPLATE_PRESETS.find(
      (p) => p.slug === "new-legal-matter-intake",
    );
    const agencyPack = STARTER_TEMPLATE_PRESETS.find(
      (p) => p.slug === "agency-credential-handoff",
    );

    expect(taxPack).toBeDefined();
    expect(taxPack?.checklist_slots.length).toBeGreaterThanOrEqual(3);
    for (const slot of taxPack!.checklist_slots) {
      expect(slot.instructions).toBeTruthy();
      expect(slot.accepted_extensions?.length).toBeGreaterThan(0);
      expect(slot.rename_pattern).toBeTruthy();
    }

    expect(legalPack).toBeDefined();
    expect(legalPack?.checklist_slots.length).toBeGreaterThanOrEqual(3);
    expect(legalPack?.checklist_slots[0]?.strict_extensions).toBe(true);

    expect(agencyPack).toBeDefined();
    expect(agencyPack?.burn_after_view).toBe(true);
    expect(agencyPack?.require_pin).toBe(true);
    expect(agencyPack?.watermark_preview).toBe(true);
  });
});
