import { describe, expect, it, vi } from "vitest";
import {
	DoubleSide,
	FrontSide,
	Mesh,
	MeshLambertMaterial,
	MeshNormalMaterial,
} from "three";
import { createRawImage, type RawImage } from "../../src/core/image.js";
import { Scope, isAbortError } from "../../src/core/lifecycle.js";
import { Model, type ModelOptions } from "../../src/model/model.js";
import {
	type ModelElement,
	type ModelFace,
	type ModelFaceUv,
	type ModelSpec,
} from "../../src/model/spec.js";
import { Resources } from "../../src/renderer/resources.js";
import type { Platform } from "../../src/platform/types.js";

const red = createRawImage(2, 2, [255, 0, 0, 255]);
const blue = createRawImage(2, 2, [0, 0, 255, 255]);

const platform: Platform = {
	name: "test",
	devicePixelRatio: () => 1,
	async fetchBytes() {
		throw new Error("network not used in tests");
	},
	async decodeImage() {
		throw new Error("network not used in tests");
	},
	async encodeImage() {
		return new Uint8Array();
	},
	async createSurface() {
		throw new Error("unused");
	},
};

function createUrlPlatform(
	urls: Record<string, RawImage | Promise<RawImage>>,
): Platform {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();
	return {
		name: "url-test",
		devicePixelRatio: () => 1,
		async fetchBytes(url) {
			if (!(url in urls)) throw new Error(`missing ${url}`);
			return encoder.encode(url);
		},
		async decodeImage(bytes) {
			const key = decoder.decode(bytes);
			const value = urls[key];
			if (!value) throw new Error("bad image");
			return value;
		},
		async encodeImage() {
			return new Uint8Array();
		},
		async createSurface() {
			throw new Error("unused");
		},
	};
}

function cubeSpec(textures: string[] = ["stone"]): ModelSpec {
	return {
		textures: textures.map((name) => ({
			name,
			url: null,
			width: 16,
			height: 16,
		})),
		elements: [
			{
				from: [0, 0, 0],
				to: [2, 4, 6],
				faces: {
					up: { texture: textures[0]!, uv: [0, 0, 16, 16], rotation: 0 },
				},
			},
		],
	};
}

function twoTextureSpec(): ModelSpec {
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {
		up: { texture: "a", uv: [0, 0, 16, 16], rotation: 0 },
		down: { texture: "b", uv: [0, 0, 16, 16], rotation: 0 },
	};
	const element: ModelElement = {
		from: [0, 0, 0],
		to: [2, 2, 2],
		faces,
	};
	return {
		textures: [
			{ name: "a", url: null, width: 16, height: 16 },
			{ name: "b", url: null, width: 16, height: 16 },
		],
		elements: [element],
	};
}

async function createModel(spec: ModelSpec, options: ModelOptions = {}) {
	const scope = new Scope();
	const resources = new Resources(platform);
	const requestRender = vi.fn();
	const model = await Model.create(
		spec,
		{ resources, scope, requestRender },
		options,
	);
	return { model, scope, resources, requestRender };
}

