import { describe, expect, it, vi } from "vitest";
import { MantleRenderer, composeImages, formatSkin } from "../../src/main.js";
import { createRawImage } from "../../src/core/image.js";
import { BrowserPlatform } from "../../src/platform/browser.js";
import type {
	ModelFace,
	ModelFaceUv,
	ModelSpec,
} from "../../src/model/spec.js";

function cubeSpec(textureName = "tex"): ModelSpec {
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
	for (const face of [
		"up",
		"down",
		"north",
		"south",
		"east",
		"west",
	] as const) {
		faces[face] = { texture: textureName, uv: [0, 0, 16, 16], rotation: 0 };
	}
	return {
		textures: [{ name: textureName, url: null, width: 16, height: 16 }],
		elements: [{ from: [-1, -1, -1], to: [1, 1, 1], faces }],
	};
}

function makeCanvas(): HTMLCanvasElement {
	const canvas = document.createElement("canvas");
	document.body.appendChild(canvas);
	return canvas;
}

function rgbaDataUrl(
	width: number,
	height: number,
	fill: [number, number, number, number],
): string {
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d")!;
	const data = ctx.createImageData(width, height);
	for (let i = 0; i < data.data.length; i += 4) {
		data.data[i] = fill[0];
		data.data[i + 1] = fill[1];
		data.data[i + 2] = fill[2];
		data.data[i + 3] = fill[3];
	}
	ctx.putImageData(data, 0, 0);
	return canvas.toDataURL("image/png");
}

async function decodeWithCanvas(
	bytes: Uint8Array,
): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
	const blob = new Blob([bytes as BlobPart], { type: "image/png" });
	const bitmap = await createImageBitmap(blob);
	const canvas = document.createElement("canvas");
	canvas.width = bitmap.width;
	canvas.height = bitmap.height;
	const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
	ctx.drawImage(bitmap, 0, 0);
	bitmap.close();
	const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
	return { width: canvas.width, height: canvas.height, data: data.data };
}

function centerRgba(image: {
	width: number;
	height: number;
	data: Uint8ClampedArray;
}): [number, number, number, number] {
	const x = Math.floor(image.width / 2);
	const y = Math.floor(image.height / 2);
	const i = (y * image.width + x) * 4;
	return [
		image.data[i]!,
		image.data[i + 1]!,
		image.data[i + 2]!,
		image.data[i + 3]!,
	];
}

