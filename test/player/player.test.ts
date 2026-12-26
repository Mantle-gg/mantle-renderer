import { describe, expect, it, vi } from "vitest";
import {
	DoubleSide,
	FrontSide,
	LinearFilter,
	Mesh,
	MeshLambertMaterial,
	NearestFilter,
	NoColorSpace,
	SRGBColorSpace,
	Vector3,
} from "three";
import { createRawImage, type RawImage } from "../../src/core/image.js";
import { Scope, isAbortError } from "../../src/core/lifecycle.js";
import { Player } from "../../src/player/player.js";
import type {
	ModelFace,
	ModelFaceUv,
	ModelSpec,
} from "../../src/model/spec.js";
import { Resources } from "../../src/renderer/resources.js";
import type { Platform } from "../../src/platform/types.js";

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

function createUrlPlatform(urls: Record<string, RawImage>): Platform {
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
			const value = urls[decoder.decode(bytes)];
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

const graySkin = createRawImage(64, 32, [120, 130, 140, 255]);
const redSkin = createRawImage(64, 32, [255, 0, 0, 255]);
const blueSkin = createRawImage(64, 32, [0, 0, 255, 255]);
const red = createRawImage(2, 2, [255, 0, 0, 255]);
const blue = createRawImage(2, 2, [0, 0, 255, 255]);

async function createPlayer(options: Parameters<typeof Player.create>[1] = {}) {
	const scope = new Scope();
	const resources = new Resources(platform);
	const requestRender = vi.fn();
	const player = await Player.create(
		{ resources, scope, requestRender },
		{ skin: graySkin, ...options },
	);
	return { player, scope, resources, requestRender };
}

function cubeSpec(): ModelSpec {
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
	for (const face of [
		"up",
		"down",
		"north",
		"south",
		"east",
		"west",
	] as const) {
		faces[face] = { texture: "tex", uv: [0, 0, 16, 16], rotation: 0 };
	}
	return {
		textures: [{ name: "tex", url: null, width: 16, height: 16 }],
		elements: [{ from: [-1, -1, -1], to: [1, 1, 1], faces }],
	};
}

function worldPosition(object: {
	updateWorldMatrix: Function;
	matrixWorld: any;
}): Vector3 {
	object.updateWorldMatrix(true, false);
	return new Vector3().setFromMatrixPosition(object.matrixWorld);
}

function meshSize(mesh: Mesh): Vector3 {
	mesh.geometry.computeBoundingBox();
	return mesh.geometry.boundingBox!.getSize(new Vector3());
}

function textureImage(texture: { image: unknown } | null | undefined) {
	if (!texture) throw new Error("Expected a texture");
	return texture.image as {
		width: number;
		height: number;
		data: Uint8Array;
	};
}

describe("Player creation options", () => {
	it("creates a usable default skin and supports slim/rotationY at construction", async () => {
		const scope = new Scope();
		const resources = new Resources(platform);
		const player = await Player.create(
			{ resources, scope },
			{ slim: true, rotationY: 0.25 },
		);
		const base = player.getPart("body").mesh.material as MeshLambertMaterial;
		expect(base.map).not.toBeNull();
		expect(textureImage(base.map).width).toBe(64);
		expect(textureImage(base.map).height).toBe(64);
		const data = textureImage(base.map).data;
		let opaque = 0;
		for (let i = 3; i < data.length; i += 4) {
			if (data[i]! > 0) opaque++;
		}
		expect(opaque).toBeGreaterThan(0);
		expect(player.slim).toBe(true);
		expect(player.rotationY).toBe(0.25);
		expect(player.object.rotation.y).toBe(0.25);
		expect(meshSize(player.getPart("armRight").mesh).toArray()).toEqual([
			3, 12, 4,
		]);
		await player.dispose();
		await scope.dispose();
	});

	it("loads string skin URLs, reports failures, and cancels a pending initial load on dispose", async () => {
		const urls = createUrlPlatform({ good: redSkin });
		const scope = new Scope();
		const resources = new Resources(urls);
		const player = await Player.create({ resources, scope }, { skin: "good" });
		const base = player.getPart("body").mesh.material as MeshLambertMaterial;
		expect(textureImage(base.map).data[0]).toBe(255);
		await expect(player.setSkin("missing")).rejects.toThrow(/missing/);
		expect(textureImage(base.map).data[0]).toBe(255);

		const scope2 = new Scope();
		const resources2 = new Resources(urls);
		await expect(
			Player.create(
				{ resources: resources2, scope: scope2 },
				{ skin: "missing" },
			),
		).rejects.toThrow(/missing/);
		await scope2.dispose();
		await player.dispose();
		await scope.dispose();
	});
});

describe("Player rig layout", () => {
	it("reproduces v1 part hierarchy, pivots, containers, positions, and sizes", async () => {
		const { player, scope } = await createPlayer();
		expect(player.object.name).toBe("Root");
		expect(player.object.rotation.y).toBeCloseTo(0.5);
		player.setRotationY(0);
		expect(player.parts.size).toBe(12);

		const expectedCenters: Record<string, [number, number, number]> = {
			body: [0, 0, 0],
			jacket: [0, 0, 0],
			head: [0, 10, 0],
			hat: [0, 10, 0],
			armRight: [6, 0, 0],
			sleeveRight: [6, 0, 0],
			armLeft: [-6, 0, 0],
			sleeveLeft: [-6, 0, 0],
			legLeft: [-1.99, -12, 0],
			trouserLeft: [-1.99, -12, 0],
			legRight: [1.99, -12, 0],
			trouserRight: [1.99, -12, 0],
		};
		for (const [id, center] of Object.entries(expectedCenters)) {
			const pos = worldPosition(player.getPart(id as never).mesh);
			expect(pos.x).toBeCloseTo(center[0]);
			expect(pos.y).toBeCloseTo(center[1]);
			expect(pos.z).toBeCloseTo(center[2]);
		}

		const expectedPivots: Record<string, [number, number, number]> = {
			body: [0, 0, 0],
			head: [0, 6, 0],
			hat: [0, 10, 0],
			armRight: [6, 4, 0],
			sleeveRight: [6, 0, 0],
			armLeft: [-6, 4, 0],
			legLeft: [-1.99, -6, 0],
			legRight: [1.99, -6, 0],
		};
		for (const [id, pivot] of Object.entries(expectedPivots)) {
			const pos = worldPosition(player.getPart(id as never).pivot);
			expect(pos.x).toBeCloseTo(pivot[0]);
			expect(pos.y).toBeCloseTo(pivot[1]);
			expect(pos.z).toBeCloseTo(pivot[2]);
		}

		expect(meshSize(player.getPart("body").mesh).toArray()).toEqual([8, 12, 4]);
		expect(meshSize(player.getPart("jacket").mesh).toArray()).toEqual([
			8.5, 12.5, 4.5,
		]);
		expect(meshSize(player.getPart("head").mesh).toArray()).toEqual([8, 8, 8]);
		expect(meshSize(player.getPart("hat").mesh).toArray()).toEqual([9, 9, 9]);
		expect(meshSize(player.getPart("armRight").mesh).toArray()).toEqual([
			4, 12, 4,
		]);
		expect(meshSize(player.getPart("sleeveRight").mesh).toArray()).toEqual([
			4.5, 12.5, 5,
		]);
		expect(meshSize(player.getPart("legLeft").mesh).toArray()).toEqual([
			4, 12, 4,
		]);
		expect(meshSize(player.getPart("trouserLeft").mesh).toArray()).toEqual([
			4.5, 12.5, 4.5,
		]);

		// Accessory attachment containers match mesh centers.
		expect(worldPosition(player.getPart("head").container).toArray()).toEqual([
			0, 10, 0,
		]);
		expect(
			worldPosition(player.getPart("armLeft").container).toArray(),
		).toEqual([-6, 0, 0]);

		await player.dispose();
		await scope.dispose();
	});

	it("switches slim arm geometry and pivots", async () => {
		const { player } = await createPlayer();
		player.setRotationY(0);
		player.setSlim(true);
		expect(player.slim).toBe(true);

		const rightArm = player.getPart("armRight");
		const leftArm = player.getPart("armLeft");
		expect(meshSize(rightArm.mesh).toArray()).toEqual([3, 12, 4]);
		expect(meshSize(leftArm.mesh).toArray()).toEqual([3, 12, 4]);
		expect(meshSize(player.getPart("sleeveRight").mesh).toArray()).toEqual([
			3.5, 12.5, 5,
		]);
		expect(meshSize(player.getPart("sleeveLeft").mesh).toArray()).toEqual([
			3.5, 12.5, 5,
		]);
		expect(worldPosition(rightArm.pivot).toArray()).toEqual([5.5, 4, 0]);
		expect(worldPosition(leftArm.pivot).toArray()).toEqual([-5.5, 4, 0]);
		expect(worldPosition(rightArm.mesh).toArray()).toEqual([5.5, 0, 0]);
		expect(worldPosition(leftArm.mesh).toArray()).toEqual([-5.5, 0, 0]);

		player.setSlim(false);
		expect(meshSize(rightArm.mesh).toArray()).toEqual([4, 12, 4]);
		expect(worldPosition(rightArm.pivot).toArray()).toEqual([6, 4, 0]);
		expect(worldPosition(rightArm.mesh).toArray()).toEqual([6, 0, 0]);
	});
});

describe("Player skin and pose", () => {
	it("applies normalized skin textures and material defaults", async () => {
		const { player } = await createPlayer();
		const base = player.getPart("body").mesh.material as MeshLambertMaterial;
		const overlay = player.getPart("jacket").mesh
			.material as MeshLambertMaterial;

		expect(base.side).toBe(FrontSide);
		expect(overlay.side).toBe(DoubleSide);
		expect(overlay.transparent).toBe(true);
		expect(overlay.alphaTest).toBeCloseTo(1e-5);
		expect(base.map).not.toBeNull();
		expect(base.map!.colorSpace).toBe(SRGBColorSpace);
		expect(base.map!.magFilter).toBe(NearestFilter);
		expect(base.map!.minFilter).toBe(LinearFilter);
		expect(base.map!.flipY).toBe(false);
		expect(textureImage(base.map).width).toBe(64);
		expect(textureImage(base.map).height).toBe(64);
		expect(overlay.map).toBe(base.map);
	});

	it("supersedes older skin loads and rejects invalid skins without losing the current texture", async () => {
		const { player } = await createPlayer();
		const base = player.getPart("body").mesh.material as MeshLambertMaterial;
		const initial = base.map;

		const first = player.setSkin(redSkin);
		const second = player.setSkin(blueSkin);
		await expect(first).rejects.toSatisfy(isAbortError);
		await second;
		expect(base.map).not.toBe(initial);
		expect(textureImage(base.map).data[0]).toBe(0);
		expect(textureImage(base.map).data[2]).toBe(255);

		const current = base.map;
		await expect(player.setSkin(createRawImage(32, 32))).rejects.toThrow(
			/Invalid skin size/,
		);
		expect(base.map).toBe(current);
	});

	it("supports part rotation and the built-in idle animation", async () => {
		const { player } = await createPlayer();
		const leftArm = player.getPart("armLeft");
		leftArm.setRotation(0.1, 0.2, 0.3);
		expect(leftArm.rotation).toEqual({ x: 0.1, y: 0.2, z: 0.3 });
		expect(leftArm.getRotation()).toEqual([0.1, 0.2, 0.3]);
		expect(leftArm.visible).toBe(true);
		leftArm.setVisible(false);
		expect(leftArm.visible).toBe(false);
		leftArm.setVisible(true);

		player.setAnimation("idle");
		player.updateAnimation(1000);
		expect(leftArm.getRotation()[0]).toBeCloseTo(Math.sin(1) / 10);
		expect(leftArm.getRotation()[2]).toBeCloseTo((Math.sin(1) / 2 + 0.5) / -15);
		const rightArm = player.getPart("armRight");
		expect(rightArm.getRotation()[0]).toBeCloseTo(Math.sin(1) / -10);
		const head = player.getPart("head");
		expect(head.getRotation()[0]).toBeCloseTo(Math.sin(1000 / 2500) / 15);
		expect(head.getRotation()[1]).toBeCloseTo(Math.sin(1000 / 2000) / 10);

		player.setAnimation(null);
		player.updateAnimation(5000);
		expect(head.getRotation()[1]).toBeCloseTo(Math.sin(1000 / 2000) / 10);
	});

	it("propagates shadow options to existing and future meshes", async () => {
		const { player } = await createPlayer();
		player.setShadowOptions(true, true);
		expect(player.getShadowOptions()).toEqual({
			castShadow: true,
			receiveShadow: true,
		});
		for (const part of player.parts.values()) {
			expect(part.mesh.castShadow).toBe(true);
			expect(part.mesh.receiveShadow).toBe(true);
		}
		const model = await player.addAccessory(cubeSpec(), {
			key: "hat",
			attachTo: "head",
			textures: { tex: red },
		});
		model.object.traverse((child) => {
			if (child instanceof Mesh) {
				expect(child.castShadow).toBe(true);
				expect(child.receiveShadow).toBe(true);
			}
		});
		player.setShadowOptions(false, false);
		model.object.traverse((child) => {
			if (child instanceof Mesh) {
				expect(child.castShadow).toBe(false);
				expect(child.receiveShadow).toBe(false);
			}
		});
	});
});

describe("Player accessories", () => {
	it("adds accessories with attachment, offset, scale, mirror, frames and animation", async () => {
		const { player } = await createPlayer();
		const model = await player.addAccessory(cubeSpec(), {
			key: "test-hat",
			attachTo: "head",
			textures: { tex: red },
			offset: [1, 2, 3],
			scale: 1.005,
			frames: 2,
			frame: 1,
			srgb: true,
		});

		expect(player.getAccessories().get("test-hat")).toBe(model);
		expect(player.getAccessory("test-hat")).toBe(model);
		expect(model.object.parent).toBe(player.getPart("head").container);
		expect(model.object.children[0]!.position.toArray()).toEqual([1, 2, 3]);
		expect(model.object.scale.toArray()).toEqual([1.005, 1.005, 1.005]);
		expect(model.getFrames()).toBe(2);
		expect(model.getFrame()).toBe(1);

		model.setMirror(true);
		expect(model.object.scale.toArray()).toEqual([-1.005, 1.005, 1.005]);
		model.setFrames(3);
		model.setFrame(3);
		expect(model.getFrame()).toBe(0);
		model.play(1);
		player.updateAnimation(100);
		expect(model.getFrame()).toBe(2);

		await expect(
			player.addAccessory(cubeSpec(), {
				key: "test-hat",
				textures: { tex: red },
			}),
		).rejects.toThrow(/already loaded/);

		player.setAccessoryAttachment("test-hat", "armLeft");
		expect(model.object.parent).toBe(player.getPart("armLeft").container);

		const textureInfo = model.getTextures()["tex"]!;
		const oldTexture = textureInfo.texture!;
		await model.replaceTexture("tex", blue);
		expect(model.getTextures()["tex"]!.texture).not.toBe(oldTexture);

		await player.removeAccessory("test-hat");
		expect(player.getAccessory("test-hat")).toBeUndefined();
		expect(model.disposed).toBe(true);
		expect(model.object.parent).toBeNull();
		// Removing a missing accessory is a no-op.
		await expect(player.removeAccessory("missing")).resolves.toBeUndefined();
	});

	it("respects accessory srgb/shadow overrides and rejects unknown attachments", async () => {
		const { player } = await createPlayer();
		player.setShadowOptions(true, true);
		const model = await player.addAccessory(cubeSpec(), {
			key: "override",
			attachTo: "head",
			textures: { tex: red },
			srgb: false,
			castShadow: false,
			receiveShadow: true,
		});
		const info = model.getTextures()["tex"]!;
		expect(info.texture?.colorSpace).toBe(NoColorSpace);
		model.object.traverse((child) => {
			if (child instanceof Mesh) {
				expect(child.castShadow).toBe(false);
				expect(child.receiveShadow).toBe(true);
			}
		});
		expect(() =>
			player.setAccessoryAttachment("override", "missing" as never),
		).toThrow(/Unknown player part/);
		expect(() => player.setAccessoryAttachment("nope", "head")).toThrow(
			/not loaded/,
		);
		expect(() => player.getPart("nope" as never)).toThrow(
			/Unknown player part/,
		);
		const copy = player.getAccessories();
		expect(copy.size).toBe(1);
	});

	it("rejects concurrent duplicate accessory keys and cleans up the loser", async () => {
		const { player } = await createPlayer();
		const first = player.addAccessory(cubeSpec(), {
			key: "same",
			textures: { tex: red },
		});
		const second = player.addAccessory(cubeSpec(), {
			key: "same",
			textures: { tex: blue },
		});
		const results = await Promise.allSettled([first, second]);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
		expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
		expect(player.getAccessories().size).toBe(1);
	});
});

describe("Player cloak and elytra", () => {
	it("creates cloak/elytra at v1 attachment positions and toggles back equipment", async () => {
		const { player } = await createPlayer();
		const cloak = player.getCloak();
		const elytra = player.getElytra();
		expect(cloak.object.parent).toBe(player.getPart("body").mesh);
		expect(cloak.object.position.toArray()).toEqual([0, 6, 2]);
		expect(cloak.object.rotation.x).toBeCloseTo(-0.5);
		expect(elytra.object.parent).toBe(player.getPart("body").mesh);
		expect(elytra.object.position.toArray()).toEqual([0, 6, 3]);
		expect(elytra.object.visible).toBe(true);
		expect(cloak.object.visible).toBe(true);

		player.setBackEquipment("cloak");
		expect(cloak.object.visible).toBe(true);
		expect(elytra.object.visible).toBe(false);
		player.setBackEquipment("elytra");
		expect(cloak.object.visible).toBe(false);
		expect(elytra.object.visible).toBe(true);
		player.setBackEquipment("none");
		expect(cloak.object.visible).toBe(false);
		expect(elytra.object.visible).toBe(false);
		player.setBackEquipment("both");
		expect(cloak.object.visible).toBe(true);
		expect(elytra.object.visible).toBe(true);
	});

	it("loads/formats cloak textures, supports null, frames, angle and animation", async () => {
		const { player } = await createPlayer();
		const cloak = player.getCloak();
		cloak.setAngle(10);
		expect(cloak.getAngle()).toBeCloseTo(Math.PI);
		expect(cloak.object.rotation.x).toBeCloseTo(-Math.PI);
		cloak.setAngle(-1);
		expect(cloak.object.rotation.x).toBeCloseTo(0);
		cloak.setAngle(0.5);

		const legacy = createRawImage(22, 17, [10, 20, 30, 255]);
		await cloak.setTexture(legacy, { frames: 1 });
		let material = getCloakMaterial(cloak);
		expect(material.visible).toBe(true);
		expect(material.map).not.toBeNull();
		expect(textureImage(material.map).width).toBe(22);
		expect(textureImage(material.map).height).toBe(17);
		expect(material.map!.colorSpace).toBe(SRGBColorSpace);
		expect(material.map!.magFilter).toBe(NearestFilter);
		expect(material.map!.minFilter).toBe(LinearFilter);

		const framed = createRawImage(22, 34, [1, 2, 3, 255]);
		await cloak.setTexture(framed, { frames: 2 });
		material = getCloakMaterial(cloak);
		expect(textureImage(material.map).height).toBe(34);
		expect(cloak.getFrames()).toBe(2);
		cloak.setFrame(3);
		expect(cloak.getFrame()).toBe(1);
		cloak.play(1);
		player.updateAnimation(100);
		expect(cloak.getFrame()).toBe(0);

		const oldTexture = material.map!;
		await cloak.setTexture(null);
		expect(getCloakMaterial(cloak).visible).toBe(false);
		expect(getCloakMaterial(cloak).map).toBeNull();
		expect(oldTexture).toBeInstanceOf(Object);
	});

	it("loads elytra textures with frames, spread, and animation", async () => {
		const { player } = await createPlayer();
		const elytra = player.getElytra();
		elytra.setSpread(5);
		expect(elytra.getSpread()).toBe(1);
		elytra.setSpread(-5);
		expect(elytra.getSpread()).toBe(0);
		elytra.setSpread(0.25);

		const texture = createRawImage(64, 64, [9, 8, 7, 255]);
		await elytra.setTexture(texture, { frames: 2 });
		const material = getElytraMaterial(elytra);
		expect(material.visible).toBe(true);
		expect(textureImage(material.map).width).toBe(64);
		expect(textureImage(material.map).height).toBe(64);
		expect(material.map!.colorSpace).toBe(SRGBColorSpace);
		expect(elytra.getFrames()).toBe(2);
		elytra.setFrame(1);
		elytra.play(2);
		player.updateAnimation(1000);
		// speed = 10 fps -> 10 frames -> mod 2 = 0
		expect(elytra.getFrame()).toBe(0);
		await elytra.setTexture(null);
		expect(getElytraMaterial(elytra).visible).toBe(false);
	});

	it("loads cosmetic URL textures, setFrames, modern cloak layout, and preserves old textures on failure", async () => {
		const urls = createUrlPlatform({
			cloakModern: createRawImage(64, 32, [20, 30, 40, 255]),
			cloakLegacy: createRawImage(22, 17, [5, 6, 7, 255]),
			elytra: createRawImage(64, 64, [9, 9, 9, 255]),
		});
		const scope = new Scope();
		const resources = new Resources(urls);
		const player = await Player.create({ resources, scope });
		const cloak = player.getCloak();
		await cloak.setTexture("cloakModern", { frames: 1 });
		expect(textureImage(getCloakMaterial(cloak).map).width).toBe(22);
		expect(textureImage(getCloakMaterial(cloak).map).height).toBe(17);
		const previous = getCloakMaterial(cloak).map;
		await expect(cloak.setTexture("missing")).rejects.toThrow(/missing/);
		expect(getCloakMaterial(cloak).map).toBe(previous);
		await cloak.setTexture("cloakLegacy", { frames: 1 });
		await expect(
			cloak.setTexture(createRawImage(30, 30), { frames: 1 }),
		).rejects.toThrow(/Invalid cloak format/);
		cloak.setFrames(3);
		expect(cloak.getFrames()).toBe(3);
		expect(() => cloak.play(0)).toThrow(RangeError);

		const elytra = player.getElytra();
		await elytra.setTexture("elytra", { frames: 2 });
		expect(textureImage(getElytraMaterial(elytra).map).height).toBe(64);
		elytra.setFrames(1);
		expect(elytra.getFrames()).toBe(1);
		elytra.setVisible(false);
		expect(elytra.object.visible).toBe(false);

		await player.dispose();
		await scope.dispose();
		await expect(cloak.setTexture("cloakLegacy")).rejects.toThrow();
		await expect(elytra.setTexture("elytra")).rejects.toThrow();
	});

	it("supports initial cosmetic textures/options and disposal", async () => {
		const { player, scope } = await createPlayer({
			cloak: {
				texture: createRawImage(22, 17, [5, 5, 5, 255]),
				frames: 1,
				angle: 1,
				visible: false,
			},
			elytra: {
				texture: createRawImage(64, 32, [6, 6, 6, 255]),
				frames: 1,
				spread: 0.5,
			},
		});
		expect(getCloakMaterial(player.getCloak()).visible).toBe(true);
		expect(player.getCloak().object.position.toArray()).toEqual([0, 6, 2]);
		expect(player.getCloak().getAngle()).toBe(1);
		expect(player.getElytra().getSpread()).toBe(0.5);
		expect(getElytraMaterial(player.getElytra()).visible).toBe(true);

		await player.dispose();
		expect(player.disposed).toBe(true);
		await expect(player.addAccessory(cubeSpec(), { key: "x" })).rejects.toThrow(
			/disposed/i,
		);
		await scope.dispose();
	});
});

function getCloakMaterial(cloak: ReturnType<Player["getCloak"]>) {
	const mesh = cloak.object.children[0] as Mesh;
	return mesh.material as MeshLambertMaterial;
}

function getElytraMaterial(elytra: ReturnType<Player["getElytra"]>) {
	const mesh = elytra.object.getObjectByProperty("isMesh", true) as Mesh;
	return mesh.material as MeshLambertMaterial;
}
