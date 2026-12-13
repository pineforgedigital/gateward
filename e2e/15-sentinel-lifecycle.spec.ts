import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail, createTestPool } from "./helpers/cleanup";

test.describe("Flow 15: Gateward Sentinel Lifecycle, Triage Suppression & Step-Up Rules", () => {
  const createdEmails: string[] = [];
  const seededContainmentIds: string[] = [];

  test.afterEach(async () => {
    const pool = createTestPool();
    try {
      if (seededContainmentIds.length > 0) {
        await pool.query(
          `DELETE FROM sentinel_alert_outbox WHERE containment_id = ANY($1::uuid[])`,
          [seededContainmentIds],
        );
        await pool.query(
          `DELETE FROM sentinel_containments WHERE id = ANY($1::uuid[])`,
          [seededContainmentIds],
        );
      }
      await pool.query(
        `DELETE FROM sentinel_telemetry_events WHERE route_key = 'POST /api/transfers/init' AND ip_hash = 'e2e_sentinel_seed_ip'`,
      );
      await pool.query(
        `UPDATE sentinel_rule_configs SET mode = 'shadow', updated_at = NOW() WHERE rule_key = 'auth.credential_stuffing'`,
      );
      await pool.query(`DELETE FROM operator_sandbox_sessions`);
    } catch {
      // Ignore cleanup errors if test exited before schema setup
    } finally {
      await pool.end();
    }

    seededContainmentIds.length = 0;
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("enforces containment, supports operator history & false-positive triage note, and gates rule enforce via step-up", async ({
    page,
    createGuardedContext,
  }) => {
    const targetEmail = uniqueEmail("sentineltgt");
    const operatorEmail = "e2e-pw-operator@gateward.dev";
    createdEmails.push(targetEmail, operatorEmail);

    // 1. Regular user signs up and verifies Sentinel endpoints return stealth 404
    await signUpViaUi(page, targetEmail, "SentinelUser!2026#");

    for (const sentinelPath of [
      "/api/operator/sentinel/overview",
      "/api/operator/sentinel/history",
      "/api/operator/sentinel/sweep",
      "/api/operator/sentinel/rules",
    ]) {
      const res =
        sentinelPath === "/api/operator/sentinel/sweep"
          ? await page.request.post(sentinelPath)
          : sentinelPath === "/api/operator/sentinel/rules"
            ? await page.request.patch(sentinelPath, {
                data: { ruleKey: "auth.credential_stuffing", mode: "off" },
              })
            : await page.request.get(sentinelPath);
      expect(res.status()).toBe(404);
    }

    // Seed an active link_creation_pause containment and telemetry event for the target user
    const pool = createTestPool();
    let targetUserId = "";
    let seededContainmentId = "";
    try {
      const userRes = await pool.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1 LIMIT 1`,
        [targetEmail],
      );
      targetUserId = userRes.rows[0]?.id ?? "";
      expect(targetUserId).toBeTruthy();

      const insCont = await pool.query<{ id: string }>(
        `INSERT INTO sentinel_containments (
           target_type,
           target_id,
           action_type,
           rule_key,
           state,
           risk_score,
           reason_code,
           metadata_json,
           starts_at,
           expires_at
         )
         VALUES (
           'user',
           $1,
           'link_creation_pause',
           'transfer.velocity_spike',
           'active',
           88,
           'THRESHOLD_BREACHED',
           '{"observed_count": 48, "seeded_by_e2e": true}'::jsonb,
           NOW(),
           NOW() + INTERVAL '30 minutes'
         )
         RETURNING id`,
        [targetUserId],
      );
      seededContainmentId = insCont.rows[0]?.id ?? "";
      expect(seededContainmentId).toBeTruthy();
      seededContainmentIds.push(seededContainmentId);

      await pool.query(
        `INSERT INTO sentinel_telemetry_events (
           signal_type,
           severity,
           actor_user_id,
           ip_hash,
           route_key,
           status_code,
           weight_points
         )
         VALUES (
           'transfer.created',
           'high',
           $1,
           'e2e_sentinel_seed_ip',
           'POST /api/transfers/init',
           201,
           5
         )`,
        [targetUserId],
      );
    } finally {
      await pool.end();
    }

    // 2. Active Sentinel containment blocks POST /api/transfers/init with 429 + Retry-After
    const blockedRes = await page.request.post("/api/transfers/init", {
      data: {},
    });
    expect(blockedRes.status()).toBe(429);
    expect(blockedRes.headers()["retry-after"]).toBeTruthy();
    const blockedJson = (await blockedRes.json()) as { code?: string };
    expect(blockedJson.code).toBe("SENTINEL_LINK_CREATION_PAUSED");

    // 3. Verified operator unlocks Sentinel console
    const { page: opPage } = await createGuardedContext();
    await signUpViaUi(opPage, operatorEmail, "SentinelOperator!2026#");

    await opPage.goto("/operator");
    await expect(
      opPage.getByRole("heading", { name: /Unlock Gateward Sentinel/i }),
    ).toBeVisible({ timeout: 15_000 });
    await opPage
      .locator("#operator-unlock-password")
      .fill("SentinelOperator!2026#");
    await opPage.getByRole("button", { name: /^Unlock Sentinel$/i }).click();

    await expect(
      opPage.getByRole("heading", { name: /Platform Overview/i }),
    ).toBeVisible({ timeout: 15_000 });

    // 4. Inspect Activity & History tab across lookback windows
    await opPage.getByRole("tab", { name: /^Activity & History/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Activity & Incident History/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      opPage.getByRole("heading", { name: /Telemetry signal volume/i }),
    ).toBeVisible({ timeout: 15_000 });
    await expect(opPage.getByText(/POST \/api\/transfers\/init/i)).toBeVisible();
    await opPage.getByRole("button", { name: /^Last 7 days$/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Historical containment log/i }),
    ).toBeVisible({ timeout: 15_000 });

    // 5. Inspect Threats & Containments, filter, attach optional triage note, and mark False Positive
    await opPage.getByRole("tab", { name: /^Threats & Containments/i }).click();
    await expect(
      opPage.getByRole("heading", {
        name: /Reversible Containments & Circuit Breaker/i,
      }),
    ).toBeVisible({ timeout: 15_000 });

    await opPage
      .locator("#sentinel-containment-rule-filter")
      .selectOption("transfer.velocity_spike");
    await expect(
      opPage
        .locator("h1, h2, h3, h4, p, span, td")
        .filter({ hasText: /Transfer creation velocity spike/i })
        .first(),
    ).toBeVisible();

    await opPage.getByRole("button", { name: /^Add note$/i }).first().click();
    await opPage
      .locator(`#containment-note-${seededContainmentId}`)
      .fill("Verified load test spike");
    await opPage
      .getByRole("button", { name: /^Mark False Positive$/i })
      .first()
      .click();

    const triageStepUpInput = opPage.locator("#operator-step-up-password");
    await expect(triageStepUpInput).toBeVisible({ timeout: 15_000 });
    await triageStepUpInput.fill("SentinelOperator!2026#");
    await opPage
      .getByRole("button", { name: /^Verify Password & Continue$/i })
      .click();

    await expect(
      opPage.getByRole("button", { name: /^Marked False Positive$/i }).first(),
    ).toBeVisible({ timeout: 15_000 });
    await expect(opPage.getByText(/Suppressed until/i).first()).toBeVisible();
    await expect(
      opPage.getByText(/Operator note: Verified load test spike/i).first(),
    ).toBeVisible();

    // Verify regular user is immediately unblocked (hits validation 400 instead of 429 containment)
    const unblockedRes = await page.request.post("/api/transfers/init", {
      data: {},
    });
    expect(unblockedRes.status()).toBe(400);

    // 6. Weights & Rules: verify server-side STEP_UP_REQUIRED or active step-up allows switching auth.credential_stuffing to Enforce
    await opPage.getByRole("tab", { name: /^Weights & Rules/i }).click();
    await expect(
      opPage.getByRole("heading", { name: /Sentinel Weights & Rule Modes/i }),
    ).toBeVisible({ timeout: 15_000 });

    const ruleSelect = opPage.locator('[id="rule-mode-auth.credential_stuffing"]');
    const ruleCard = ruleSelect.locator("xpath=ancestor::div[contains(@class,'rounded-xl')][1]");
    await ruleSelect.selectOption("enforce");
    await ruleCard.getByRole("button", { name: /^Save rule$/i }).click();

    const ruleStepUpInput = opPage.locator("#operator-step-up-password");
    if (await ruleStepUpInput.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await ruleStepUpInput.fill("SentinelOperator!2026#");
      await opPage
        .getByRole("button", { name: /^Verify Password & Continue$/i })
        .click();
    }

    await expect(ruleCard.getByText("Unsaved changes")).toBeHidden({
      timeout: 15_000,
    });
    await expect(ruleSelect).toHaveValue("enforce");

    // Restore back to Shadow cleanly
    await ruleSelect.selectOption("shadow");
    await ruleCard.getByRole("button", { name: /^Save rule$/i }).click();
    await expect(ruleCard.getByText("Unsaved changes")).toBeHidden({
      timeout: 15_000,
    });
    await expect(ruleSelect).toHaveValue("shadow");
  });
});
