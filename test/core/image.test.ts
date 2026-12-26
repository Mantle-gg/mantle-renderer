import { describe, expect, it } from "vitest";
import {
	composeImages,
	createRawImage,
	cropRawImage,
	flipImageY,
	formatCloakFrames,
	normalizeSkin,
	sliceFrames,
	type RawImage,
} from "../../src/core/image.js";

type Rgba = readonly [number, number, number, number];

function setPixel(image: RawImage, x: number, y: number, rgba: Rgba): void {
	const index = (y * image.width + x) * 4;
	image.data[index] = rgba[0];
	image.data[index + 1] = rgba[1];
	image.data[index + 2] = rgba[2];
	image.data[index + 3] = rgba[3];
}

function getPixel(image: RawImage, x: number, y: number): Rgba {
	const index = (y * image.width + x) * 4;
	return [
		image.data[index]!,
		image.data[index + 1]!,
		image.data[index + 2]!,
		image.data[index + 3]!,
	];
}

describe("raw image helpers", () => {
	it("creates a filled image", () => {
		const image = createRawImage(2, 1, [1, 2, 3, 4]);
		expect(Array.from(image.data)).toEqual([1, 2, 3, 4, 1, 2, 3, 4]);
	});

	it("flips vertically", () => {
		const image = createRawImage(1, 2);
		setPixel(image, 0, 0, [1, 0, 0, 255]);
		setPixel(image, 0, 1, [0, 0, 1, 255]);

		const flipped = flipImageY(image);
		expect(getPixel(flipped, 0, 0)).toEqual([0, 0, 1, 255]);
		expect(getPixel(flipped, 0, 1)).toEqual([1, 0, 0, 255]);
	});

	it("crops and slices vertically stacked frames", () => {
		const image = createRawImage(2, 4);
		for (let y = 0; y < 4; y++) {
			setPixel(image, 0, y, [y, 0, 0, 255]);
			setPixel(image, 1, y, [y, 1, 1, 255]);
		}

		const cropped = cropRawImage(image, 1, 1, 1, 2);
		expect(getPixel(cropped, 0, 0)).toEqual([1, 1, 1, 255]);
		expect(getPixel(cropped, 0, 1)).toEqual([2, 1, 1, 255]);

		const frames = sliceFrames(image, 2);
		expect(frames).toHaveLength(2);
		expect(frames[0]!.height).toBe(2);
		expect(getPixel(frames[0]!, 0, 1)).toEqual([1, 0, 0, 255]);
		expect(getPixel(frames[1]!, 0, 0)).toEqual([2, 0, 0, 255]);
	});

	it("rejects invalid crops and frame counts", () => {
		const image = createRawImage(2, 2);
		expect(() => cropRawImage(image, 1, 1, 2, 1)).toThrow(RangeError);
		expect(() => sliceFrames(image, 3)).toThrow(RangeError);
	});
});

describe("composeImages", () => {
	it("packs images into a grid and leaves empty cells transparent", () => {
		const a = createRawImage(1, 1, [1, 2, 3, 255]);
		const b = createRawImage(1, 1, [4, 5, 6, 255]);
		const c = createRawImage(1, 1, [7, 8, 9, 255]);
		const out = composeImages([a, b, c], { columns: 2 });
		expect(out.width).toBe(2);
		expect(out.height).toBe(2);
		expect(getPixel(out, 0, 0)).toEqual([1, 2, 3, 255]);
		expect(getPixel(out, 1, 0)).toEqual([4, 5, 6, 255]);
		expect(getPixel(out, 0, 1)).toEqual([7, 8, 9, 255]);
		expect(getPixel(out, 1, 1)).toEqual([0, 0, 0, 0]);
	});

	it("rejects invalid layouts and mismatched sizes", () => {
		const a = createRawImage(1, 1);
		const b = createRawImage(2, 2);
		expect(() => composeImages([], { columns: 1 })).toThrow(RangeError);
		expect(() => composeImages([a], { columns: 0 })).toThrow(RangeError);
		expect(() => composeImages([a, b], { columns: 1 })).toThrow(RangeError);
	});
});

