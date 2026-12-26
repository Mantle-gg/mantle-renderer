import { describe, expect, it } from "vitest";
import {
	MODEL_FACES,
	avoidZFighting,
	boxUvLayout,
	buildModelGeometry,
	faceQuadFromRect,
	type ModelElement,
	type ModelFace,
	type ModelFaceUv,
	type ModelSpec,
	type ModelTexture,
} from "../../src/model/spec.js";

const stone: ModelTexture = {
	name: "stone",
	url: null,
	width: 16,
	height: 16,
};

function cubeFaces(
	texture = "stone",
	uv: ModelFaceUv["uv"] = [0, 0, 16, 16],
): Partial<Record<ModelFace, ModelFaceUv>> {
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
	for (const face of MODEL_FACES) {
		faces[face] = { texture, uv, rotation: 0 };
	}
	return faces;
}

function cubeElement(
	from: readonly [number, number, number] = [0, 0, 0],
	to: readonly [number, number, number] = [16, 16, 16],
	faces = cubeFaces(),
): ModelElement {
	return { from, to, faces };
}

describe("faceQuadFromRect", () => {
	it("returns corners in image coordinates", () => {
		expect(faceQuadFromRect([0, 0, 16, 16], 16, 16, 0)).toEqual([
			[0, 1],
			[1, 1],
			[1, 0],
			[0, 0],
		]);
		expect(faceQuadFromRect([4, 4, 12, 12], 16, 16, 0)).toEqual([
			[0.25, 0.75],
			[0.75, 0.75],
			[0.75, 0.25],
			[0.25, 0.25],
		]);
	});

	it("rotates clockwise in 90-degree steps", () => {
		expect(faceQuadFromRect([0, 0, 16, 16], 16, 16, 90)).toEqual([
			[1, 1],
			[1, 0],
			[0, 0],
			[0, 1],
		]);
		expect(faceQuadFromRect([0, 0, 16, 16], 16, 16, 180)).toEqual([
			[1, 0],
			[0, 0],
			[0, 1],
			[1, 1],
		]);
		expect(faceQuadFromRect([0, 0, 16, 16], 16, 16, -90)).toEqual([
			[0, 0],
			[0, 1],
			[1, 1],
			[1, 0],
		]);
	});

	it("rejects invalid texture sizes", () => {
		expect(() => faceQuadFromRect([0, 0, 1, 1], 0, 16)).toThrow(RangeError);
	});
});

describe("boxUvLayout", () => {
	it("matches the standard box unwrap", () => {
		expect(boxUvLayout(0, 0, 8, 12, 4)).toEqual({
			up: [12, 4, 4, 0],
			down: [20, 0, 12, 4],
			east: [0, 4, 4, 16],
			north: [4, 4, 12, 16],
			west: [12, 4, 16, 16],
			south: [16, 4, 24, 16],
		});
	});
});

