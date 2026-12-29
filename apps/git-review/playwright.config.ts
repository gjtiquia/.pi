import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
    testDir: "tests/browser",
    testMatch: "**/*.browser.ts",
    use: { trace: "retain-on-failure" },
    projects: [
        { name: "desktop", use: { ...devices["Desktop Chrome"] } },
        {
            name: "phone",
            use: { ...devices["Pixel 7"], defaultBrowserType: "chromium" },
        },
    ],
});
