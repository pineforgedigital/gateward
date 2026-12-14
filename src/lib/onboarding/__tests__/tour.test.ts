import { describe, expect, it } from "vitest";
import {
  advanceOptionalStep,
  advanceRequiredStep,
  canDismissTour,
  OPTIONAL_TOUR_STEPS,
  REQUIRED_TOUR_STEPS,
} from "../tour";

describe("Workspace Onboarding Tour logic & copy hygiene", () => {
  it("prevents dismissing during mandatory Part 1 and allows dismissal at checkpoint or Part 2", () => {
    expect(canDismissTour("required")).toBe(false);
    expect(canDismissTour("checkpoint")).toBe(true);
    expect(canDismissTour("optional")).toBe(true);
    expect(canDismissTour("completed")).toBe(false);
  });

  it("advances cleanly through Part 1 required steps into the checkpoint and through Part 2 into completion", () => {
    expect(REQUIRED_TOUR_STEPS).toHaveLength(3);
    expect(OPTIONAL_TOUR_STEPS).toHaveLength(3);

    let reqState = advanceRequiredStep(0);
    expect(reqState).toEqual({ phase: "required", stepIndex: 1 });
    reqState = advanceRequiredStep(reqState.stepIndex);
    expect(reqState).toEqual({ phase: "required", stepIndex: 2 });
    reqState = advanceRequiredStep(reqState.stepIndex);
    expect(reqState).toEqual({ phase: "checkpoint", stepIndex: 0 });

    let optState = advanceOptionalStep(0);
    expect(optState).toEqual({ phase: "optional", stepIndex: 1 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "optional", stepIndex: 2 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "completed", stepIndex: 0 });
  });

  it("uses plain-English copy without em dashes or legacy jargon", () => {
    const allSteps = [...REQUIRED_TOUR_STEPS, ...OPTIONAL_TOUR_STEPS];
    for (const step of allSteps) {
      const textBlob = [
        step.eyebrow,
        step.title,
        step.summary,
        ...step.bullets,
        ...(step.highlights?.flatMap((h) => [h.label, h.detail]) ?? []),
        step.cta?.label ?? "",
        step.secondaryCta?.label ?? "",
      ].join(" ");

      expect(textBlob).not.toContain("—");
      expect(textBlob.toLowerCase()).not.toContain("ephemeral");
      expect(textBlob.toLowerCase()).not.toContain("handoff");
    }
  });
});
