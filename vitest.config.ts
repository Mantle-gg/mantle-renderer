import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

function findChromium(): string | undefined {
	if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
		return process.env.CHROME_PATH;
	}

	const directCandidates = [
		"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
		"C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
		"C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
		"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
	];
	for (const candidate of directCandidates) {
		if (existsSync(candidate)) return candidate;
	}

	// Reuse an existing Puppeteer Chrome cache when present.
	const puppeteerCache = join(homedir(), ".cache", "puppeteer", "chrome");
	if (!existsSync(puppeteerCache)) return undefined;
	try {
		const versions = readdirSync(puppeteerCache).sort().reverse();
		for (const version of versions) {
			const dir = join(puppeteerCache, version);
			if (!statSync(dir).isDirectory()) continue;
			const platformDirs = readdirSync(dir);
			for (const platformDir of platformDirs) {
				for (const exe of [
					"chrome.exe",
					"chrome",
					"Chromium.app/Contents/MacOS/Chromium",
				]) {
					const candidate = join(dir, platformDir, exe);
					if (existsSync(candidate)) return candidate;
				}
			}
		}
	} catch {
		// fall through to Playwright's own browser resolution
	}
	return undefined;
}

const executablePath = findChromium();

export default defineConfig({
	test: {
		projects: [
			{
				test: {
					name: "node",
					include: ["test/**/*.test.ts"],
					exclude: ["test/browser/**"],
					environment: "node",
				},
			},
			{
				test: {
					name: "browser",
					include: ["test/browser/**/*.test.ts"],
					browser: {
						enabled: true,
						headless: true,
						provider: playwright({
							launchOptions: {
								...(executablePath ? { executablePath } : {}),
								args: ["--enable-unsafe-swiftshader"],
							},
						}),
						instances: [{ browser: "chromium" }],
					},
				},
			},
		],
	},
});
