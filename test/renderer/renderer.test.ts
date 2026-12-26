import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { createRawImage, type RawImage } from "../../src/core/image.js";
import type {
	ModelFace,
	ModelFaceUv,
	ModelSpec,
} from "../../src/model/spec.js";
import { NodePlatform } from "../../src/platform/node.js";
import {
	MantleRenderer,
	resolveRendererOptions,
	type RendererOptions,
} from "../../src/renderer/renderer.js";

function solidImage(
	width: number,
	height: number,
	rgba: readonly [number, number, number, number],
): RawImage {
	return createRawImage(width, height, rgba);
}

function cubeSpec(
	textureName = "tex",
	offset: [number, number, number] = [0, 0, 0],
): ModelSpec {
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
	const [ox, oy, oz] = offset;
	return {
		textures: [{ name: textureName, url: null, width: 16, height: 16 }],
		elements: [
			{
				from: [ox - 1, oy - 1, oz - 1],
				to: [ox + 1, oy + 1, oz + 1],
				faces,
			},
		],
	};
}

function twoPartSpec(): ModelSpec {
	const faces = (texture: string): Partial<Record<ModelFace, ModelFaceUv>> => {
		const result: Partial<Record<ModelFace, ModelFaceUv>> = {};
		for (const face of [
			"up",
			"down",
			"north",
			"south",
			"east",
			"west",
		] as const) {
			result[face] = { texture, uv: [0, 0, 16, 16], rotation: 0 };
		}
		return result;
	};
	return {
		textures: [{ name: "tex", url: null, width: 16, height: 16 }],
		elements: [
			{ from: [-2, -1, -1], to: [0, 1, 1], faces: faces("tex") },
			{ from: [1, -1, -1], to: [2, 1, 1], faces: faces("tex") },
		],
	};
}

const red = solidImage(16, 16, [255, 0, 0, 255]);
const blue = solidImage(16, 16, [0, 0, 255, 255]);

const baseOptions: RendererOptions = {
	platform: new NodePlatform(),
	mode: "demand",
	width: 64,
	height: 64,
	alpha: true,
	antialias: "none",
	lighting: "flat",
};

async function createRenderer(options: RendererOptions = {}) {
	const platform = new NodePlatform();
	const renderer = await MantleRenderer.create({
		...baseOptions,
		...options,
		platform,
	});
	return { renderer, platform };
}

