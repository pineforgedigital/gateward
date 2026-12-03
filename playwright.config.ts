import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const isDev = process.env.PW_SERVER_MODE === "dev";
const nextBin = path.join(process.cwd(), "node_modules", "next", "dist", "bin", "next");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    // Must match MINIO_API_CORS_ALLOW_ORIGIN (http://localhost:3000) in docker-compose.yml
    baseURL: "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    // Ready to enable cross-browser coverage later (`npx playwright install firefox webkit`):
    // {
    //   name: "firefox",
    //   use: { ...devices["Desktop Firefox"] },
    // },
    // {
    //   name: "webkit",
    //   use: { ...devices["Desktop Safari"] },
    // },
  ],
  webServer: {
    command: `"${process.execPath}" "${nextBin}" ${isDev ? "dev" : "start"} -p 3000 -H localhost`,
    url: "http://localhost:3000",
    reuseExistingServer: process.env.PW_REUSE_SERVER === "1",
    timeout: 120_000,
    env: {
      ...process.env,
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      DATABASE_URL:
        process.env.DATABASE_URL ??
        "postgresql://gateward:gateward_dev_password@localhost:5432/gateward",
      S3_ENDPOINT: process.env.S3_ENDPOINT ?? "http://localhost:9000",
      S3_PUBLIC_ENDPOINT:
        process.env.S3_PUBLIC_ENDPOINT ?? "http://localhost:9000",
      S3_REGION: process.env.S3_REGION ?? "us-east-1",
      S3_BUCKET: process.env.S3_BUCKET ?? "gateward-transfers",
      S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID ?? "gateward_minio",
      S3_SECRET_ACCESS_KEY:
        process.env.S3_SECRET_ACCESS_KEY ?? "gateward_minio_dev_password",
      S3_FORCE_PATH_STYLE: "true",
      ALLOW_DEV_LOOPBACK_STORAGE: "true",
      ALLOW_LOCAL_PROD_AUDIT: "true",
      IP_HASH_PEPPER:
        process.env.IP_HASH_PEPPER ??
        "e2e-dev-test-pepper-00000000000000000000000000000000",
      CRON_SECRET:
        process.env.CRON_SECRET ??
        "e2e-dev-cron-secret-000000000000000000000000000000",
      SMTP_HOST: process.env.SMTP_HOST ?? "127.0.0.1",
      SMTP_PORT: process.env.SMTP_PORT ?? "1025",
      SMTP_SECURE: process.env.SMTP_SECURE ?? "false",
      SMTP_FROM:
        process.env.SMTP_FROM ?? "Gateward <noreply@gateward.dev>",
      POW_DIFFICULTY_BITS: process.env.POW_DIFFICULTY_BITS ?? "8",
      POW_HMAC_SECRET:
        process.env.POW_HMAC_SECRET ??
        "e2e-dev-pow-hmac-secret-0000000000000000000000000000",
      OPERATOR_EMAILS:
        process.env.OPERATOR_EMAILS ?? "e2e-pw-operator@gateward.dev",
    },
  },
});
