import { describe, expect, it } from "vitest";
import * as main from "../src/main.js";
import * as nodeEntry from "../src/node.js";
import { getPlatform } from "../src/platform/types.js";
import type { RendererOptions } from "../src/main.js";

// Compile-time check: a real HTMLCanvasElement is accepted as a canvas option.
const canvasOptionCheck: RendererOptions = {
	canvas: null as unknown as HTMLCanvasElement,
};
void canvasOptionCheck;

describe("public exports", () => {
	it("exposes the curated browser/node API surface", () => {
		for (const name of [
			"MantleRenderer",
			"Player",
			"PlayerPart",
			"Model",
			"Cloak",
			"Elytra",
			"parseJavaBlockModel",
			"loadJavaBlockModel",
			"avoidZFighting",
			"buildModelGeometry",
			"boxUvLayout",
			"faceQuadFromRect",
			"normalizeSkin",
			"formatCloakFrames",
			"formatSkin",
			"composeImages",
			"getPlayerPartDefinitions",
		]) {
			expect((main as Record<string, unknown>)[name], name).toBeDefined();
		}
		expect(nodeEntry.NodePlatform).toBeDefined();
		expect("ClientPlatformUtils" in main).toBe(false);
		expect("PlayerAccessory" in main).toBe(false);
		expect("getBoxUVs" in main).toBe(false);
	});

	it("node entry registers NodePlatform as the default platform", () => {
		expect(nodeEntry.NodePlatform).toBeDefined();
		expect(nodeEntry.MantleRenderer).toBe(main.MantleRenderer);
		expect(getPlatform()?.name).toBe("node");
	});

	it("formatSkin requires DOM in Node", async () => {
		await expect(main.formatSkin("missing.png")).rejects.toThrow(/DOM/);
	});
});
