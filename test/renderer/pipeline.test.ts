import { describe, expect, it } from "vitest";
import { createRawImage } from "../../src/core/image.js";
import {
	downsampleImage,
	needsComposer,
	usesContextMsaa,
	type PipelineOptions,
} from "../../src/renderer/pipeline.js";

const base: PipelineOptions = {
	antialias: "none",
	ssaa: false,
	bloom: null,
	alpha: true,
};

describe("pipeline mode selection", () => {
	it("uses direct rendering when no post effect is requested", () => {
		expect(needsComposer(base)).toBe(false);
		expect(usesContextMsaa(base)).toBe(false);
		expect(needsComposer({ ...base, antialias: "msaa" })).toBe(false);
		expect(usesContextMsaa({ ...base, antialias: "msaa" })).toBe(true);
	});

	it("uses the composer for FXAA, SSAA, and bloom", () => {
		expect(needsComposer({ ...base, antialias: "fxaa" })).toBe(true);
		expect(usesContextMsaa({ ...base, antialias: "fxaa" })).toBe(false);
		expect(needsComposer({ ...base, ssaa: true })).toBe(true);
		expect(
			needsComposer({
				...base,
				bloom: { strength: 1, radius: 0.5, threshold: 0.8 },
			}),
		).toBe(true);
		expect(
			usesContextMsaa({
				...base,
				antialias: "msaa",
				bloom: { strength: 1, radius: 0.5, threshold: 0.8 },
			}),
		).toBe(false);
	});
});

describe("downsampleImage", () => {
	it("averages with premultiplied alpha", () => {
		const source = createRawImage(2, 1);
		// Opaque red adjacent to fully transparent green.
		source.data.set([255, 0, 0, 255, 0, 255, 0, 0]);
		const out = downsampleImage(source, 1, 1);
		expect(out.width).toBe(1);
		expect(out.height).toBe(1);
		expect(Array.from(out.data)).toEqual([255, 0, 0, 128]);
	});

	it("handles fully transparent regions", () => {
		const source = createRawImage(2, 2);
		const out = downsampleImage(source, 1, 1);
		expect(Array.from(out.data)).toEqual([0, 0, 0, 0]);
	});
});