function centerPixel(image: RawImage): [number, number, number, number] {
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

function opaqueCount(image: RawImage): number {
	let count = 0;
	for (let i = 3; i < image.data.length; i += 4) {
		if (image.data[i]! > 0) count++;
	}
	return count;
}

describe("resolveRendererOptions", () => {
	it("resolves defaults and validates values", () => {
		const resolved = resolveRendererOptions({});
		expect(resolved.mode).toBe("live");
		expect(resolved.width).toBe(512);
		expect(resolved.height).toBe(512);
		expect(resolved.fov).toBe(70);
		expect(resolved.cameraPosition).toEqual([0, 0, -40]);
		expect(resolved.cameraTarget).toEqual([0, 0, 0]);
		expect(resolved.antialias).toBe("none");
		expect(resolved.bloom).toBeNull();
		expect(resolved.shadows).toBe(false);
		expect(resolved.lighting).toBe("portrait");
		expect(resolved.ground).toBe(false);
		expect(resolved.maxPixelRatio).toBe(2);
		expect(resolved.maxFps).toBeNull();
		expect(resolveRendererOptions({ maxFps: 144 }).maxFps).toBe(144);
		expect(resolveRendererOptions({ maxFps: null }).maxFps).toBeNull();

		const options = resolveRendererOptions({
			width: 100,
			height: 50,
			mode: "demand",
			antialias: "fxaa",
			bloom: { strength: 2 },
			shadows: { type: "pcf" },
			ground: {},
			camera: { position: [1, 2, 3], target: [4, 5, 6], fov: 40 },
			maxPixelRatio: 4,
			lighting: "studio",
		});
		expect(options.width).toBe(100);
		expect(options.height).toBe(50);
		expect(options.mode).toBe("demand");
		expect(options.antialias).toBe("fxaa");
		expect(options.bloom).toEqual({
			strength: 2,
			radius: 0.5,
			threshold: 0.85,
		});
		expect(options.shadows).toEqual({
			type: "pcf",
			autoUpdate: true,
			mapSize: 1024,
		});
		expect(options.ground).toEqual({
			y: -15,
			size: 1000,
			opacity: 0.3,
			color: 0x000000,
		});
		expect(options.cameraPosition).toEqual([1, 2, 3]);
		expect(options.cameraTarget).toEqual([4, 5, 6]);
		expect(options.fov).toBe(40);
		expect(options.maxPixelRatio).toBe(4);

		expect(() => resolveRendererOptions({ width: 0 })).toThrow(RangeError);
		expect(() => resolveRendererOptions({ maxFps: 0 })).toThrow(RangeError);
		expect(() => resolveRendererOptions({ pixelRatio: -1 })).toThrow(
			RangeError,
		);
		expect(() => resolveRendererOptions({ fov: 180 })).toThrow(RangeError);
		expect(() => resolveRendererOptions({ near: 2, far: 1 })).toThrow(
			RangeError,
		);
	});
});

describe("MantleRenderer (Node WebGL2)", () => {
	it("renders a texture and captures a PNG", async () => {
		const { renderer, platform } = await createRenderer();
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		expect(model.object.parent).toBe(renderer.unsafe.scene);
		renderer.frame(model, { margin: 1, yaw: 0, pitch: 0 });

		const image = await renderer.capture({ width: 64, height: 64 });
		expect(image.mimeType).toBe("image/png");
		expect(image.width).toBe(64);
		expect(image.height).toBe(64);
		expect(image.bytes[0]).toBe(0x89);

		const decoded = await platform.decodeImage(image.bytes);
		expect(decoded.width).toBe(64);
		expect(decoded.height).toBe(64);
		const center = centerPixel(decoded);
		expect(center[3]).toBe(255);
		expect(center[0]).toBeGreaterThan(150);
		expect(center[1]).toBeLessThan(80);
		expect(center[2]).toBeLessThan(80);
		expect(decoded.data[3]).toBe(0); // transparent corner

		await renderer.dispose();
	});

	it("animates frame sheets in the shader for capture", async () => {
		const { renderer, platform } = await createRenderer();
		const sheet = createRawImage(16, 32);
		for (let y = 0; y < 32; y++) {
			for (let x = 0; x < 16; x++) {
				const i = (y * 16 + x) * 4;
				const top = y < 16;
				sheet.data[i] = top ? 255 : 0;
				sheet.data[i + 1] = 0;
				sheet.data[i + 2] = top ? 0 : 255;
				sheet.data[i + 3] = 255;
			}
		}

		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: sheet },
			frames: 2,
			frame: 0,
		});
		renderer.frame(model, { margin: 1 });
		const frame0 = await renderer.capture({ width: 32, height: 32 });
		const decoded0 = await platform.decodeImage(frame0.bytes);
		const center0 = centerPixel(decoded0);
		expect(center0[0]).toBeGreaterThan(150);
		expect(center0[2]).toBeLessThan(80);

		model.setFrame(1);
		const frame1 = await renderer.capture({ width: 32, height: 32 });
		const decoded1 = await platform.decodeImage(frame1.bytes);
		const center1 = centerPixel(decoded1);
		expect(center1[0]).toBeLessThan(80);
		expect(center1[2]).toBeGreaterThan(150);

		await renderer.dispose();
	});

	it("renders a player with transparent background", async () => {
		const { renderer, platform } = await createRenderer({
			lighting: "portrait",
		});
		const player = await renderer.addPlayer({
			skin: createRawImage(64, 32, [128, 128, 128, 255]),
			rotationY: 0,
		});
		renderer.frame(player, { margin: 1 });
		const image = await renderer.capture({ width: 96, height: 96 });
		const decoded = await platform.decodeImage(image.bytes);
		const center = centerPixel(decoded);
		expect(center[3]).toBeGreaterThan(0);
		const opaque = opaqueCount(decoded);
		expect(opaque).toBeGreaterThan(100);
		expect(opaque).toBeLessThan(96 * 96);
		expect(decoded.data[3]).toBe(0);
		expect(renderer.getPlayer()).toBe(player);
		expect(renderer.tryGetPlayer()).toBe(player);
		await renderer.removePlayer(player);
		expect(renderer.tryGetPlayer()).toBeNull();
		expect(() => renderer.getPlayer()).toThrow(/No player/);
		await renderer.dispose();
	});

	it("supports supersampling, sizing, formats, and encoding", async () => {
		const { renderer, platform } = await createRenderer();
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		renderer.frame(model, { margin: 1 });
		renderer.setSize(80, 40);
		expect(renderer.unsafe.camera.aspect).toBeCloseTo(2);
		expect(renderer.canvas.width).toBe(80);
		expect(renderer.canvas.height).toBe(40);

		const defaultSize = await renderer.capture();
		expect(defaultSize.width).toBe(80);
		expect(defaultSize.height).toBe(40);

		const ss = await renderer.capture({
			width: 32,
			height: 32,
			supersample: 2,
			format: "jpeg",
			quality: 0.8,
		});
		expect(ss.mimeType).toBe("image/jpeg");
		expect(ss.width).toBe(32);
		expect(ss.height).toBe(32);
		const decoded = await platform.decodeImage(ss.bytes);
		expect(decoded.width).toBe(32);
		expect(decoded.height).toBe(32);
		await renderer.dispose();
	});

	it("frames targets and restores camera state after a turntable", async () => {
		const { renderer, platform } = await createRenderer();
		const model = await renderer.createModel(twoPartSpec(), {
			textures: { tex: red },
		});
		const info = renderer.frame(model, { margin: 1, yaw: 0, pitch: 0 });
		expect(info.radius).toBeGreaterThan(0);
		const camera = renderer.unsafe.camera;
		expect(camera.position.z).toBeCloseTo(-info.distance);
		expect(camera.position.x).toBeCloseTo(0);

		renderer.setCameraView({
			position: [0, 0, -5],
			target: [0, 0, 0],
			fov: 60,
		});
		expect(camera.position.toArray()).toEqual([0, 0, -5]);
		expect(camera.fov).toBe(60);
		expect(() => renderer.setCameraView({ fov: 0 })).toThrow(RangeError);

		const beforePos = camera.position.clone();
		const beforeQuat = camera.quaternion.clone();
		const images = await renderer.captureTurntable(model, {
			views: 4,
			width: 32,
			height: 32,
			margin: 1,
		});
		expect(images).toHaveLength(4);
		for (const image of images) {
			expect(image.width).toBe(32);
			const decoded = await platform.decodeImage(image.bytes);
			expect(decoded.width).toBe(32);
		}
		const unique = new Set(images.map((image) => image.bytes.join(",")));
		expect(unique.size).toBeGreaterThan(1);
		expect(camera.position.distanceTo(beforePos)).toBeLessThan(1e-6);
		expect(camera.quaternion.angleTo(beforeQuat)).toBeLessThan(1e-6);
		await renderer.dispose();
	});

	it("composes turntable views into a sheet and supports multiple targets", async () => {
		const { renderer, platform } = await createRenderer();
		const model = await renderer.createModel(twoPartSpec(), {
			textures: { tex: red },
		});
		const images = await renderer.captureTurntable(model, {
			views: 4,
			width: 16,
			height: 16,
			sheet: { columns: 2 },
		});
		expect(images).toHaveLength(1);
		expect(images[0]!.width).toBe(32);
		expect(images[0]!.height).toBe(32);
		const decoded = await platform.decodeImage(images[0]!.bytes);
		expect(decoded.width).toBe(32);
		expect(decoded.height).toBe(32);

		const cloak = await renderer.createCloak({
			texture: createRawImage(22, 17, [255, 0, 0, 255]),
			frames: 1,
		});
		const elytra = await renderer.createElytra({
			texture: createRawImage(64, 32, [0, 0, 255, 255]),
			frames: 1,
		});
		cloak.setPosition([4, 0, 0]);
		elytra.setPosition([-4, 0, 0]);
		const info = renderer.frame([cloak, elytra], { margin: 1 });
		const singleBounds = cloak.bounds;
		expect(info.radius).toBeGreaterThan(
			Math.hypot(
				(singleBounds.max[0] - singleBounds.min[0]) / 2,
				(singleBounds.max[1] - singleBounds.min[1]) / 2,
				(singleBounds.max[2] - singleBounds.min[2]) / 2,
			),
		);
		const combined = await renderer.captureTurntable([cloak, elytra], {
			views: 2,
			width: 32,
			height: 32,
		});
		expect(combined).toHaveLength(2);
		await renderer.dispose();
	});

	it("creates standalone cloak/elytra and tracks cosmetics", async () => {
		const { renderer, platform } = await createRenderer();
		const cloak = await renderer.createCloak({
			texture: createRawImage(22, 17, [255, 0, 0, 255]),
			frames: 1,
		});
		const elytra = await renderer.createElytra({
			texture: createRawImage(64, 32, [0, 0, 255, 255]),
			frames: 1,
		});
		expect(cloak.object.parent).toBe(renderer.unsafe.scene);
		expect(elytra.object.parent).toBe(renderer.unsafe.scene);
		expect(cloak.bounds.max[0] - cloak.bounds.min[0]).toBeGreaterThan(0);
		expect(elytra.bounds.max[1] - elytra.bounds.min[1]).toBeGreaterThan(0);
		cloak.setPosition([1, 2, 3]);
		cloak.setScale(0.5);
		cloak.setRotation([0, 1, 0]);
		expect(cloak.object.position.toArray()).toEqual([1, 2, 3]);
		expect(cloak.object.scale.toArray()).toEqual([0.5, 0.5, 0.5]);
		elytra.play(1);
		elytra.setFrames(4);
		renderer.render(100);
		expect(elytra.getFrame()).toBe(2);

		const image = await renderer.capture({ width: 32, height: 32 });
		const decoded = await platform.decodeImage(image.bytes);
		expect(opaqueCount(decoded)).toBeGreaterThan(0);

		await renderer.dispose();
		expect(cloak.disposed).toBe(true);
		expect(elytra.disposed).toBe(true);
	});

	it("emits frame and afterRender events with milliseconds and manual time", async () => {
		const { renderer } = await createRenderer();
		const frames: Array<{ timeMs: number; deltaMs: number }> = [];
		const after: Array<{ timeMs: number; deltaMs: number }> = [];
		const offFrame = renderer.on("frame", (event) => frames.push(event));
		renderer.on("afterRender", (event) => after.push(event));

		renderer.render(1234);
		expect(renderer.getRenderTime()).toBe(1234);
		expect(frames).toHaveLength(1);
		expect(frames[0]).toEqual({ timeMs: 1234, deltaMs: 0 });
		expect(after).toEqual([{ timeMs: 1234, deltaMs: 0 }]);

		renderer.render(1266.5);
		expect(frames[1]?.timeMs).toBe(1266.5);
		expect(frames[1]?.deltaMs).toBeCloseTo(32.5);

		offFrame();
		renderer.render(1500);
		expect(frames).toHaveLength(2);

		let onceCalls = 0;
		renderer.once("frame", () => onceCalls++);
		renderer.render(1600);
		renderer.render(1700);
		expect(onceCalls).toBe(1);
		await renderer.dispose();
	});

	it("runs the live animation loop and stops on dispose", async () => {
		const { renderer } = await createRenderer({ mode: "live", maxFps: 30 });
		let frames = 0;
		renderer.on("frame", () => frames++);
		await new Promise<void>((resolve) => setTimeout(resolve, 90));
		renderer.stop();
		expect(frames).toBeGreaterThan(0);
		const count = frames;
		await new Promise<void>((resolve) => setTimeout(resolve, 50));
		expect(frames).toBe(count);
		await renderer.dispose();
	});

	it("calibrates lighting presets for physical lights and supports point decay/distance", async () => {
		const white = solidImage(16, 16, [255, 255, 255, 255]);
		for (const preset of ["flat", "portrait", "studio"] as const) {
			const { renderer, platform } = await createRenderer({
				lighting: preset,
				antialias: "none",
			});
			const model = await renderer.createModel(cubeSpec(), {
				textures: { tex: white },
			});
			renderer.frame(model, { margin: 1 });
			const image = await renderer.capture({ width: 24, height: 24 });
			const decoded = await platform.decodeImage(image.bytes);
			const center = centerPixel(decoded);
			expect(
				Math.min(center[0], center[1], center[2]),
				`preset ${preset}`,
			).toBeGreaterThan(180);
			await renderer.dispose();
		}

		const makeDecayRenderer = async (decay: number) => {
			const { renderer, platform } = await createRenderer({
				antialias: "none",
				lighting: {
					ambient: { intensity: 0 },
					lights: [
						{
							type: "point",
							intensity: Math.PI * 5,
							position: [0, 0, -10],
							attachTo: "scene",
							decay,
							distance: 0,
						},
					],
				},
			});
			const model = await renderer.createModel(cubeSpec(), {
				textures: { tex: white },
			});
			renderer.frame(model, { margin: 1 });
			const image = await renderer.capture({ width: 16, height: 16 });
			const center = centerPixel(await platform.decodeImage(image.bytes));
			await renderer.dispose();
			return center;
		};

		const noDecay = await makeDecayRenderer(0);
		const physicalDecay = await makeDecayRenderer(2);
		expect(noDecay[0]).toBeGreaterThan(200);
		expect(physicalDecay[0]).toBeLessThan(150);
	});

	it("supports composer FXAA/bloom and shadow/ground lighting paths", async () => {
		const { renderer: fxaaRenderer } = await createRenderer({
			antialias: "fxaa",
			bloom: { strength: 0.4, radius: 0.5, threshold: 0.8 },
		});
		const model = await fxaaRenderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		fxaaRenderer.frame(model, { margin: 1 });
		const fxaaImage = await fxaaRenderer.capture({ width: 32, height: 32 });
		expect(fxaaImage.bytes.length).toBeGreaterThan(0);
		await fxaaRenderer.dispose();

		const { renderer: shadowRenderer } = await createRenderer({
			shadows: true,
			ground: { y: -1.5, size: 10, opacity: 0.4 },
			lighting: {
				ambient: { intensity: 0.3 },
				lights: [
					{
						type: "directional",
						intensity: 1,
						position: [2, 4, 3],
						castShadow: true,
						shadow: {
							mapSize: 256,
							camera: { left: -5, right: 5, top: 5, bottom: -5 },
						},
					},
				],
			},
		});
		const shadowModel = await shadowRenderer.createModel(cubeSpec(), {
			textures: { tex: red },
			castShadow: true,
			receiveShadow: true,
		});
		shadowRenderer.frame(shadowModel, { margin: 1 });
		const shadowImage = await shadowRenderer.capture({ width: 32, height: 32 });
		expect(shadowImage.bytes.length).toBeGreaterThan(0);
		shadowRenderer.setGround(false);
		shadowRenderer.setLighting("portrait");
		const image2 = await shadowRenderer.capture({ width: 16, height: 16 });
		expect(image2.bytes.length).toBeGreaterThan(0);
		await shadowRenderer.dispose();
	});

	it("keeps multiple Node renderers/contexts independent", async () => {
		const { renderer: a, platform } = await createRenderer();
		const { renderer: b } = await createRenderer();
		const modelA = await a.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		const modelB = await b.createModel(cubeSpec(), {
			textures: { tex: blue },
		});
		a.frame(modelA, { margin: 1 });
		b.frame(modelB, { margin: 1 });

		const imageA1 = await a.capture({ width: 16, height: 16 });
		const imageB = await b.capture({ width: 16, height: 16 });
		const imageA2 = await a.capture({ width: 16, height: 16 });

		const decodedA = await platform.decodeImage(imageA1.bytes);
		const decodedB = await platform.decodeImage(imageB.bytes);
		const decodedA2 = await platform.decodeImage(imageA2.bytes);
		expect(centerPixel(decodedA)[0]).toBeGreaterThan(150);
		expect(centerPixel(decodedB)[2]).toBeGreaterThan(150);
		expect(centerPixel(decodedA2)[0]).toBeGreaterThan(150);

		await a.dispose();
		await b.dispose();
	});

	it("cleans up idempotently and rejects work after disposal", async () => {
		const { renderer } = await createRenderer();
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		const p1 = renderer.dispose();
		const p2 = renderer.dispose();
		expect(p2).toBe(p1);
		await p1;
		expect(renderer.disposed).toBe(true);
		expect(model.disposed).toBe(true);
		expect(() => renderer.setSize(10, 10)).toThrow(/disposed/);
		await expect(renderer.createModel(cubeSpec())).rejects.toThrow(/disposed/);
		await expect(renderer.addPlayer()).rejects.toThrow(/disposed/);
		await expect(renderer.capture()).rejects.toThrow(/disposed/);
		// Idempotent second call.
		await expect(renderer.dispose()).resolves.toBeUndefined();
		// Requests after disposal are ignored.
		expect(() => renderer.requestRender()).not.toThrow();
	});

	it("auto-detects NodePlatform and rejects unsupported controls in Node", async () => {
		const auto = await MantleRenderer.create({
			mode: "demand",
			width: 16,
			height: 16,
			lighting: "flat",
			antialias: "none",
		});
		expect(auto.canvas.width).toBe(16);
		const image = await auto.capture({ width: 8, height: 8 });
		expect(image.width).toBe(8);
		await auto.dispose();

		await expect(
			MantleRenderer.create({
				...baseOptions,
				platform: new NodePlatform(),
				controls: true,
			}),
		).rejects.toThrow(/OrbitControls/);
	});

	it("covers MSAA direct capture, SSAA path, and graphics context attributes", async () => {
		const { renderer: msaa } = await createRenderer({ antialias: "msaa" });
		const model = await msaa.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		msaa.frame(model, { margin: 1 });
		const msaaImage = await msaa.capture({ width: 24, height: 24 });
		expect(msaaImage.bytes.length).toBeGreaterThan(0);
		await msaa.dispose();

		const { renderer: ssaa } = await createRenderer({
			ssaa: true,
			antialias: "fxaa",
		});
		const model2 = await ssaa.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		ssaa.frame(model2, { margin: 1 });
		const ssaaImage = await ssaa.capture({ width: 24, height: 24 });
		expect(ssaaImage.width).toBe(24);
		await ssaa.dispose();
	});

	it("covers turntable options, camera restoration control, and validation", async () => {
		const { renderer } = await createRenderer();
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		renderer.frame(model, { margin: 1 });
		const camera = renderer.unsafe.camera;
		const start = camera.position.clone();

		await expect(
			renderer.captureTurntable(model, { views: 0 }),
		).rejects.toThrow(RangeError);
		await expect(
			renderer.captureTurntable(model, { views: 1.5 }),
		).rejects.toThrow(RangeError);

		const images = await renderer.captureTurntable(model, {
			views: 3,
			width: 16,
			height: 16,
			clockwise: true,
			angleOffset: 0.5,
			incline: 0.4,
			fov: 50,
			margin: 1,
			restoreCamera: false,
		});
		expect(images).toHaveLength(3);
		expect(camera.fov).toBe(50);
		expect(camera.position.distanceTo(start)).toBeGreaterThan(0.01);

		const frameInfo = renderer.frame(model, {
			fov: 45,
			yaw: 0.3,
			pitch: 0.2,
			distance: 7,
			margin: 1,
		});
		expect(frameInfo.distance).toBe(7);
		expect(camera.fov).toBe(45);
		expect(
			camera.position.distanceTo(new Vector3(...frameInfo.center)),
		).toBeCloseTo(7);

		const emptyInfo = renderer.frame([], { margin: 1 });
		expect(emptyInfo.radius).toBe(0);
		expect(emptyInfo.distance).toBe(10);
		await renderer.dispose();
	});

	it("supports lighting presets, runtime changes, resize events, removeModel, and failure paths", async () => {
		const { renderer } = await createRenderer({ lighting: "none" });
		const model = await renderer.createModel(cubeSpec(), {
			textures: { tex: red },
		});
		renderer.frame(model, { margin: 1 });
		renderer.setLighting("studio");
		expect(
			(await renderer.capture({ width: 16, height: 16 })).bytes.length,
		).toBeGreaterThan(0);
		renderer.setLighting({ ambient: { intensity: 1 }, lights: [] });

		let resized = 0;
		renderer.on("resize", () => resized++);
		renderer.setSize(48, 48);
		renderer.setSize(48, 48);
		expect(resized).toBe(1);

		expect(renderer.models.has(model)).toBe(true);
		await renderer.removeModel(model);
		expect(renderer.models.has(model)).toBe(false);
		expect(model.disposed).toBe(true);

		await expect(
			renderer.capture({ width: 1_000_000, height: 1 }),
		).rejects.toThrow(RangeError);
		await expect(
			renderer.capture({ width: 8, height: 8, supersample: 0 }),
		).rejects.toThrow(RangeError);
		await expect(
			renderer.createTexture("./definitely-missing.png"),
		).rejects.toThrow();
		await renderer.dispose();
	});

	it("roundtrips createTexture for custom Three work", async () => {
		const { renderer } = await createRenderer();
		const texture = await renderer.createTexture(red, { srgb: true });
		expect(texture).toBeInstanceOf(Object);
		texture.dispose();
		await renderer.dispose();
	});
});
