import { describe, expect, it } from "vitest";
import {
  contrastRatio,
  CRISP_LIGHT_TOKENS,
  meetsWcagAA,
} from "@/lib/ui/contrast";
import {
  computeWrappedFocusIndex,
  createDialogStack,
} from "@/lib/ui/focus-trap";

describe("WCAG AA Contrast & Dialog Focus-Trap Helpers", () => {
  it("verifies all Crisp Light text and semantic surface pairs meet WCAG AA (4.5:1)", () => {
    const normalTextPairs: Array<[string, string, string]> = [
      ["fg on surface", CRISP_LIGHT_TOKENS.fg, CRISP_LIGHT_TOKENS.surface],
      ["fg on canvas", CRISP_LIGHT_TOKENS.fg, CRISP_LIGHT_TOKENS.canvas],
      [
        "fg-secondary on surface",
        CRISP_LIGHT_TOKENS.fgSecondary,
        CRISP_LIGHT_TOKENS.surface,
      ],
      [
        "fg-secondary on elevated",
        CRISP_LIGHT_TOKENS.fgSecondary,
        CRISP_LIGHT_TOKENS.elevated,
      ],
      ["muted on surface", CRISP_LIGHT_TOKENS.muted, CRISP_LIGHT_TOKENS.surface],
      ["muted on canvas", CRISP_LIGHT_TOKENS.muted, CRISP_LIGHT_TOKENS.canvas],
      [
        "muted on surface-subtle",
        CRISP_LIGHT_TOKENS.muted,
        CRISP_LIGHT_TOKENS.surfaceSubtle,
      ],
      ["muted on elevated", CRISP_LIGHT_TOKENS.muted, CRISP_LIGHT_TOKENS.elevated],
      ["accent on surface", CRISP_LIGHT_TOKENS.accent, CRISP_LIGHT_TOKENS.surface],
      [
        "accent on accent-soft",
        CRISP_LIGHT_TOKENS.accent,
        CRISP_LIGHT_TOKENS.accentSoft,
      ],
      [
        "accent-fg on accent",
        CRISP_LIGHT_TOKENS.accentFg,
        CRISP_LIGHT_TOKENS.accent,
      ],
      [
        "success-fg on success-soft",
        CRISP_LIGHT_TOKENS.successFg,
        CRISP_LIGHT_TOKENS.successSoft,
      ],
      [
        "warning-fg on warning-soft",
        CRISP_LIGHT_TOKENS.warningFg,
        CRISP_LIGHT_TOKENS.warningSoft,
      ],
      [
        "danger-fg on danger-soft",
        CRISP_LIGHT_TOKENS.dangerFg,
        CRISP_LIGHT_TOKENS.dangerSoft,
      ],
      [
        "info-fg on info-soft",
        CRISP_LIGHT_TOKENS.infoFg,
        CRISP_LIGHT_TOKENS.infoSoft,
      ],
      [
        "HelpTip surface on fg",
        CRISP_LIGHT_TOKENS.surface,
        CRISP_LIGHT_TOKENS.fg,
      ],
    ];

    for (const [label, fg, bg] of normalTextPairs) {
      const ratio = contrastRatio(fg, bg);
      expect(
        meetsWcagAA(fg, bg, "normal"),
        `${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 < 4.5:1`,
      ).toBe(true);
    }
  });

  it("wraps Tab and Shift+Tab indices cleanly inside focusable lists", () => {
    expect(computeWrappedFocusIndex(0, 0, false)).toBe(-1);
    expect(computeWrappedFocusIndex(-1, 3, false)).toBe(0);
    expect(computeWrappedFocusIndex(-1, 3, true)).toBe(2);
    expect(computeWrappedFocusIndex(2, 3, false)).toBe(0);
    expect(computeWrappedFocusIndex(0, 3, true)).toBe(2);
    expect(computeWrappedFocusIndex(1, 3, false)).toBe(2);
    expect(computeWrappedFocusIndex(1, 3, true)).toBe(0);
    expect(computeWrappedFocusIndex(0, 1, false)).toBe(0);
    expect(computeWrappedFocusIndex(0, 1, true)).toBe(0);
  });

  it("tracks stacked dialogs so only the topmost dialog handles Escape/Tab", () => {
    const stack = createDialogStack();
    expect(stack.size()).toBe(0);

    stack.push("drawer");
    expect(stack.isTopmost("drawer")).toBe(true);

    stack.push("modal-over-drawer");
    expect(stack.size()).toBe(2);
    expect(stack.isTopmost("drawer")).toBe(false);
    expect(stack.isTopmost("modal-over-drawer")).toBe(true);

    stack.remove("modal-over-drawer");
    expect(stack.size()).toBe(1);
    expect(stack.isTopmost("drawer")).toBe(true);

    stack.remove("drawer");
    expect(stack.size()).toBe(0);
  });
});
