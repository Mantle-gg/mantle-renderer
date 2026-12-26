import { describe, expect, it } from "vitest";
import {
	loadJavaBlockModel,
	parseJavaBlockModel,
	type JavaBlockModelJson,
} from "../../src/model/java.js";

const fullUv = [0, 0, 16, 16] as const;

describe("parseJavaBlockModel", () => {
	it("resolves texture variables and supports multiple textures", () => {
		const json: JavaBlockModelJson = {
			textures: {
				"0": "block/stone",
				all: "#0",
				particle: "#all",
				"1": "block/dirt",
			},
			elements: [
				{
					from: [0, 0, 0],
					to: [16, 16, 16],
					rotation: { origin: [8, 8, 8], axis: "Y", angle: 22.5 },
					faces: {
						up: { texture: "#0" },
						north: { texture: "#all", uv: [0, 0, 16, 16] },
						south: {
							texture: "#1",
							uv: [0, 0, 16, 16],
							rotation: 90,
						},
					},
				},
			],
		};

		const spec = parseJavaBlockModel(json, {
			textureUrl: (reference) => `https://textures/${reference}.png`,
		});

		const textures = new Map(
			spec.textures.map((texture) => [texture.name, texture]),
		);
		expect(new Set(textures.keys())).toEqual(
			new Set(["block/stone", "block/dirt"]),
		);
		expect(textures.get("block/stone")).toEqual({
			name: "block/stone",
			url: "https://textures/block/stone.png",
			width: 16,
			height: 16,
		});

		expect(spec.elements).toHaveLength(1);
		const element = spec.elements[0]!;
		expect(element.rotation).toEqual({
			origin: [8, 8, 8],
			axis: "y",
			angle: 22.5,
		});

		expect(element.faces.up).toEqual({
			texture: "block/stone",
			uv: fullUv,
			rotation: 0,
		});
		expect(element.faces.north?.texture).toBe("block/stone");
		expect(element.faces.south).toEqual({
			texture: "block/dirt",
			uv: fullUv,
			rotation: 90,
		});
		expect(element.faces.east).toBeUndefined();
	});

	it("applies a fixed URL to every texture", () => {
		const spec = parseJavaBlockModel(
			{
				textures: { "0": "block/stone" },
				elements: [
					{
						from: [0, 0, 0],
						to: [16, 16, 16],
						faces: { up: { texture: "#0" } },
					},
				],
			},
			{ textureUrl: "https://example.com/skin.png" },
		);

		expect(spec.textures).toHaveLength(1);
		expect(spec.textures[0]!.url).toBe("https://example.com/skin.png");
	});

	it("accepts direct texture references and leaves URL null by default", () => {
		const spec = parseJavaBlockModel({
			elements: [
				{
					from: [0, 0, 0],
					to: [16, 16, 16],
					faces: { north: { texture: "block/stone", uv: [0, 0, 16, 16] } },
				},
			],
		});

		expect(spec.textures).toEqual([
			{ name: "block/stone", url: null, width: 16, height: 16 },
		]);
		expect(spec.elements[0]!.faces.north?.texture).toBe("block/stone");
	});

	it("rejects missing and circular texture references", () => {
		expect(() =>
			parseJavaBlockModel({
				elements: [
					{
						from: [0, 0, 0],
						to: [16, 16, 16],
						faces: { up: { texture: "#missing" } },
					},
				],
			}),
		).toThrow(/Unknown texture variable "#missing"/);

		expect(() =>
			parseJavaBlockModel({
				textures: { a: "#b", b: "#a" },
				elements: [
					{
						from: [0, 0, 0],
						to: [16, 16, 16],
						faces: { up: { texture: "#a" } },
					},
				],
			}),
		).toThrow(/Circular texture reference "#a"/);
	});

	it("rejects malformed geometry and rotation data", () => {
		expect(() =>
			parseJavaBlockModel({
				elements: [
					{
						from: [0, 0],
						to: [16, 16, 16],
						faces: {},
					},
				],
			}),
		).toThrow(/Invalid element.from/);

		expect(() =>
			parseJavaBlockModel({
				elements: [
					{
						from: [0, 0, 0],
						to: [16, 16, 16],
						rotation: { axis: "w", angle: 45 },
						faces: {},
					},
				],
			}),
		).toThrow(/Unsupported model rotation axis/);

		expect(() =>
			parseJavaBlockModel({
				elements: [
					{
						from: [0, 0, 0],
						to: [16, 16, 16],
						faces: {
							up: { texture: "block/stone", uv: [0, 0, 1] },
						},
					},
				],
			}),
		).toThrow(/Invalid element.faces.up.uv/);
	});
});

describe("loadJavaBlockModel", () => {
	it("resolves parents and inherits elements with overridden textures", async () => {
		const models = new Map<string, JavaBlockModelJson>([
			[
				"minecraft:block/cube",
				{
					textures: { all: "block/cobblestone" },
					elements: [
						{
							from: [0, 0, 0],
							to: [16, 16, 16],
							faces: {
								up: { texture: "#all", uv: [0, 0, 16, 16] },
							},
						},
					],
				},
			],
			[
				"minecraft:block/stone_cube",
				{
					parent: "minecraft:block/cube",
					textures: { all: "block/stone" },
				},
			],
		]);

		const spec = await loadJavaBlockModel(
			"minecraft:block/stone_cube",
			async (id) => {
				const model = models.get(id);
				if (!model) throw new Error(`Missing model ${id}`);
				return model;
			},
		);

		expect(spec.elements).toHaveLength(1);
		expect(spec.elements[0]!.faces.up?.texture).toBe("block/stone");
		expect(spec.textures.map((texture) => texture.name)).toEqual([
			"block/stone",
		]);
	});

	it("lets child elements replace parent elements", async () => {
		const models = new Map<string, JavaBlockModelJson>([
			[
				"parent",
				{
					textures: { tex: "block/stone" },
					elements: [
						{
							from: [0, 0, 0],
							to: [16, 16, 16],
							faces: { up: { texture: "#tex", uv: [0, 0, 16, 16] } },
						},
					],
				},
			],
			[
				"child",
				{
					parent: "parent",
					elements: [
						{
							from: [0, 0, 0],
							to: [8, 8, 8],
							faces: { up: { texture: "#tex", uv: [0, 0, 8, 8] } },
						},
					],
				},
			],
		]);

		const spec = await loadJavaBlockModel("child", (id) => {
			const model = models.get(id);
			if (!model) throw new Error(`Missing model ${id}`);
			return model;
		});

		expect(spec.elements).toHaveLength(1);
		expect(spec.elements[0]!.to).toEqual([8, 8, 8]);
		expect(spec.elements[0]!.faces.up?.uv).toEqual([0, 0, 8, 8]);
	});

	it("rejects circular parent chains", async () => {
		const models = new Map<string, JavaBlockModelJson>([
			["a", { parent: "b" }],
			["b", { parent: "a" }],
		]);

		await expect(
			loadJavaBlockModel("a", (id) => {
				const model = models.get(id);
				if (!model) throw new Error(`Missing model ${id}`);
				return model;
			}),
		).rejects.toThrow(/Circular model parent chain/);
	});
});
