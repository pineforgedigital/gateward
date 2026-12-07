import fs from "node:fs/promises";
import { computeTotpCode, TOTP_PERIOD_SECONDS } from "../src/lib/auth/totp";
import { expect, test } from "./fixtures";
import { signUpViaUi, uniqueEmail } from "./helpers/auth";
import { cleanupTestUsersByEmail } from "./helpers/cleanup";
import {
  clearMailpit,
  extractOrgInviteUrl,
  extractSixDigitOtp,
  waitForMailpitMessage,
} from "./helpers/mailpit";

test.describe("Team Unregistered Invites, Extra Seats & TOTP MFA Browser Lifecycle", () => {
  const createdEmails: string[] = [];

  test.afterEach(async () => {
    await cleanupTestUsersByEmail(createdEmails);
    createdEmails.length = 0;
  });

  test("supports +2 extra Team seats and invites an unregistered teammate who auto-joins on signup", async ({
    page,
    createGuardedContext,
  }) => {
    const ownerEmail = uniqueEmail("team-owner");
    const inviteeEmail = uniqueEmail("team-invitee");
    createdEmails.push(ownerEmail, inviteeEmail);

    await signUpViaUi(page, ownerEmail, "PlaywrightTeamOwner!2026#");

    // Configure +2 extra seats (3 + 2 = 5 seats) in dev simulator & switch to Team
    await page.goto("/app/billing");
    await expect(page.locator("#dev-extra-team-seats")).toBeVisible();
    await page.locator("#dev-extra-team-seats").selectOption("2");
    await page.getByRole("button", { name: /Switch to Team/i }).click();
    await expect(
      page.getByText(/Switched workspace plan to Team \(5 seats total\)/i),
    ).toBeVisible({ timeout: 15_000 });

    // Create organization and invite unregistered teammate email
    await page.goto("/app/team");
    await page.locator("#org-name-input").fill("Pineforge Test Org");
    await page.getByRole("button", { name: /Create Team Org/i }).click();
    await expect(page.getByText("Pineforge Test Org").first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("1 / 5")).toBeVisible();

    await clearMailpit();
    await page.getByPlaceholder("teammate@company.com").fill(inviteeEmail);
    await page.getByRole("button", { name: /^Send Invite$/i }).click();

    await expect(
      page.getByText(new RegExp(`Signup invitation sent to ${inviteeEmail}`, "i")),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("Pending signup")).toBeVisible();
    await expect(page.getByText("2 / 5")).toBeVisible();

    const inviteMsg = await waitForMailpitMessage(
      inviteeEmail,
      "Invitation to join Pineforge Test Org",
    );
    const inviteUrl = extractOrgInviteUrl(inviteMsg);

    // Invitee completes signup from the invitation link and lands in /app/team
    const { context: inviteeContext, page: inviteePage } =
      await createGuardedContext();
    try {
      await inviteePage.goto(inviteUrl);
      await expect(
        inviteePage.getByText(/Invited to join Pineforge Test Org/i),
      ).toBeVisible({ timeout: 15_000 });
      await expect(inviteePage.locator("#signup-email")).toHaveValue(inviteeEmail);

      await inviteePage.locator("#signup-first-name").fill("Morgan");
      await inviteePage.locator("#signup-last-name").fill("Reed");
      await inviteePage
        .getByRole("button", { name: /Send Verification Code/i })
        .click();

      await expect(
        inviteePage.getByRole("heading", {
          name: /Check your inbox for a 6-digit code/i,
        }),
      ).toBeVisible({ timeout: 20_000 });

      const otpEmail = await waitForMailpitMessage(
        inviteeEmail,
        "Verify your Gateward email",
      );
      const otpCode = extractSixDigitOtp(otpEmail);

      await inviteePage.locator("#signup-otp").fill(otpCode);
      await inviteePage
        .getByRole("button", { name: /Verify Email & Continue/i })
        .click();

      await expect(
        inviteePage.getByRole("heading", { name: /Set your vault password/i }),
      ).toBeVisible({ timeout: 20_000 });

      await inviteePage
        .locator("#signup-password")
        .fill("PlaywrightInvitee!2026#");
      await inviteePage
        .locator("#signup-confirm")
        .fill("PlaywrightInvitee!2026#");
      await inviteePage.locator("#signup-tos").check();
      await inviteePage
        .getByRole("button", { name: /Generate Keys & Continue/i })
        .click();

      await expect(
        inviteePage.getByRole("heading", { name: /Back up your recovery key/i }),
      ).toBeVisible({ timeout: 30_000 });

      const recoveryKeyEl = inviteePage.locator("p.font-mono.text-sm.select-all");
      const recoveryKey = (await recoveryKeyEl.innerText()).trim();
      const [download] = await Promise.all([
        inviteePage.waitForEvent("download"),
        inviteePage
          .getByRole("button", { name: /Download Recovery Key \(\.txt\)/i })
          .click(),
      ]);
      const downloadPath = await download.path();
      if (downloadPath) {
        const contents = await fs.readFile(downloadPath, "utf8");
        expect(contents).toContain(recoveryKey);
      }

      await inviteePage.locator("#signup-recovery-confirmed").check();
      await inviteePage.locator("#recovery-last4").fill(recoveryKey.slice(-4));
      await inviteePage
        .getByRole("button", { name: /Complete Account Setup/i })
        .click();

      await inviteePage.waitForURL(/\/app\/team(?:\?.*)?$/, { timeout: 30_000 });
      await expect(
        inviteePage.getByText("Pineforge Test Org").first(),
      ).toBeVisible({ timeout: 15_000 });
      await expect(inviteePage.getByText("2 / 5")).toBeVisible();
    } finally {
      await inviteeContext.close();
    }
  });

  test("enrolls TOTP MFA, reveals backup codes, signs out, and completes two-factor login", async ({
    page,
  }) => {
    const email = uniqueEmail("totp-mfa");
    const password = "PlaywrightTotpUser!2026#";
    createdEmails.push(email);

    await signUpViaUi(page, email, password);

    await page.goto("/app/settings?tab=security");
    await page
      .getByRole("button", { name: /Set up authenticator app/i })
      .click();

    const secretEl = page.locator("code", { hasText: /^[A-Z2-7]{16,}$/ }).first();
    await expect(secretEl).toBeVisible({ timeout: 15_000 });
    const secret = (await secretEl.innerText()).trim();

    const currentStep = Math.floor(Date.now() / 1000 / TOTP_PERIOD_SECONDS);
    const enrollCode = computeTotpCode(secret, currentStep);
    await page.locator("#totp-enroll-code").fill(enrollCode);
    await page.getByRole("button", { name: /Verify & enable MFA/i }).click();

    await expect(
      page.getByText(/Authenticator app MFA is now active/i),
    ).toBeVisible({ timeout: 15_000 });

    const firstBackupCodeEl = page
      .locator("code", { hasText: /^[A-Z2-9]{5}-[A-Z2-9]{5}$/ })
      .first();
    await expect(firstBackupCodeEl).toBeVisible();
    const firstBackupCode = (await firstBackupCodeEl.innerText()).trim();

    await page.getByRole("button", { name: /Sign Out/i }).first().click();
    await page.waitForURL(/\/login(?:\?.*)?$|\/$/, { timeout: 15_000 });
    if (!page.url().includes("/login")) {
      await page.goto("/login");
    }

    await page.locator("#login-email").fill(email);
    await page.locator("#login-password").fill(password);
    await page.getByRole("button", { name: /Sign In with Password/i }).click();

    await expect(page.getByText(/Two-factor verification/i)).toBeVisible({
      timeout: 20_000,
    });
    await page.locator("#login-mfa-code").fill(firstBackupCode);
    await page.getByRole("button", { name: /Verify & Sign In/i }).click();

    await page.waitForURL(/\/app(?:\?.*)?$/, { timeout: 30_000 });
    await expect(page).toHaveURL(/\/app/);
  });
});
