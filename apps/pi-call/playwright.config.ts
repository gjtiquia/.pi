import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "tests/browser",
	testMatch: "**/*.browser.ts",
	use: {
		trace: "retain-on-failure",
		serviceWorkers: "block",
		channel: "chromium",
		launchOptions: {
			args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--mute-audio", "--allow-loopback-in-peer-connection"],
		},
	},
	projects: [
		{ name: "desktop", use: { ...devices["Desktop Chrome"] } },
		{ name: "phone", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 640 } } },
	],
});
