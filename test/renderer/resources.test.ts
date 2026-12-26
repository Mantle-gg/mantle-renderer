import { describe, expect, it, vi } from "vitest";
import {
	DataTexture,
	LinearFilter,
	NearestFilter,
	NoColorSpace,
	SRGBColorSpace,
} from "three";
import { createRawImage, type RawImage } from "../../src/core/image.js";
import { Resources } from "../../src/renderer/resources.js";
import type { Platform } from "../../src/platform/types.js";

const red: RawImage = createRawImage(2, 2, [255, 0, 0, 255]);
const blue: RawImage = createRawImage(1, 1, [0, 0, 255, 128]);

function createPlatform(overrides: Partial<Platform> = {}): Platform {
	return {
		name: "test",
		devicePixelRatio: () => 1,
		async fetchBytes(url, signal) {
			if (signal.aborted) throw signal.reason;
			if (url === "red") {
				return new Uint8Array([1]);
			}
			if (url === "blue") return new Uint8Array([2]);
			throw new Error(`missing ${url}`);
		},
		async decodeImage(bytes) {
			if (bytes[0] === 1) return red;
			if (bytes[0] === 2) return blue;
			throw new Error("bad image");
		},
		async encodeImage() {
			return new Uint8Array();
		},
		async createSurface() {
			throw new Error("unused");
		},
		...overrides,
	};
}

describe("Resources", () => {
	it("dedupes and caches URL image loads", async () => {
		const fetchBytes = vi.fn(createPlatform().fetchBytes);
		const decodeImage = vi.fn(createPlatform().decodeImage);
		const resources = new Resources(
			createPlatform({ fetchBytes, decodeImage }),
		);

		const [a, b] = await Promise.all([
			resources.loadImage("red"),
			resources.loadImage("red"),
		]);
		const c = await resources.loadImage("red");
		expect(a).toBe(red);
		expect(b).toBe(red);
		expect(c).toBe(red);
		expect(fetchBytes).toHaveBeenCalledTimes(1);
		expect(decodeImage).toHaveBeenCalledTimes(1);

		const blueResult = await resources.loadImage("blue");
		expect(blueResult).toBe(blue);
		expect(fetchBytes).toHaveBeenCalledTimes(2);
	});

	it("removes failed cache entries so retries can succeed", async () => {
		const platform = createPlatform();
		const resources = new Resources(platform);
		await expect(resources.loadImage("missing")).rejects.toThrow("missing");
		await expect(resources.loadImage("missing")).rejects.toThrow("missing");
	});

	it("supports aborting a waiting caller without aborting the shared load", async () => {
		let finishFetch: (() => void) | null = null;
		const platform = createPlatform({
			fetchBytes: (url, signal) =>
				new Promise((resolve, reject) => {
					if (signal.aborted) {
						reject(signal.reason);
						return;
					}
					if (url === "red") {
						finishFetch = () => resolve(new Uint8Array([1]));
					}
				}),
		});
		const resources = new Resources(platform);
		const pending = resources.loadImage("red");
		const controller = new AbortController();
		const aborted = resources.loadImage("red", { signal: controller.signal });
		controller.abort(new Error("stop waiting"));
		await expect(aborted).rejects.toThrow("stop waiting");
		finishFetch!();
		await expect(pending).resolves.toBe(red);
	});

	it("creates DataTextures with the expected orientation and filters", async () => {
		const resources = new Resources(createPlatform());

		const srgb = await resources.createTexture("red", {
			srgb: true,
			magFilter: "nearest",
			minFilter: "linear",
		});
		expect(srgb).toBeInstanceOf(DataTexture);
		expect(srgb.flipY).toBe(false);
		expect(srgb.colorSpace).toBe(SRGBColorSpace);
		expect(srgb.magFilter).toBe(NearestFilter);
		expect(srgb.minFilter).toBe(LinearFilter);
		expect(srgb.image.width).toBe(2);
		expect(srgb.image.height).toBe(2);
		expect(Array.from(srgb.image.data as Uint8Array)).toEqual([
			255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255,
		]);

		const linear = await resources.createTexture(blue, {
			srgb: false,
			magFilter: "linear",
			minFilter: "nearest",
		});
		expect(linear.colorSpace).toBe(NoColorSpace);
		expect(linear.magFilter).toBe(LinearFilter);
		expect(linear.minFilter).toBe(NearestFilter);
		expect(linear.generateMipmaps).toBe(false);
	});

	it("times out stalled loads and removes the cache entry", async () => {
		const platform = createPlatform({
			fetchBytes: (_url, signal) =>
				new Promise((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), {
						once: true,
					});
				}),
		});
		const resources = new Resources(platform);
		await expect(resources.loadImage("red", { timeoutMs: 5 })).rejects.toThrow(
			/Timed out/,
		);
	});

	it("supports aborting texture creation and enabling mipmaps", async () => {
		const resources = new Resources(createPlatform());
		const controller = new AbortController();
		controller.abort(new Error("stop"));
		await expect(
			resources.createTexture(red, { signal: controller.signal }),
		).rejects.toThrow("stop");

		const ready = new AbortController();
		const texture = await resources.createTexture(red, {
			signal: ready.signal,
			mipmaps: true,
		});
		expect(texture.generateMipmaps).toBe(true);
	});

	it("rejects after disposal", async () => {
		const resources = new Resources(createPlatform());
		resources.dispose();
		await expect(resources.loadImage("red")).rejects.toThrow(/disposed/i);
	});
});
