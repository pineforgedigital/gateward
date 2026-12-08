import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail, createTestPool } from "./helpers/cleanup";

test.describe("Flow 12: M26 Notification Preferences, Abuse Reporting & Operator Console", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    const pool = createTestPool();
    try {
      await pool.query(
        `UPDATE system_settings
         SET maintenance_mode = FALSE,
             maintenance_starts_at = NULL,
             maintenance_revoke_sessions = FALSE,
             maintenance_sessions_revoked_at = NULL
         WHERE id = 1`,
      );
      await pool.query(`DELETE FROM operator_sandbox_sessions`);
      await pool.query(
        `DELETE FROM abuse_reports
         WHERE target_id = '550e8400-e29b-41d4-a716-446655440999'
            OR reason LIKE 'Phishing attempt via http://localhost:3000/d/00000000-0000-0000-0000-000000000000%'`,
      );
    } catch {
      // Ignore if test ended before schema initialization
    } finally {
      await pool.end();
    }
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

    // Non-operator must never see Sentinel nav link and must get 404 via API/page requests
    await expect(
      page.getByRole("link", { name: /^Sentinel$/i }),
    ).toHaveCount(0);
    const nonOpApi = await page.request.get("/api/operator/overview");
    expect(nonOpApi.status()).toBe(404);
    const nonOpLegacyPage = await page.request.get("/app/operator");
    expect(nonOpLegacyPage.status()).toBe(404);
    const nonOpAdminPage = await page.request.get("/operator");
    expect(nonOpAdminPage.status()).toBe(404);
    for (const p2Path of [
      "/operator/unlock",
      "/operator/controls",
      "/operator/sandbox",
      "/operator/resources",
      "/operator/queues",
      "/operator/orgs",
      "/api/operator/unlock/status",
      "/api/operator/sandbox",
      "/api/operator/resources",
      "/api/operator/queues",
      "/api/operator/orgs",
      "/api/operator/blocklist",
      "/api/operator/step-up/status",
      "/api/operator/audit/export",
    ]) {
      const res = await page.request.get(p2Path);
      expect(res.status()).toBe(404);
    }
    const nonOpVerify = await page.request.post("/api/operator/audit/verify");
    expect(nonOpVerify.status()).toBe(404);
    const nonOpRevokeAll = await page.request.post(
      "/api/operator/sessions/revoke-all",
      { data: { reason: "Should be stealth 404" } },
    );
    expect(nonOpRevokeAll.status()).toBe(404);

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

    const pool = createTestPool();
    try {
      // signUpViaUi verifies email via OTP; explicitly clear verification to test unverified 404 stealth.
      await pool.query(
        `UPDATE users SET email_verified_at = NULL WHERE email = $1`,
        [operatorEmail],
      );

      const unverifiedOpApi = await opPage.request.get("/api/operator/overview");
      expect(unverifiedOpApi.status()).toBe(404);

      await pool.query(
        `UPDATE users SET email_verified_at = NOW() WHERE email = $1`,
        [operatorEmail],
      );
    } finally {
      await pool.end();
    }

    await opPage.goto("/app");
    await expect(
      opPage.getByRole("link", { name: /^Sentinel$/i }),
    ).toBeVisible({ timeout: 15_000 });

    // Locked operator gets 403 OPERATOR_UNLOCK_REQUIRED on API & redirects to /operator/unlock
    const lockedOpApi = await opPage.request.get("/api/operator/overview");
    expect(lockedOpApi.status()).toBe(403);
    const lockedOpJson = (await lockedOpApi.json()) as { code?: string };
    expect(lockedOpJson.code).toBe("OPERATOR_UNLOCK_REQUIRED");

    // Legacy /app/operator redirects verified operators to /operator -> /operator/unlock
    await opPage.goto("/app/operator");
    await expect(
      opPage.getByRole("heading", { name: /Unlock Gateward Sentinel/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage.locator("#operator-unlock-password").fill("M26Operator!2026#");
    await opPage.getByRole("button", { name: /^Unlock Sentinel$/i }).click();

    await expect(
      opPage.getByRole("heading", { name: /Platform Overview/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      opPage.getByRole("link", { name: /Back to Workspace/i }),
    ).toBeVisible();

    // Verify Batch F Sentinel Posture Strip & progressive disclosure across command tabs
    const postureStrip = opPage.getByRole("region", {
      name: /Gateward Sentinel posture summary/i,
    });
    await expect(postureStrip).toBeVisible();
    await expect(postureStrip.getByText(/Sentinel posture/i)).toBeVisible({
      timeout: 15_000,
    });

    await opPage.getByRole("tab", { name: /^Health & Quotas/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /System Health & Quota Watchdogs/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage
      .locator("details summary", { hasText: "Technical details" })
      .first()
      .click();
    await expect(opPage.getByText(/\(watchdog_id\)/i).first()).toBeVisible();

    await opPage.getByRole("tab", { name: /^Threats & Containments/i }).click();
    await expect(
      opPage.getByRole("heading", {
        name: /Reversible Containments & Circuit Breaker/i,
      }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      opPage.getByRole("heading", { name: /Sentinel Alert Outbox/i }),
    ).toBeVisible();

    await opPage.getByRole("tab", { name: /^Weights & Rules/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Sentinel Weights & Rule Modes/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage
      .locator("details")
      .filter({
        has: opPage.locator('[id="rule-weight-auth.credential_stuffing"]'),
      })
      .locator("summary")
      .click();
    await expect(
      opPage.locator('[id="rule-weight-auth.credential_stuffing"]'),
    ).toBeVisible();

    await opPage.getByRole("tab", { name: /^Overview$/i }).click();
    await expect(opPage.getByText(/Registered users/i)).toBeVisible();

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
    await expect(
      opPage.getByText("#[fragment-redacted]").first(),
    ).toBeVisible();
    await expect(
      opPage.getByText(/secretFragKey1234567890abcdef/),
    ).toHaveCount(0);
    await expect(
      opPage.getByRole("heading", { name: /IP & Email-Domain Blocklist/i }),
    ).toBeVisible();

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

    const takedownStepUpInput = opPage.locator("#operator-step-up-password");
    await expect(takedownStepUpInput).toBeVisible({ timeout: 15_000 });
    await takedownStepUpInput.fill("M26Operator!2026#");
    await opPage
      .getByRole("button", { name: /^Verify Password & Continue$/i })
      .click();

    await expect(
      opPage.getByText(/Resource burned & reports actioned/i),
    ).toBeVisible({ timeout: 15_000 });

    // Navigate to Audit Log and verify SHA-256 governance hash chain
    await opPage.getByRole("link", { name: /^Audit Log$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Operator Audit Log/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage.getByRole("button", { name: /Verify Hash Chain/i }).click();
    await expect(
      opPage.getByText(/SHA-256 governance hash chain integrity verified/i),
    ).toBeVisible({ timeout: 15_000 });

    // Navigate to Sandbox Preview, start private banner draft, and verify zero-leak isolation
    await opPage.getByRole("link", { name: /^Sandbox Preview$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Private Sandbox Preview Mode/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage
      .locator("#sandbox-announcement-banner")
      .fill("Private Sandbox Banner Check");
    await opPage.getByRole("button", { name: /^Start Sandbox$/i }).click();
    await expect(
      opPage.getByText(/SANDBOX PREVIEW — Only visible to you/i),
    ).toBeVisible({ timeout: 15_000 });

    // Operator sees sandbox bar & draft banner in /app; regular user (even with forged cookie) never sees it
    await opPage.goto("/app");
    await expect(opPage.getByText(/Private Sandbox Banner Check/i)).toBeVisible({
      timeout: 15_000,
    });
    await expect(opPage.getByText(/SANDBOX PREVIEW/i)).toBeVisible();

    await page.context().addCookies([
      {
        name: "gw_operator_sandbox",
        value: "1",
        url: new URL(page.url()).origin,
      },
    ]);
    await page.goto("/app");
    await expect(opPage.getByText(/Private Sandbox Banner Check/i)).toBeVisible();
    await expect(page.getByText(/Private Sandbox Banner Check/i)).toHaveCount(0);

    // Exit sandbox cleanly via /operator/sandbox
    await opPage.goto("/operator/sandbox");
    await expect(
      opPage.getByRole("heading", { name: /Private Sandbox Preview Mode/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage
      .getByRole("button", { name: /Discard & Exit Sandbox/i })
      .click();
    await expect(opPage.getByText(/Sandbox inactive/i)).toBeVisible({
      timeout: 15_000,
    });

    // Navigate to dedicated Site Controls page, test strict PoW toggle, then immediate Maintenance Mode lockout
    await opPage.getByRole("link", { name: /^Site Controls/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Site Controls & Maintenance/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      opPage.getByRole("heading", { name: /Public site & workspace traffic gates/i }),
    ).toBeVisible();
    await expect(
      opPage.getByRole("heading", { name: /Announcements & status notices/i }),
    ).toBeVisible();
    await expect(
      opPage.getByRole("heading", { name: /Emergency actions/i }),
    ).toBeVisible();

    const strictPowSwitch = opPage.locator("#toggle-pow-strict-mode");
    await strictPowSwitch.click();
    const powStepUpInput = opPage.locator("#operator-step-up-password");
    if (await powStepUpInput.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await powStepUpInput.fill("M26Operator!2026#");
      await opPage
        .getByRole("button", { name: /^Verify Password & Continue$/i })
        .click();
    }
    await expect(strictPowSwitch).toBeChecked({ timeout: 10_000 });
    await strictPowSwitch.click();
    await expect(strictPowSwitch).not.toBeChecked({ timeout: 10_000 });

    await opPage.locator("#toggle-maintenance-mode").click();
    await expect(opPage.locator("#maintenance-countdown-seconds")).toBeVisible({
      timeout: 10_000,
    });
    await opPage.locator("#maintenance-countdown-seconds").fill("0");
    await opPage
      .getByRole("button", { name: /^Enable maintenance mode$/i })
      .click();

    const stepUpPasswordInput = opPage.locator("#operator-step-up-password");
    if (await stepUpPasswordInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await stepUpPasswordInput.fill("M26Operator!2026#");
      await opPage
        .getByRole("button", { name: /^Verify Password & Continue$/i })
        .click();
    }

    await expect(
      opPage.getByText(/Maintenance lockout active \(503\)/i),
    ).toBeVisible({ timeout: 15_000 });

    // Verified operator stays signed in on /app and /operator while regular visitor receives 503
    const nonOpMaintPage = await page.request.get("/app");
    expect(nonOpMaintPage.status()).toBe(503);
    const opAppMaint = await opPage.request.get("/app");
    expect(opAppMaint.status()).toBe(200);

    // Disable maintenance mode cleanly
    await opPage
      .getByRole("button", { name: /^Disable Maintenance Mode$/i })
      .click();
    await expect(
      opPage.getByText(/Maintenance lockout active \(503\)/i),
    ).toHaveCount(0, { timeout: 15_000 });

    // Lock Sentinel and verify /operator redirects back to /operator/unlock
    await opPage.getByRole("button", { name: /^Lock Sentinel$/i }).click();
    await expect(opPage).toHaveURL(/\/app$/, { timeout: 15_000 });
    await opPage.goto("/operator");
    await expect(
      opPage.getByRole("heading", { name: /Unlock Gateward Sentinel/i }),
    ).toBeVisible({ timeout: 15_000 });

    // 5. Guest re-opens the transfer link via full document load (not a same-document hash change) and confirms it is now unavailable
    await guestPage.goto("about:blank");
    await guestPage.goto(shareUrl);
    await expect(
      guestPage.getByRole("heading", { name: /No longer available/i }),
    ).toBeVisible({ timeout: 15_000 });
  });

  test("standalone /report Abuse Hub localizes en/es/fr, strips #fragment keys, and returns uniform 202 zero-oracle confirmation", async ({
    createGuardedContext,
  }) => {
    const { page } = await createGuardedContext();
    await page.goto("/report");

    await expect(
      page.getByRole("heading", { name: /Report an abusive Gateward link/i }),
    ).toBeVisible({ timeout: 15_000 });

    const langSelect = page.locator("#gw-recipient-locale");
    await expect(langSelect).toHaveValue("en");

    await langSelect.selectOption("es");
    await expect(
      page.getByRole("heading", {
        name: /Reportar un enlace abusivo de Gateward/i,
      }),
    ).toBeVisible();

    await langSelect.selectOption("fr");
    await expect(
      page.getByRole("heading", {
        name: /Signaler un lien Gateward abusif/i,
      }),
    ).toBeVisible();

    await langSelect.selectOption("en");
    await expect(
      page.getByRole("heading", { name: /Report an abusive Gateward link/i }),
    ).toBeVisible();

    // Non-existent random UUID with a secret #fragment must strip the fragment client-side
    // and succeed uniformly (zero-oracle 202) without revealing whether the link exists.
    const randomUuid = "550e8400-e29b-41d4-a716-446655440999";
    const targetInput = page.locator("#report-target-input");
    await targetInput.fill(
      `https://gateward.dev/r/${randomUuid}#secretStandaloneKey1234567890`,
    );
    await expect(targetInput).toHaveValue(`https://gateward.dev/r/${randomUuid}`);
    await expect(page.locator("#report-target-kind")).toHaveValue("room");
    await expect(
      page.getByText(/decryption key was removed locally/i),
    ).toBeVisible();

    await page.locator("#report-category").selectOption("phishing");
    await page
      .locator("#report-reason")
      .fill(
        "Standalone report test for https://gateward.dev/r/550e8400-e29b-41d4-a716-446655440999#anotherSecretKey9999999",
      );
    await expect(page.locator("#report-reason")).not.toHaveValue(
      /anotherSecretKey9999999/,
    );

    const [reportResponse] = await Promise.all([
      page.waitForResponse(
        (res) =>
          res.url().includes("/api/abuse/report") &&
          res.request().method() === "POST",
      ),
      page.getByRole("button", { name: /Submit safety report/i }).click(),
    ]);

    expect(reportResponse.status()).toBe(202);
    const postedBody = reportResponse.request().postData() ?? "";
    expect(postedBody).not.toContain("secretStandaloneKey1234567890");
    expect(postedBody).not.toContain("anotherSecretKey9999999");

    await expect(page.getByText(/Safety report received/i)).toBeVisible({
      timeout: 15_000,
    });
  });
});
