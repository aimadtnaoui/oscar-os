import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4173";
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;

export default defineConfig({
  reporter: process.env.GITHUB_ACTIONS ? [["list"], ["github"]] : "list",
  testDir: "tests/e2e",
  use: {
    baseURL,
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: "npm start",
    env: { PORT: "4173", NODE_ENV: "production", DATABASE_URL: "" },
    url: baseURL + "/api/health",
    reuseExistingServer: false,
  },
});
