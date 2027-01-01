import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";

test.describe("M24B: WCAG AA Accessibility, Starter Packs, & Recipient i18n", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("traps keyboard focus in dialogs, restores focus on Escape, and provides skip-to-content navigation", async ({
    page,
  }) => {
    const email = uniqueEmail("a11y");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightA11y!2026#");

    await page.goto("/app");

    // 1. Skip link exists and jumps focus to #main-content
    const skipLink = page.getByRole("link", { name: /Skip to main content/i });
    await expect(skipLink).toHaveAttribute("href", "#main-content");
    await skipLink.focus();
    await skipLink.press("Enter");
    await expect(page.locator("#main-content")).toBeFocused();

    // 2. First-run picker guides new senders with 3 clear action cards
    await expect(
      page.getByRole("heading", { name: /What do you want to do first\?/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Send a private link/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Request files from a client/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /Open a Client Room/i }).first(),
    ).toBeVisible();

    // 3. CommandPaletteModal traps Tab/Shift+Tab and restores focus on Escape
    const paletteTrigger = page.getByRole("button", {
      name: /Search workspace\.\.\./i,
    });
    await paletteTrigger.focus();
    await paletteTrigger.click();

    const paletteDialog = page.getByRole("dialog", {
      name: /Workspace command palette/i,
    });
    await expect(paletteDialog).toBeVisible();
    const searchInput = paletteDialog.getByRole("textbox", {
      name: /Search workspace actions/i,
    });
    await expect(searchInput).toBeFocused();

    for (let i = 0; i < 16; i += 1) {
      await page.keyboard.press("Tab");
      const insidePalette = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      expect(insidePalette).toBe(true);
    }

    await page.keyboard.press("Shift+Tab");
    const stillInsideAfterShiftTab = await page.evaluate(() => {
      const dialog = document.querySelector('[role="dialog"]');
      return Boolean(dialog && dialog.contains(document.activeElement));
    });
    expect(stillInsideAfterShiftTab).toBe(true);

    await page.keyboard.press("Escape");
    await expect(paletteDialog).toHaveCount(0);
    await expect(paletteTrigger).toBeFocused();

    // 4. Shared Modal (VaultUnlockModal) traps Tab and restores focus on Escape
    const unlockTrigger = page.getByRole("button", {
      name: /Unlock vault/i,
    }).first();
    await unlockTrigger.focus();
    await unlockTrigger.click();

    const unlockDialog = page.getByRole("dialog");
    await expect(unlockDialog).toBeVisible();

    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press("Tab");
      const insideModal = await page.evaluate(() => {
        const dialog = document.querySelector('[role="dialog"]');
        return Boolean(dialog && dialog.contains(document.activeElement));
      });
      expect(insideModal).toBe(true);
    }

    await page.keyboard.press("Escape");
    await expect(unlockDialog).toHaveCount(0);
    await expect(unlockTrigger).toBeFocused();
  });

  test("creates a Tax Return Client Intake starter pack in one click with M22 hints & rename rules", async ({
    page,
  }) => {
    const email = uniqueEmail("starterpack");
    createdEmails.push(email);
    await signUpViaUi(page, email, "PlaywrightStarter!2026#");

    await page.goto("/app/dropboxes?tab=templates");
    await expect(
      page.getByText(/One-click starter template packs/i),
    ).toBeVisible();

    // HelpTip opens on focus/click and closes on Escape
    const helpTipTrigger = page.getByRole("button", {
      name: /About File Requests/i,
    });
    await helpTipTrigger.focus();
    await expect(page.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("tooltip")).toHaveCount(0);

    const taxCard = page
      .locator("div")
      .filter({ hasText: "Tax Return Client Intake" })
      .filter({ has: page.getByRole("button", { name: /^Add to Library$/i }) })
      .last();

    await taxCard.getByRole("button", { name: /^Add to Library$/i }).click();

    await expect(
      page.getByText("Saved Request Templates (1)"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByText("3 checklist slots").first(),
    ).toBeVisible();

    // Reload and confirm persistence in Postgres
    await page.reload();
    await page.getByRole("tab", { name: /Templates/i }).click();
    await expect(
      page.getByText("Saved Request Templates (1)"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("In library").first()).toBeVisible();
  });

  test("switches recipient portal locale between en, es, and fr on /d/[id] and /u/[id] and persists preference", async ({
    createGuardedContext,
  }) => {
    const unknownId = "550e8400-e29b-41d4-a716-446655449999";
    const { page } = await createGuardedContext();

    // Visit /d/[id] without fragment -> unavailable state in English (unknown ID takes precedence over missing key)
    await page.goto(`/d/${unknownId}`);
    await expect(
      page.getByRole("heading", {
        name: /This information is no longer available/i,
      }),
    ).toBeVisible({ timeout: 15_000 });

    const langSelect = page.locator("#gw-recipient-locale");
    await expect(langSelect).toBeVisible();
    await expect(langSelect).toHaveValue("en");

    // Switch to Spanish
    await langSelect.selectOption("es");
    await expect(
      page.getByRole("heading", {
        name: /Esta información ya no está disponible/i,
      }),
    ).toBeVisible();
    await expect(
      page.getByText(/¿Necesitas un enlace nuevo del remitente\?/i),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "es");

    // Navigate to /u/[id] and verify Spanish preference persisted in localStorage
    await page.goto(`/u/${unknownId}`);
    await expect(
      page.getByRole("heading", { name: /Ya no acepta archivos/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(langSelect).toHaveValue("es");

    // Switch to French and reload to verify persistence
    await langSelect.selectOption("fr");
    await expect(
      page.getByRole("heading", { name: /N'accepte plus de fichiers/i }),
    ).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("lang", "fr");

    await page.reload();
    await expect(langSelect).toHaveValue("fr");
    await expect(
      page.getByRole("heading", { name: /N'accepte plus de fichiers/i }),
    ).toBeVisible();
  });
});
