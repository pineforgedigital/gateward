import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail, createTestPool } from "./helpers/cleanup";

test.describe("Flow 12: M26 Notification Preferences, Abuse Reporting & Operator Console", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("persists granular notification toggles, submits localized PoW abuse report, and executes operator burn", async ({
    page,
    createGuardedContext,
  }) => {
    const senderEmail = uniqueEmail("m26sender");
    const operatorEmail = "e2e-pw-operator@gateward.dev";
    createdEmails.push(senderEmail, operatorEmail);

    // 1. Regular user signs up & toggles new granular notification preferences
    await signUpViaUi(page, senderEmail, "M26Sender!2026#");
    await page.goto("/app/settings");

    const burnedSwitch = page.locator("#pref-notify-burned");
    const attestSwitch = page.locator("#pref-notify-attestation");
    const expirySwitch = page.locator("#pref-notify-expiry");

    await expect(burnedSwitch).toHaveAttribute("aria-checked", "true");
    await expect(attestSwitch).toHaveAttribute("aria-checked", "true");
    await expect(expirySwitch).toHaveAttribute("aria-checked", "true");
    await expect(page.getByText(/Always-on security emails/i)).toBeVisible();

    await burnedSwitch.click();
    await expect(burnedSwitch).toHaveAttribute("aria-checked", "false");
    await attestSwitch.click();
    await expect(attestSwitch).toHaveAttribute("aria-checked", "false");

    await page.reload();
    await expect(page.locator("#pref-notify-burned")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await expect(page.locator("#pref-notify-attestation")).toHaveAttribute(
      "aria-checked",
      "false",
    );

    // Non-operator must never see Admin Console nav link and must get 404 via API/page requests
    await expect(
      page.getByRole("link", { name: /^Admin Console$/i }),
    ).toHaveCount(0);
    const nonOpApi = await page.request.get("/api/operator/overview");
    expect(nonOpApi.status()).toBe(404);
    const nonOpLegacyPage = await page.request.get("/app/operator");
    expect(nonOpLegacyPage.status()).toBe(404);
    const nonOpAdminPage = await page.request.get("/operator");
    expect(nonOpAdminPage.status()).toBe(404);
    for (const p2Path of [
      "/operator/resources",
      "/operator/queues",
      "/operator/orgs",
      "/api/operator/resources",
      "/api/operator/queues",
      "/api/operator/orgs",
    ]) {
      const res = await page.request.get(p2Path);
      expect(res.status()).toBe(404);
    }

    // 2. Sender creates an encrypted transfer
    await page.goto("/app/send");
    await page.locator("#secret-textarea").fill("M26-Abuse-Takedown-Payload");
    await page
      .getByRole("button", { name: /Create private link/i })
      .click();

    const linkOutput = page.locator("#magic-link-output");
    await expect(linkOutput).toBeVisible({ timeout: 30_000 });
    const shareUrl = await linkOutput.inputValue();

    // 3. Guest opens /d/[id]#<key>, switches locale to verify localized trigger, then reports abuse with pasted #fragment
    const { page: guestPage } = await createGuardedContext();
    await guestPage.goto(shareUrl);
    // Wait for post-hydration RevealGateCard so RecipientLocaleProvider has hydrated and settled under next dev Strict Mode.
    await expect(
      guestPage.getByRole("button", { name: /Open & view/i }),
    ).toBeVisible({ timeout: 15_000 });

    const langSelect = guestPage.locator("#gw-recipient-locale");
    await expect(langSelect).toBeVisible();
    await expect(langSelect).toHaveValue("en");
    await langSelect.selectOption("es");
    await expect(
      guestPage.getByRole("button", { name: /Reportar abuso/i }),
    ).toBeVisible();

    await langSelect.selectOption("en");
    const reportBtn = guestPage.getByRole("button", { name: /Report abuse/i });
    await expect(reportBtn).toBeVisible();
    await reportBtn.click();

    await expect(
      guestPage.getByRole("heading", {
        name: /Report an abusive or malicious link/i,
      }),
    ).toBeVisible();

    await guestPage.locator("#abuse-report-category").selectOption("phishing");
    await guestPage
      .locator("#abuse-report-reason")
      .fill(
        "Phishing attempt via http://localhost:3000/d/00000000-0000-0000-0000-000000000000#secretFragKey1234567890abcdef",
      );

    await guestPage
      .getByRole("button", { name: /Submit safety report/i })
      .click();

    await expect(
      guestPage.getByText(/Safety report received/i),
    ).toBeVisible({ timeout: 20_000 });

    await guestPage.getByRole("button", { name: /^Done$/i }).click();

    // 4. Operator signs up in a guarded context; unverified gets 404, verified gets /app/operator
    const { page: opPage } = await createGuardedContext();
    await signUpViaUi(opPage, operatorEmail, "M26Operator!2026#");

    const unverifiedOpApi = await opPage.request.get("/api/operator/overview");
    expect(unverifiedOpApi.status()).toBe(404);

    const pool = createTestPool();
    try {
      await pool.query(
        `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
        [operatorEmail],
      );
    } finally {
      await pool.end();
    }

    await opPage.goto("/app");
    await expect(
      opPage.getByRole("link", { name: /^Admin Console$/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Legacy /app/operator redirects verified operators to standalone /operator
    await opPage.goto("/app/operator");
    await expect(
      opPage.getByRole("heading", { name: /Overview & Site Controls/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      opPage.getByRole("link", { name: /Back to Workspace/i }),
    ).toBeVisible();

    // Navigate through Phase 2 Admin Console pages
    await opPage.getByRole("link", { name: /^Organizations$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Organizations Overview/i }),
    ).toBeVisible({ timeout: 15_000 });

    await opPage.getByRole("link", { name: /^Resources$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Resources Explorer & Bulk Burn/i }),
    ).toBeVisible({ timeout: 15_000 });

    await opPage.getByRole("link", { name: /^Worker & Queues$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Worker & Queue Controls/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Navigate to Safety & Takedowns subpage for abuse triage & takedowns
    await opPage.getByRole("link", { name: /Safety & Takedowns/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Metadata-Only Operator Console/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Verify pasted #fragment secret was scrubbed before storage/display
    await expect(opPage.getByText("#[fragment-redacted]")).toBeVisible();
    await expect(
      opPage.getByText(/secretFragKey1234567890abcdef/),
    ).toHaveCount(0);

    // Inspect target ID then execute confirmed Burn & Action
    await opPage.getByRole("button", { name: /^Inspect ID$/i }).first().click();
    await expect(
      opPage.getByRole("button", { name: /Emergency burn \/ close/i }),
    ).toBeVisible({ timeout: 10_000 });

    await opPage.getByRole("button", { name: /Burn & Action/i }).first().click();
    await expect(
      opPage.getByRole("heading", {
        name: /Confirm emergency burn & takedown/i,
      }),
    ).toBeVisible();

    await opPage
      .getByRole("button", { name: /Confirm burn & action/i })
      .click();

    await expect(
      opPage.getByText(/Resource burned & reports actioned/i),
    ).toBeVisible({ timeout: 15_000 });

    // 5. Guest re-opens the transfer link via full document load (not a same-document hash change) and confirms it is now unavailable
    await guestPage.goto("about:blank");
    await guestPage.goto(shareUrl);
    await expect(
      guestPage.getByRole("heading", { name: /No longer available/i }),
    ).toBeVisible({ timeout: 15_000 });
  });
});