describe("Model", () => {
	it("builds one merged mesh per texture and applies overrides", async () => {
		const { model, scope } = await createModel(twoTextureSpec(), {
			textures: { a: red, b: red },
		});

		const meshes: Mesh[] = [];
		model.object.traverse((child) => {
			if (child instanceof Mesh) meshes.push(child);
		});
		expect(meshes).toHaveLength(2);
		expect(model.textureNames).toEqual(["a", "b"]);
		expect(model.getTextures()["a"]?.texture).not.toBeNull();
		expect(model.getFrames()).toBe(1);
		expect(model.getFrame()).toBe(0);
		expect(model.bounds).toEqual({
			min: [0, 0, 0],
			max: [2, 2, 2],
		});
		expect(model.object.children).toHaveLength(1); // offset group
		await model.dispose();
		expect(model.disposed).toBe(true);
		await scope.dispose();
	});

	it("sets up material defaults and null-texture normal fallback", async () => {
		const { model } = await createModel(cubeSpec(), {
			srgb: true,
			doubleSided: true,
			transparent: true,
			alphaTest: 0.25,
		});
		const mesh = model.object.getObjectByProperty("isMesh", true) as Mesh;
		expect(mesh.material).toBeInstanceOf(MeshNormalMaterial);

		await model.replaceTexture("stone", red, { srgb: true });
		expect(mesh.material).toBeInstanceOf(MeshLambertMaterial);
		const material = mesh.material as MeshLambertMaterial;
		expect(material.side).toBe(DoubleSide);
		expect(material.transparent).toBe(true);
		expect(material.alphaTest).toBe(0.25);
		expect(material.map).not.toBeNull();
		expect(material.map!.flipY).toBe(false);
		expect(material.map!.colorSpace).toBe("srgb");
		expect(material.name).toBe("");

		const oldTexture = material.map!;
		const disposeSpy = vi.fn();
		oldTexture.addEventListener("dispose", disposeSpy);
		await model.replaceTexture(0, blue);
		expect(disposeSpy).toHaveBeenCalledTimes(1);
		expect((mesh.material as MeshLambertMaterial).map).not.toBe(oldTexture);

		await model.replaceTexture("stone", null);
		expect(mesh.material).toBeInstanceOf(MeshNormalMaterial);
	});

	it("supports front-side opaque materials", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
			doubleSided: false,
			transparent: false,
		});
		const mesh = model.object.getObjectByProperty("isMesh", true) as Mesh;
		const material = mesh.material as MeshLambertMaterial;
		expect(material.side).toBe(FrontSide);
		expect(material.transparent).toBe(false);
	});

	it("applies offset, scale, and mirror in v1 transform order", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
			offset: [1, 2, 3],
			scale: 2,
			mirror: true,
		});
		const offsetGroup = model.object.children[0]!;
		expect(offsetGroup.position.toArray()).toEqual([1, 2, 3]);
		expect(model.object.scale.toArray()).toEqual([-2, 2, 2]);

		model.setMirror(false);
		expect(model.object.scale.toArray()).toEqual([2, 2, 2]);
		model.setScale(0.5);
		expect(model.object.scale.toArray()).toEqual([0.5, 0.5, 0.5]);
		model.setOffset([4, 5, 6]);
		expect(offsetGroup.position.toArray()).toEqual([4, 5, 6]);
		expect(() => model.setScale(0)).toThrow(RangeError);
	});

	it("updates frame/frame-count without rebuilding geometry or textures", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
			frames: 4,
			frame: 5,
		});
		expect(model.getFrames()).toBe(4);
		expect(model.getFrame()).toBe(1);

		const mesh = model.object.getObjectByProperty("isMesh", true) as Mesh;
		const geometry = mesh.geometry;
		const material = mesh.material as MeshLambertMaterial;
		const map = material.map;

		model.setFrames(3);
		expect(model.getFrames()).toBe(3);
		expect(model.getFrame()).toBe(1);
		model.setFrame(2);
		expect(model.getFrame()).toBe(2);
		model.setFrame(5);
		expect(model.getFrame()).toBe(2);
		expect(mesh.geometry).toBe(geometry);
		expect(material.map).toBe(map);
	});

	it("advances auto playback from renderer time", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
			frames: 4,
		});
		model.play(1); // 20 fps
		expect(model.isPlaying).toBe(true);
		model.updateAnimation(100); // 2 frames
		expect(model.getFrame()).toBe(2);
		model.updateAnimation(250); // 5 frames -> 1
		expect(model.getFrame()).toBe(1);
		model.pause();
		expect(model.isPlaying).toBe(false);
		model.updateAnimation(1000);
		expect(model.getFrame()).toBe(1);
		expect(() => model.play(0)).toThrow(RangeError);
	});

	it("rejects missing textures and failed texture loads cleanly", async () => {
		const scope = new Scope();
		const resources = new Resources(platform);
		await expect(
			Model.create({ textures: [], elements: [] }, { resources, scope }, {}),
		).resolves.toBeInstanceOf(Model);
		await scope.dispose();

		const scope2 = new Scope();
		const resources2 = new Resources(platform);
		await expect(
			Model.create(
				cubeSpec(),
				{ resources: resources2, scope: scope2 },
				{ textures: { stone: "missing-url" } },
			),
		).rejects.toThrow(/network not used/);
		await scope2.dispose();
	});

	it("loads/replaces textures from URLs and rejects unknown texture names", async () => {
		const urls = createUrlPlatform({ a: red, b: blue });
		const scope = new Scope();
		const resources = new Resources(urls);
		const model = await Model.create(
			cubeSpec(),
			{ resources, scope },
			{ textures: { stone: "a" }, srgb: true },
		);
		const mesh = model.object.getObjectByProperty("isMesh", true) as Mesh;
		let material = mesh.material as MeshLambertMaterial;
		expect(material.name).toBe("a");
		expect(model.getTextures()["stone"]?.source).toBe("a");

		await model.replaceTexture("stone", "b", { srgb: false });
		material = mesh.material as MeshLambertMaterial;
		expect(material.name).toBe("b");
		expect(material.map!.colorSpace).toBe("");
		expect(model.getTextures()["stone"]?.source).toBe("b");

		await expect(model.replaceTexture("missing", red)).rejects.toThrow(
			/not found/,
		);
		await expect(model.replaceTexture(5, red)).rejects.toThrow(/not found/);
		await model.dispose();
		await scope.dispose();
	});

	it("supersedes stale URL texture replacements", async () => {
		let releaseSlow: (() => void) | null = null;
		const slowImage = new Promise<RawImage>((resolve) => {
			releaseSlow = () => resolve(red);
		});
		const urls: Record<string, RawImage | Promise<RawImage>> = {
			initial: red,
			slow: slowImage,
			fast: blue,
		};
		const scope = new Scope();
		const resources = new Resources(createUrlPlatform(urls));
		const model = await Model.create(
			cubeSpec(),
			{ resources, scope },
			{ textures: { stone: "initial" } },
		);
		const slow = model.replaceTexture("stone", "slow");
		const fast = model.replaceTexture("stone", "fast");
		const slowOutcome = slow.then(
			() => null,
			(error: unknown) => error,
		);
		await fast;
		expect(isAbortError(await slowOutcome)).toBe(true);
		releaseSlow!();
		expect(model.getTextures()["stone"]?.source).toBe("fast");
		await model.dispose();
		await scope.dispose();
	});

	it("supports visibility and standalone positioning/rotation", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
		});
		model.setPosition([1, 2, 3]);
		model.setRotation([0.1, 0.2, 0.3]);
		expect(model.object.position.toArray()).toEqual([1, 2, 3]);
		expect(model.object.rotation.x).toBeCloseTo(0.1);
		model.setVisible(false);
		expect(model.object.visible).toBe(false);
		model.setVisible(true);
		expect(model.object.visible).toBe(true);
	});

	it("cleans up partial resources when creation fails mid-way", async () => {
		const urls = createUrlPlatform({ good: red, bad: blue });
		const scope = new Scope();
		const resources = new Resources(urls);
		const spec: ModelSpec = {
			textures: [
				{ name: "stone", url: "good", width: 16, height: 16 },
				{ name: "other", url: "missing", width: 16, height: 16 },
			],
			elements: cubeSpec().elements,
		};
		await expect(Model.create(spec, { resources, scope }, {})).rejects.toThrow(
			/missing/,
		);
		await scope.dispose();
	});

	it("disposes unused declared textures and exposes them via getTextures", async () => {
		const spec: ModelSpec = {
			textures: [
				{ name: "used", url: null, width: 16, height: 16 },
				{ name: "unused", url: "unused-url", width: 16, height: 16 },
			],
			elements: [
				{
					from: [0, 0, 0],
					to: [1, 1, 1],
					faces: {
						up: { texture: "used", uv: [0, 0, 16, 16], rotation: 0 },
					},
				},
			],
		};
		const urls = createUrlPlatform({ "unused-url": red });
		const scope = new Scope();
		const resources = new Resources(urls);
		const model = await Model.create(spec, { resources, scope }, {});
		expect(Object.keys(model.getTextures())).toEqual(["used", "unused"]);
		expect(model.getTextures()["unused"]?.texture).not.toBeNull();
		expect(model.textureNames).toEqual(["used", "unused"]);
		await model.dispose();
		await scope.dispose();
	});

	it("removes itself from its parent on dispose and calls requestRender", async () => {
		const { model, requestRender } = await createModel(cubeSpec(), {
			textures: { stone: red },
		});
		const parent = model.object.parent;
		void parent;
		// Attach to a parent to verify removal.
		const holder = new Mesh();
		holder.add(model.object);
		const spy = requestRender;
		const callsBefore = spy.mock.calls.length;
		await model.dispose();
		expect(model.object.parent).toBeNull();
		expect(spy.mock.calls.length).toBeGreaterThan(callsBefore);
		expect(model.disposed).toBe(true);
	});

	it("setShadowOptions updates all meshes", async () => {
		const { model } = await createModel(twoTextureSpec(), {
			textures: { a: red, b: red },
		});
		model.setShadowOptions(true, true);
		model.object.traverse((child) => {
			if (child instanceof Mesh) {
				expect(child.castShadow).toBe(true);
				expect(child.receiveShadow).toBe(true);
			}
		});
		model.setShadowOptions(false, false);
		model.object.traverse((child) => {
			if (child instanceof Mesh) {
				expect(child.castShadow).toBe(false);
				expect(child.receiveShadow).toBe(false);
			}
		});
	});

	it("getObjectBounds accounts for transforms and mirrors", async () => {
		const { model } = await createModel(cubeSpec(), {
			textures: { stone: red },
			mirror: true,
			offset: [1, 0, 0],
		});
		const bounds = model.bounds;
		// root scale(-1) * offset(+1) * geometry x[0..2] => world x[-3..-1]
		expect(bounds.min[0]).toBeCloseTo(-3);
		expect(bounds.max[0]).toBeCloseTo(-1);
	});
});
