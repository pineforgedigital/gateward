import { describe, expect, it } from "vitest";
import {
  advanceOptionalStep,
  advanceRequiredStep,
  canDismissTour,
  findInteractiveStepIndexForRoute,
  OPTIONAL_TOUR_STEPS,
  REQUIRED_TOUR_STEPS,
} from "../tour";

describe("Workspace Onboarding Tour logic & copy hygiene", () => {
  it("prevents dismissing during mandatory Act 1 splash and allows dismissal at checkpoint or Act 2", () => {
    expect(canDismissTour("required")).toBe(false);
    expect(canDismissTour("checkpoint")).toBe(true);
    expect(canDismissTour("optional")).toBe(true);
    expect(canDismissTour("completed")).toBe(false);
  });

  it("advances cleanly through 4 Act 1 splash slides into page 5 checkpoint and through 5 interactive stops", () => {
    expect(REQUIRED_TOUR_STEPS).toHaveLength(4);
    expect(REQUIRED_TOUR_STEPS[0]?.id).toBe("welcome-intro");
    expect(REQUIRED_TOUR_STEPS[0]?.visualKind).toBe("welcome");
    expect(REQUIRED_TOUR_STEPS[3]?.visualKind).toBe("vault-guide");
    expect(OPTIONAL_TOUR_STEPS).toHaveLength(5);

    let reqState = advanceRequiredStep(0);
    expect(reqState).toEqual({ phase: "required", stepIndex: 1 });
    reqState = advanceRequiredStep(reqState.stepIndex);
    expect(reqState).toEqual({ phase: "required", stepIndex: 2 });
    reqState = advanceRequiredStep(reqState.stepIndex);
    expect(reqState).toEqual({ phase: "required", stepIndex: 3 });
    reqState = advanceRequiredStep(reqState.stepIndex);
    expect(reqState).toEqual({ phase: "checkpoint", stepIndex: 0 });

    let optState = advanceOptionalStep(0);
    expect(optState).toEqual({ phase: "optional", stepIndex: 1 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "optional", stepIndex: 2 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "optional", stepIndex: 3 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "optional", stepIndex: 4 });
    optState = advanceOptionalStep(optState.stepIndex);
    expect(optState).toEqual({ phase: "completed", stepIndex: 0 });
  });

  it("maps workspace routes to matching interactive tour stops with mobile spotlights", () => {
    expect(findInteractiveStepIndexForRoute("/app")).toBe(0);
    expect(findInteractiveStepIndexForRoute("/app/send")).toBe(1);
    expect(findInteractiveStepIndexForRoute("/app/dropboxes")).toBe(2);
    expect(findInteractiveStepIndexForRoute("/app/rooms")).toBe(3);
    expect(findInteractiveStepIndexForRoute("/app/settings")).toBe(4);
    expect(findInteractiveStepIndexForRoute("/app/billing")).toBe(-1);

    for (const step of OPTIONAL_TOUR_STEPS) {
      expect(step.mobileTargetId).toBeTruthy();
    }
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
        "nextActionLabel" in step ? step.nextActionLabel : "",
      ].join(" ");

      expect(textBlob).not.toContain("—");
      expect(textBlob.toLowerCase()).not.toContain("ephemeral");
      expect(textBlob.toLowerCase()).not.toContain("handoff");
    }
  });
});
