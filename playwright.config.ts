import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: process.env.BASE_URL || "http://127.0.0.1:5173",
    // External font availability must not consume local business test budgets.
    launchOptions: {
      args: ["--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND"],
    },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: process.env.TEST_EXTERNAL_SERVER === "true" ? undefined : {
    command: "npm run dev",
    url: process.env.BASE_URL || "http://127.0.0.1:5173",
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
