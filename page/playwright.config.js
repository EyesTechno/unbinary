import { defineConfig, devices } from "@playwright/test";

const url = `http://localhost:${process.env.PORT || 8125}/unbinary/`;
const narrow = { width: 360, height: 740 };

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  use: { baseURL: url, locale: "en-US" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "narrow", use: { ...devices["Desktop Chrome"], viewport: narrow, colorScheme: "dark" } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: narrow } },
  ],
  webServer: { command: "node e2e/server.js", url, reuseExistingServer: !process.env.CI },
});
