import { expect, test } from "./fixtures";

const PUBLIC_ROUTES = [
  "/",
  "/pricing",
  "/how-it-works",
  "/security",
  "/verify",
  "/compare",
  "/compare/email",
  "/compare/cloud-drives",
  "/compare/client-portals",
  "/product/send",
  "/product/dropboxes",
  "/product/rooms",
  "/product/matters",
  "/solutions",
  "/solutions/legal",
  "/solutions/accounting",
  "/solutions/agencies",
  "/solutions/it-security",
  "/contact",
  "/help",
  "/docs",
  "/about",
  "/changelog",
  "/status",
  "/report",
  "/legal/terms",
  "/legal/privacy",
  "/legal/acceptable-use",
  "/legal/dpa",
  "/legal/refunds",
] as const;

const MOBILE_OVERFLOW_ROUTES = ["/", "/pricing", "/contact", "/verify"] as const;

const ERROR_BOUNDARY_PATTERN =
  /Application error|Unhandled Runtime Error|Internal Server Error|This page could not be found/i;

test.describe("Public Routes & Mobile Viewport Smoke Check", () => {
  test("renders all 30 public routes with HTTP 200 and zero console/page/CSP errors", async ({
    page,
  }) => {
    for (const route of PUBLIC_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} returned non-200`).toBe(200);

      const main = page.locator("main");
      await expect(main, `${route} <main> should be visible`).toBeVisible({
        timeout: 15_000,
      });
      await expect(
        main.getByRole("heading").first(),
        `${route} should render a primary heading`,
      ).toBeVisible();

      const bodyText = await page.locator("body").innerText();
      expect(
        bodyText,
        `${route} rendered an unexpected error boundary`,
      ).not.toMatch(ERROR_BOUNDARY_PATTERN);
    }
  });

  test("renders key public pages cleanly at 390x844 mobile viewport without horizontal overflow", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of MOBILE_OVERFLOW_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} returned non-200`).toBe(200);
      await expect(page.locator("main")).toBeVisible();

      const hasHorizontalOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
      );
      expect(
        hasHorizontalOverflow,
        `${route} should not overflow horizontally on 390px viewport`,
      ).toBe(false);
    }
  });
});