describe("buildModelGeometry", () => {
	it("merges all faces of a cube into one geometry", () => {
		const spec: ModelSpec = {
			textures: [stone],
			elements: [cubeElement()],
		};

		const geometries = buildModelGeometry(spec);
		expect(geometries.size).toBe(1);
		const geometry = geometries.get("stone")!;

		expect(geometry.positions).toHaveLength(24 * 3);
		expect(geometry.normals).toHaveLength(24 * 3);
		expect(geometry.uvs).toHaveLength(24 * 2);
		expect(geometry.indices).toHaveLength(36);
		expect(geometry.indices).toBeInstanceOf(Uint16Array);
		expect(geometry.bounds).toEqual({
			min: [0, 0, 0],
			max: [16, 16, 16],
		});

		// Each of the six normals appears four times.
		const normalCounts = new Map<string, number>();
		for (let i = 0; i < geometry.normals.length; i += 3) {
			const key = `${geometry.normals[i]},${geometry.normals[i + 1]},${geometry.normals[i + 2]}`;
			normalCounts.set(key, (normalCounts.get(key) ?? 0) + 1);
		}
		expect(normalCounts.size).toBe(6);
		for (const count of normalCounts.values()) {
			expect(count).toBe(4);
		}
	});

	it("maps face UVs and vertex order correctly", () => {
		const spec: ModelSpec = {
			textures: [stone],
			elements: [
				{
					from: [0, 0, 0],
					to: [2, 4, 6],
					faces: {
						east: {
							texture: "stone",
							uv: [4, 8, 12, 16],
							rotation: 0,
						},
					},
				},
			],
		};

		const geometry = buildModelGeometry(spec).get("stone")!;
		expect(Array.from(geometry.positions)).toEqual([
			2, 4, 6, 2, 4, 0, 2, 0, 6, 2, 0, 0,
		]);
		expect(Array.from(geometry.normals)).toEqual([
			1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
		]);
		expect(Array.from(geometry.uvs)).toEqual([
			0.25, 0.5, 0.75, 0.5, 0.25, 1, 0.75, 1,
		]);
		expect(Array.from(geometry.indices)).toEqual([0, 2, 1, 2, 3, 1]);
	});

	it("groups faces by texture", () => {
		const dirt: ModelTexture = {
			name: "dirt",
			url: null,
			width: 16,
			height: 16,
		};
		const faces: Partial<Record<ModelFace, ModelFaceUv>> = {
			up: { texture: "stone", uv: [0, 0, 16, 16], rotation: 0 },
			down: { texture: "dirt", uv: [0, 0, 16, 16], rotation: 0 },
		};
		const spec: ModelSpec = {
			textures: [stone, dirt],
			elements: [cubeElement([0, 0, 0], [16, 16, 16], faces)],
		};

		const geometries = buildModelGeometry(spec);
		expect(new Set(geometries.keys())).toEqual(new Set(["stone", "dirt"]));
		expect(geometries.get("stone")!.positions).toHaveLength(12);
		expect(geometries.get("dirt")!.positions).toHaveLength(12);
	});

	it("bakes element rotation around its origin", () => {
		const spec: ModelSpec = {
			textures: [stone],
			elements: [
				{
					from: [1, 0, 0],
					to: [2, 1, 1],
					rotation: { origin: [0, 0, 0], axis: "y", angle: 90 },
					faces: cubeFaces(),
				},
			],
		};

		const geometry = buildModelGeometry(spec).get("stone")!;
		expect(geometry.bounds.min[0]).toBeCloseTo(0);
		expect(geometry.bounds.min[1]).toBeCloseTo(0);
		expect(geometry.bounds.min[2]).toBeCloseTo(-2);
		expect(geometry.bounds.max[0]).toBeCloseTo(1);
		expect(geometry.bounds.max[1]).toBeCloseTo(1);
		expect(geometry.bounds.max[2]).toBeCloseTo(-1);
	});

	it("expands zero/thin elements around their center with avoidZFighting", () => {
		const spec: ModelSpec = {
			textures: [stone],
			elements: [
				{
					from: [4, 2, 8],
					to: [4, 6, 8],
					faces: cubeFaces(),
				},
			],
		};

		const fixed = avoidZFighting(spec, 0.5);
		expect(fixed.elements[0]!.from[0]).toBeCloseTo(3.75);
		expect(fixed.elements[0]!.to[0]).toBeCloseTo(4.25);
		expect(fixed.elements[0]!.from[1]).toBeCloseTo(2);
		expect(fixed.elements[0]!.to[1]).toBeCloseTo(6);
		expect(fixed.elements[0]!.from[2]).toBeCloseTo(7.75);
		expect(fixed.elements[0]!.to[2]).toBeCloseTo(8.25);
		expect(() => avoidZFighting(spec, 0)).toThrow(RangeError);
	});

	it("throws for unknown face textures", () => {
		const spec: ModelSpec = {
			textures: [stone],
			elements: [
				{
					from: [0, 0, 0],
					to: [16, 16, 16],
					faces: {
						up: { texture: "missing", uv: [0, 0, 16, 16], rotation: 0 },
					},
				},
			],
		};
		expect(() => buildModelGeometry(spec)).toThrow(/Unknown texture "missing"/);
	});
});