describe("browser platform and renderer", () => {
	it("formatSkin loads data URLs and returns a normalized 64x64 canvas", async () => {
		const dataUrl = rgbaDataUrl(64, 32, [120, 130, 140, 255]);
		const result = await formatSkin(dataUrl);
		expect(result).toBeInstanceOf(HTMLCanvasElement);
		expect(result.width).toBe(64);
		expect(result.height).toBe(64);
		const pixel = result.getContext("2d")!.getImageData(8, 40, 1, 1).data;
		expect(Array.from(pixel)).toEqual([0, 0, 0, 0]); // legacy overlay transparent
		const base = result.getContext("2d")!.getImageData(8, 8, 1, 1).data;
		expect(Array.from(base)).toEqual([120, 130, 140, 255]);

		const rawResult = await formatSkin(
			createRawImage(64, 32, [10, 20, 30, 255]),
		);
		expect(rawResult.width).toBe(64);
		expect(rawResult.height).toBe(64);
	});

	it("creates a WebGL2 canvas renderer, sizes it, renders, and captures PNG/JPEG", async () => {
		const canvas = makeCanvas();
		const renderer = await MantleRenderer.create({
			canvas,
			mode: "demand",
			width: 64,
			height: 64,
			alpha: true,
			antialias: "fxaa",
			lighting: "flat",
		});
		expect(renderer.canvas).toBe(canvas);

		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: createRawImage(16, 16, [255, 0, 0, 255]) },
		});
		renderer.frame(model, { margin: 1 });
		renderer.render(0);
		expect(renderer.getRenderTime()).toBe(0);

		const png = await renderer.capture({ width: 64, height: 64 });
		expect(png.mimeType).toBe("image/png");
		expect(png.bytes[0]).toBe(0x89);
		const decoded = await decodeWithCanvas(png.bytes);
		expect(decoded.width).toBe(64);
		const center = centerRgba(decoded);
		expect(center[0]).toBeGreaterThan(150);
		expect(center[3]).toBe(255);
		expect(decoded.data[3]).toBe(0);

		const jpeg = await renderer.capture({
			width: 32,
			height: 32,
			format: "jpeg",
			quality: 0.8,
			supersample: 2,
		});
		expect(jpeg.mimeType).toBe("image/jpeg");
		expect(jpeg.bytes[0]).toBe(0xff);

		renderer.setSize(120, 80);
		expect(canvas.width).toBe(120);
		expect(canvas.height).toBe(80);
		expect(canvas.style.width).toBe("120px");

		await renderer.dispose();
		canvas.remove();
	});

	it("loads player skins/cloaks/accessories from URLs via browser fetch+decode", async () => {
		const canvas = makeCanvas();
		const renderer = await MantleRenderer.create({
			canvas,
			mode: "demand",
			width: 64,
			height: 64,
			alpha: true,
			antialias: "none",
			lighting: "portrait",
		});
		const player = await renderer.addPlayer({
			skin: rgbaDataUrl(64, 32, [128, 128, 128, 255]),
			rotationY: 0,
		});
		const accessory = await player.addAccessory(cubeSpec(), {
			key: "url-accessory",
			attachTo: "head",
			textures: { tex: rgbaDataUrl(16, 16, [0, 255, 0, 255]) },
			frames: 1,
		});
		await player
			.getCloak()
			.setTexture(rgbaDataUrl(22, 17, [255, 0, 0, 255]), { frames: 1 });
		await player
			.getElytra()
			.setTexture(rgbaDataUrl(64, 32, [0, 0, 255, 255]), { frames: 1 });
		player.setBackEquipment("cloak");
		expect(accessory.object.parent).toBe(player.getPart("head").container);

		renderer.frame(player, { margin: 1 });
		const image = await renderer.capture({ width: 64, height: 64 });
		const decoded = await decodeWithCanvas(image.bytes);
		let opaque = 0;
		for (let i = 3; i < decoded.data.length; i += 4) {
			if (decoded.data[i]! > 0) opaque++;
		}
		expect(opaque).toBeGreaterThan(100);
		expect(opaque).toBeLessThan(64 * 64);

		await expect(
			player.setSkin("data:image/png;base64,invalid"),
		).rejects.toThrow();
		await renderer.dispose();
		canvas.remove();
	});

	it("exposes typed OrbitControls and supports rAF live rendering", async () => {
		const canvas = makeCanvas();
		const renderer = await MantleRenderer.create({
			canvas,
			mode: "live",
			width: 64,
			height: 64,
			alpha: true,
			antialias: "none",
			lighting: "flat",
			controls: {
				autoRotate: true,
				enablePan: false,
				minDistance: 5,
				maxDistance: 50,
				target: [0, 1, 0],
			},
		});
		expect(renderer.controls).not.toBeNull();
		expect(renderer.controls!.autoRotate).toBe(true);
		expect(renderer.controls!.enablePan).toBe(false);
		expect(renderer.controls!.minDistance).toBe(5);
		expect(renderer.controls!.maxDistance).toBe(50);
		expect(renderer.controls!.target.toArray()).toEqual([0, 1, 0]);

		let frames = 0;
		const off = renderer.on("frame", () => frames++);
		await new Promise((resolve) => setTimeout(resolve, 90));
		renderer.stop();
		off();
		expect(frames).toBeGreaterThan(0);

		renderer.requestRender();
		await new Promise((resolve) => setTimeout(resolve, 30));
		await renderer.dispose();
		expect(renderer.controls).not.toBeNull();
		canvas.remove();
	});

	it("creates its own canvas, rejects non-WebGL2 canvases, and handles browser fetch/encode errors", async () => {
		const auto = await MantleRenderer.create({
			mode: "demand",
			width: 16,
			height: 16,
			alpha: true,
			antialias: "none",
			lighting: "flat",
		});
		expect(auto.canvas).toBeInstanceOf(HTMLCanvasElement);
		expect(auto.canvas.width).toBe(16);
		await auto.dispose();

		const fakeCanvas = document.createElement("canvas");
		fakeCanvas.getContext = (() => null) as typeof fakeCanvas.getContext;
		await expect(
			MantleRenderer.create({
				canvas: fakeCanvas,
				mode: "demand",
				width: 16,
				height: 16,
				lighting: "flat",
				antialias: "none",
			}),
		).rejects.toThrow(/WebGL2/);

		const platform = new BrowserPlatform();
		const controller = new AbortController();
		const originalFetch = globalThis.fetch;
		vi.stubGlobal("fetch", async () => new Response("nope", { status: 404 }));
		try {
			await expect(
				platform.fetchBytes(
					"https://example.invalid/missing.png",
					controller.signal,
				),
			).rejects.toThrow(/404/);
		} finally {
			vi.stubGlobal("fetch", originalFetch);
		}

		// Document-canvas fallback when OffscreenCanvas is unavailable.
		const raw = createRawImage(2, 1, [10, 20, 30, 255]);
		vi.stubGlobal("OffscreenCanvas", undefined);
		try {
			const bytes = await platform.encodeImage(raw, "png");
			expect(bytes[0]).toBe(0x89);
			const decoded = await platform.decodeImage(bytes);
			expect(decoded.width).toBe(2);
			expect(decoded.data[0]).toBe(10);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("supports turntable sheets and composeImages in the browser", async () => {
		const canvas = makeCanvas();
		const renderer = await MantleRenderer.create({
			canvas,
			mode: "demand",
			width: 32,
			height: 32,
			alpha: true,
			antialias: "none",
			lighting: "flat",
		});
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: createRawImage(16, 16, [255, 0, 0, 255]) },
		});
		const sheets = await renderer.captureTurntable(model, {
			views: 4,
			width: 16,
			height: 16,
			sheet: { columns: 2 },
		});
		expect(sheets).toHaveLength(1);
		expect(sheets[0]!.width).toBe(32);
		expect(sheets[0]!.height).toBe(32);
		const decoded = await decodeWithCanvas(sheets[0]!.bytes);
		expect(decoded.width).toBe(32);

		const composed = composeImages(
			[
				createRawImage(1, 1, [1, 2, 3, 255]),
				createRawImage(1, 1, [4, 5, 6, 255]),
			],
			{ columns: 2 },
		);
		expect(composed.width).toBe(2);
		await renderer.dispose();
		canvas.remove();
	});
});