describe("normalizeSkin", () => {
	it("converts 64x32 skins and fills missing left limbs", () => {
		const skin = createRawImage(64, 32);
		setPixel(skin, 4, 16, [10, 20, 30, 128]); // right leg top
		setPixel(skin, 0, 20, [40, 50, 60, 0]); // right leg, transparent

		const output = normalizeSkin(skin);
		expect(output.width).toBe(64);
		expect(output.height).toBe(64);

		// Base layer forced opaque.
		expect(getPixel(output, 4, 16)).toEqual([10, 20, 30, 255]);
		expect(getPixel(output, 0, 20)).toEqual([40, 50, 60, 255]);

		// Left limbs derived from right limbs.
		expect(getPixel(output, 20, 48)).toEqual([10, 20, 30, 255]);
		expect(getPixel(output, 16, 52)).toEqual([40, 50, 60, 255]);

		// No legacy overlays.
		expect(getPixel(output, 8, 40)).toEqual([0, 0, 0, 0]);
	});

	it("preserves overlay alpha on 64x64 skins", () => {
		const skin = createRawImage(64, 64);
		setPixel(skin, 8, 40, [1, 2, 3, 128]); // jacket overlay
		setPixel(skin, 8, 8, [4, 5, 6, 0]); // head base

		const output = normalizeSkin(skin);
		expect(getPixel(output, 8, 40)).toEqual([1, 2, 3, 128]);
		expect(getPixel(output, 8, 8)).toEqual([4, 5, 6, 255]);
	});

	it("rejects unsupported dimensions", () => {
		expect(() => normalizeSkin(createRawImage(32, 32))).toThrow(
			/Invalid skin size/,
		);
	});
});

describe("formatCloakFrames", () => {
	it("keeps legacy 22x17 frames", () => {
		const cloak = createRawImage(22, 34);
		setPixel(cloak, 0, 0, [1, 1, 1, 255]);
		setPixel(cloak, 0, 17, [2, 2, 2, 255]);

		const output = formatCloakFrames(cloak, 2);
		expect(output.width).toBe(22);
		expect(output.height).toBe(34);
		expect(getPixel(output, 0, 0)).toEqual([1, 1, 1, 255]);
		expect(getPixel(output, 0, 17)).toEqual([2, 2, 2, 255]);
	});

	it("extracts 22x17 cloaks from modern 64x32 frames", () => {
		const cloak = createRawImage(64, 64);
		setPixel(cloak, 0, 0, [5, 5, 5, 255]);
		setPixel(cloak, 0, 32, [6, 6, 6, 255]);
		setPixel(cloak, 30, 0, [9, 9, 9, 255]); // outside the usable 22x17 region

		const output = formatCloakFrames(cloak, 2);
		expect(output.width).toBe(22);
		expect(output.height).toBe(34);
		expect(getPixel(output, 0, 0)).toEqual([5, 5, 5, 255]);
		expect(getPixel(output, 0, 17)).toEqual([6, 6, 6, 255]);
	});

	it("supports integer HD scales", () => {
		const cloak = createRawImage(128, 64);
		setPixel(cloak, 10, 10, [7, 7, 7, 255]);

		const output = formatCloakFrames(cloak, 1);
		expect(output.width).toBe(44);
		expect(output.height).toBe(34);
		expect(getPixel(output, 10, 10)).toEqual([7, 7, 7, 255]);
	});

	it("rejects invalid frame counts and formats", () => {
		expect(() => formatCloakFrames(createRawImage(22, 17), 2)).toThrow(
			/Invalid cloak frame count/,
		);
		expect(() => formatCloakFrames(createRawImage(30, 30), 1)).toThrow(
			/Invalid cloak format/,
		);
	});
});
