import {
	AmbientLight,
	BasicShadowMap,
	DirectionalLight,
	Mesh,
	PCFShadowMap,
	PCFSoftShadowMap,
	PerspectiveCamera,
	PlaneGeometry,
	PointLight,
	Scene,
	ShadowMaterial,
	Vector3,
	WebGLRenderer,
	type ColorRepresentation,
	type Light,
	type ShadowMapType,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { composeImages, type RawImage } from "../core/image.js";
import { Scope, createAbortError, type Disposable } from "../core/lifecycle.js";
import { Model, type ModelOptions } from "../model/model.js";
import type { Bounds3, ModelSpec, Vec3 } from "../model/spec.js";
import { BrowserPlatform } from "../platform/browser.js";
import {
	getPlatform,
	type CanvasLike,
	type Platform,
	type RenderSurface,
} from "../platform/types.js";
import {
	Cloak,
	Elytra,
	Player,
	type CloakOptions,
	type ElytraOptions,
	type PlayerOptions,
} from "../player/player.js";
import {
	FramePipeline,
	usesContextMsaa,
	type AntialiasMode,
	type PipelineOptions,
	type ResolvedBloomOptions,
} from "./pipeline.js";
import {
	Resources,
	type TextureOptions,
	type TextureSource,
} from "./resources.js";

export type RenderMode = "live" | "demand";

export interface BloomOptions {
	readonly strength?: number;
	readonly radius?: number;
	readonly threshold?: number;
}

export interface ShadowOptions {
	readonly type?: "basic" | "pcf" | "pcf-soft";
	readonly autoUpdate?: boolean;
	readonly mapSize?: number;
}

export interface ResolvedShadowOptions {
	readonly type: "basic" | "pcf" | "pcf-soft";
	readonly autoUpdate: boolean;
	readonly mapSize: number;
}

export interface AmbientOptions {
	readonly color?: ColorRepresentation;
	readonly intensity?: number;
}

export interface LightingLightOptions {
	readonly type: "ambient" | "point" | "directional";
	readonly color?: ColorRepresentation;
	readonly intensity?: number;
	readonly position?: Vec3;
	readonly attachTo?: "camera" | "scene";
	/** PointLight falloff exponent. Set to 0 for v1-style non-attenuating camera lights. */
	readonly decay?: number;
	/** PointLight cutoff distance (0 means unlimited). */
	readonly distance?: number;
	readonly castShadow?: boolean;
	readonly target?: Vec3;
	readonly shadow?: {
		readonly mapSize?: number;
		readonly bias?: number;
		readonly radius?: number;
		readonly camera?: {
			readonly left?: number;
			readonly right?: number;
			readonly top?: number;
			readonly bottom?: number;
			readonly near?: number;
			readonly far?: number;
		};
	};
}

export interface LightingOptions {
	readonly ambient?: AmbientOptions;
	readonly lights?: readonly LightingLightOptions[];
}

export type LightingPreset = "none" | "flat" | "portrait" | "studio";

export type LightingSetting = LightingPreset | LightingOptions;

export interface GroundOptions {
	readonly y?: number;
	readonly size?: number;
	readonly opacity?: number;
	readonly color?: ColorRepresentation;
}

export interface ControlsOptions {
	readonly autoRotate?: boolean;
	readonly autoRotateSpeed?: number;
	readonly enablePan?: boolean;
	readonly enableZoom?: boolean;
	readonly enableRotate?: boolean;
	readonly enableDamping?: boolean;
	readonly dampingFactor?: number;
	readonly minDistance?: number;
	readonly maxDistance?: number;
	readonly minPolarAngle?: number;
	readonly maxPolarAngle?: number;
	readonly minAzimuthAngle?: number;
	readonly maxAzimuthAngle?: number;
	readonly target?: Vec3;
}

export interface CameraViewOptions {
	readonly position?: Vec3;
	readonly target?: Vec3;
	readonly fov?: number;
}

export interface FrameOptions {
	/** Margin multiplier around fitted bounds. Defaults to 1.1. */
	readonly margin?: number;
	/** Camera field of view in degrees; updates the camera when given. */
	readonly fov?: number;
	/** Camera azimuth around Y in radians. 0 looks from -Z toward the target. */
	readonly yaw?: number;
	/** Camera elevation in radians. */
	readonly pitch?: number;
	/** Explicit distance override. */
	readonly distance?: number;
}

export interface FrameInfo {
	readonly center: Vec3;
	readonly radius: number;
	readonly distance: number;
}

export interface Framable {
	readonly bounds: Bounds3;
}

export type FrameTarget = Framable | readonly Framable[];

export interface CaptureOptions {
	readonly width?: number;
	readonly height?: number;
	readonly format?: "png" | "jpeg";
	readonly quality?: number;
	readonly supersample?: number;
}

export interface EncodedImage {
	readonly bytes: Uint8Array;
	readonly mimeType: "image/png" | "image/jpeg";
	readonly width: number;
	readonly height: number;
}

export interface TurntableSheetOptions {
	/** Columns in the composed sheet; rows are derived from views. Defaults to 1. */
	readonly columns?: number;
}

export interface TurntableOptions extends CaptureOptions {
	/** Number of views around the subject. Defaults to 8. */
	readonly views?: number;
	/** Starting azimuth/orbit offset in radians. */
	readonly angleOffset?: number;
	/** Reverse the orbit order. */
	readonly clockwise?: boolean;
	/** Elevation of the camera in radians. */
	readonly incline?: number;
	readonly margin?: number;
	readonly fov?: number;
	readonly distance?: number;
	readonly restoreCamera?: boolean;
	/** When set, returns one encoded image containing all views in a grid. */
	readonly sheet?: TurntableSheetOptions;
}

export interface RendererEvents {
	readonly frame: { readonly timeMs: number; readonly deltaMs: number };
	readonly afterRender: { readonly timeMs: number; readonly deltaMs: number };
	readonly resize: {
		readonly width: number;
		readonly height: number;
		readonly pixelRatio: number;
	};
}

export type ThreeContext = {
	readonly renderer: WebGLRenderer;
	readonly scene: Scene;
	readonly camera: PerspectiveCamera;
};

export interface RendererOptions {
	readonly canvas?: CanvasLike;
	readonly platform?: Platform;

	/** "live" runs an animation loop; "demand" renders on request/manual render. Defaults to "live". */
	readonly mode?: RenderMode;
	/** FPS cap for live mode. Defaults to unlimited (display refresh via requestAnimationFrame). */
	readonly maxFps?: number | null;
	readonly width?: number;
	readonly height?: number;
	readonly fov?: number;
	readonly near?: number;
	readonly far?: number;
	readonly camera?: {
		readonly position?: Vec3;
		readonly target?: Vec3;
		readonly fov?: number;
		readonly near?: number;
		readonly far?: number;
	};

	readonly alpha?: boolean;
	readonly antialias?: AntialiasMode;
	readonly ssaa?: boolean;
	readonly bloom?: BloomOptions | null;
	readonly shadows?: boolean | ShadowOptions;
	readonly lighting?: LightingSetting;
	readonly ground?: GroundOptions | false;
	readonly controls?: boolean | ControlsOptions;

	readonly pixelRatio?: number;
	readonly maxPixelRatio?: number;
	readonly preserveDrawingBuffer?: boolean;
	readonly powerPreference?: WebGLPowerPreference;
	readonly updateStyle?: boolean;

	readonly assetTimeoutMs?: number;
}

interface ResolvedRendererOptions {
	readonly canvas: CanvasLike | undefined;
	readonly mode: RenderMode;
	readonly width: number;
	readonly height: number;
	readonly fov: number;
	readonly near: number;
	readonly far: number;
	readonly cameraPosition: Vec3;
	readonly cameraTarget: Vec3;
	readonly alpha: boolean;
	readonly antialias: AntialiasMode;
	readonly ssaa: boolean;
	readonly bloom: ResolvedBloomOptions | null;
	readonly shadows: ResolvedShadowOptions | false;
	readonly lighting: LightingSetting;
	readonly ground: Required<GroundOptions> | false;
	readonly controls: boolean | ControlsOptions;
	readonly pixelRatio: number | null;
	readonly maxPixelRatio: number;
	readonly preserveDrawingBuffer: boolean;
	readonly powerPreference: WebGLPowerPreference;
	readonly updateStyle: boolean;
	readonly maxFps: number | null;
	readonly assetTimeoutMs: number;
}

interface ResolvedLighting {
	readonly ambient: AmbientOptions;
	readonly lights: readonly LightingLightOptions[];
}

export function resolveRendererOptions(
	options: RendererOptions = {},
): ResolvedRendererOptions {
	const width = options.width ?? options.canvas?.width ?? 512;
	const height = options.height ?? options.canvas?.height ?? 512;
	if (!(width > 0) || !(height > 0)) {
		throw new RangeError(`Invalid renderer size ${width}x${height}`);
	}

	const maxPixelRatio = options.maxPixelRatio ?? 2;
	if (!(maxPixelRatio > 0) || !Number.isFinite(maxPixelRatio)) {
		throw new RangeError(`Invalid maxPixelRatio ${maxPixelRatio}`);
	}
	if (
		options.pixelRatio !== undefined &&
		(!(options.pixelRatio > 0) || !Number.isFinite(options.pixelRatio))
	) {
		throw new RangeError(`Invalid pixelRatio ${options.pixelRatio}`);
	}

	const maxFps = options.maxFps ?? null;
	if (maxFps !== null && (!(maxFps > 0) || !Number.isFinite(maxFps))) {
		throw new RangeError(`Invalid maxFps ${maxFps}`);
	}

	const fov = options.camera?.fov ?? options.fov ?? 70;
	const near = options.camera?.near ?? options.near ?? 0.1;
	const far = options.camera?.far ?? options.far ?? 1000;
	if (!(fov > 0) || fov >= 180) throw new RangeError(`Invalid fov ${fov}`);
	if (!(near > 0) || !(far > near)) {
		throw new RangeError(`Invalid camera clipping planes ${near}/${far}`);
	}

	const shadows = resolveShadows(options.shadows);
	const ground =
		options.ground === false || options.ground === undefined
			? false
			: {
					y: options.ground.y ?? -15,
					size: options.ground.size ?? 1000,
					opacity: options.ground.opacity ?? 0.3,
					color: options.ground.color ?? 0x000000,
				};

	return {
		canvas: options.canvas,
		mode: options.mode ?? "live",
		width,
		height,
		fov,
		near,
		far,
		cameraPosition: options.camera?.position ?? [0, 0, -40],
		cameraTarget: options.camera?.target ?? [0, 0, 0],
		alpha: options.alpha ?? false,
		antialias: options.antialias ?? "none",
		ssaa: options.ssaa ?? false,
		bloom: options.bloom
			? {
					strength: options.bloom.strength ?? 1,
					radius: options.bloom.radius ?? 0.5,
					threshold: options.bloom.threshold ?? 0.85,
				}
			: null,
		shadows,
		lighting: options.lighting ?? "portrait",
		ground,
		controls: options.controls ?? false,
		pixelRatio: options.pixelRatio ?? null,
		maxPixelRatio,
		preserveDrawingBuffer: options.preserveDrawingBuffer ?? false,
		powerPreference: options.powerPreference ?? "default",
		updateStyle: options.updateStyle ?? true,
		maxFps,
		assetTimeoutMs: options.assetTimeoutMs ?? 15_000,
	};
}

function resolveShadows(
	value: RendererOptions["shadows"],
): ResolvedShadowOptions | false {
	if (!value) return false;
	if (value === true) {
		return { type: "pcf-soft", autoUpdate: true, mapSize: 1024 };
	}
	return {
		type: value.type ?? "pcf-soft",
		autoUpdate: value.autoUpdate ?? true,
		mapSize: value.mapSize ?? 1024,
	};
}

// Three r155+ uses physically-based light units and point-light decay.
// Multiplying legacy intensities by PI and disabling point-light attenuation
// reproduces the look of the v1 renderer (Three 0.152 LEGACY_LIGHTS).
const LEGACY_LIGHT_SCALE = Math.PI;

function resolveLighting(setting: LightingSetting): ResolvedLighting {
	if (typeof setting === "string") {
		switch (setting) {
			case "none":
				return { ambient: { color: 0xffffff, intensity: 0 }, lights: [] };
			case "flat":
				return {
					ambient: {
						color: 0xffffff,
						intensity: LEGACY_LIGHT_SCALE,
					},
					lights: [],
				};
			case "portrait":
				return {
					ambient: {
						color: 0xffffff,
						intensity: 0.1 * LEGACY_LIGHT_SCALE,
					},
					lights: [
						{
							type: "point",
							color: 0xffffff,
							intensity: 0.9 * LEGACY_LIGHT_SCALE,
							attachTo: "camera",
							decay: 0,
							distance: 0,
						},
					],
				};
			case "studio":
				return {
					ambient: {
						color: 0xffffff,
						intensity: 0.4 * LEGACY_LIGHT_SCALE,
					},
					lights: [
						{
							type: "point",
							color: 0xffffff,
							intensity: LEGACY_LIGHT_SCALE,
							attachTo: "camera",
							decay: 0,
							distance: 0,
						},
					],
				};
		}
	}
	return {
		ambient: setting.ambient ?? { color: 0xffffff, intensity: 0 },
		lights: setting.lights ?? [],
	};
}

function resolveTargetBounds(target: FrameTarget): Bounds3 {
	if (!Array.isArray(target)) {
		return (target as Framable).bounds;
	}
	const list = target as readonly Framable[];
	if (list.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
	let minX = Infinity;
	let minY = Infinity;
	let minZ = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	let maxZ = -Infinity;
	for (const item of list) {
		const bounds = item.bounds;
		minX = Math.min(minX, bounds.min[0]);
		minY = Math.min(minY, bounds.min[1]);
		minZ = Math.min(minZ, bounds.min[2]);
		maxX = Math.max(maxX, bounds.max[0]);
		maxY = Math.max(maxY, bounds.max[1]);
		maxZ = Math.max(maxZ, bounds.max[2]);
	}
	if (!Number.isFinite(minX)) return { min: [0, 0, 0], max: [0, 0, 0] };
	return {
		min: [minX, minY, minZ],
		max: [maxX, maxY, maxZ],
	};
}

function boundsMetrics(bounds: Bounds3): { center: Vec3; radius: number } {
	const center: Vec3 = [
		(bounds.min[0] + bounds.max[0]) / 2,
		(bounds.min[1] + bounds.max[1]) / 2,
		(bounds.min[2] + bounds.max[2]) / 2,
	];
	const dx = (bounds.max[0] - bounds.min[0]) / 2;
	const dy = (bounds.max[1] - bounds.min[1]) / 2;
	const dz = (bounds.max[2] - bounds.min[2]) / 2;
	return { center, radius: Math.sqrt(dx * dx + dy * dy + dz * dz) };
}

function mapShadowType(type: ResolvedShadowOptions["type"]): ShadowMapType {
	switch (type) {
		case "basic":
			return BasicShadowMap;
		case "pcf":
			return PCFShadowMap;
		case "pcf-soft":
			return PCFSoftShadowMap;
	}
}

function setupLighting(
	resolved: ResolvedLighting,
	scene: Scene,
	camera: PerspectiveCamera,
	scope: Scope,
	defaultShadowMapSize: number,
): void {
	const ambient = new AmbientLight(
		resolved.ambient.color ?? 0xffffff,
		resolved.ambient.intensity ?? 0,
	);
	scene.add(ambient);
	scope.defer(() => {
		ambient.removeFromParent();
		ambient.dispose();
	});

	for (const spec of resolved.lights) {
		if (spec.type === "ambient") {
			const light = new AmbientLight(
				spec.color ?? 0xffffff,
				spec.intensity ?? 1,
			);
			scene.add(light);
			scope.defer(() => {
				light.removeFromParent();
				light.dispose();
			});
			continue;
		}

		const light: PointLight | DirectionalLight =
			spec.type === "directional"
				? new DirectionalLight(spec.color ?? 0xffffff, spec.intensity ?? 1)
				: new PointLight(spec.color ?? 0xffffff, spec.intensity ?? 1);
		if (light instanceof PointLight) {
			if (spec.decay !== undefined) light.decay = spec.decay;
			if (spec.distance !== undefined) light.distance = spec.distance;
		}
		light.position.set(...(spec.position ?? [0, 0, 0]));

		const attachTo = spec.attachTo ?? "scene";
		if (attachTo === "camera") {
			camera.add(light);
		} else {
			scene.add(light);
		}

		let target: DirectionalLight["target"] | null = null;
		if (light instanceof DirectionalLight) {
			target = light.target;
			target.position.set(...(spec.target ?? [0, 0, 0]));
			scene.add(target);
			target.updateMatrixWorld();
		}

		if (spec.castShadow) {
			light.castShadow = true;
			const shadow = light.shadow;
			const mapSize = spec.shadow?.mapSize ?? defaultShadowMapSize;
			shadow.mapSize.set(mapSize, mapSize);
			if (spec.shadow?.bias !== undefined) shadow.bias = spec.shadow.bias;
			if (spec.shadow?.radius !== undefined) {
				shadow.radius = spec.shadow.radius;
			}
			const cameraSettings = spec.shadow?.camera;
			if (cameraSettings) {
				const shadowCamera =
					shadow.camera as import("three").OrthographicCamera;
				if (cameraSettings.left !== undefined)
					shadowCamera.left = cameraSettings.left;
				if (cameraSettings.right !== undefined)
					shadowCamera.right = cameraSettings.right;
				if (cameraSettings.top !== undefined)
					shadowCamera.top = cameraSettings.top;
				if (cameraSettings.bottom !== undefined)
					shadowCamera.bottom = cameraSettings.bottom;
				if (cameraSettings.near !== undefined)
					shadowCamera.near = cameraSettings.near;
				if (cameraSettings.far !== undefined)
					shadowCamera.far = cameraSettings.far;
				shadowCamera.updateProjectionMatrix();
			}
		}

		scope.defer(() => {
			removeLight(light);
			if (target) target.removeFromParent();
			light.dispose();
		});
	}
}

function removeLight(light: Light): void {
	light.removeFromParent();
}

function setupGround(
	options: Required<GroundOptions>,
	scene: Scene,
	scope: Scope,
): void {
	const geometry = new PlaneGeometry(options.size, options.size);
	const material = new ShadowMaterial({
		color: options.color,
		opacity: options.opacity,
	});
	material.transparent = true;
	const floor = new Mesh(geometry, material);
	floor.rotation.x = -Math.PI / 2;
	floor.position.y = options.y;
	floor.receiveShadow = true;
	scene.add(floor);
	scope.defer(() => {
		floor.removeFromParent();
		geometry.dispose();
		material.dispose();
	});
}

/**
 * Main renderer façade. Owns platform surface, GPU pipeline, scene/camera,
 * lighting, controls, resources, players, standalone models/cosmetics and
 * lifecycle.
 */
export class MantleRenderer implements Disposable {
	public controls: OrbitControls | null = null;

	private readonly config: ResolvedRendererOptions;
	private readonly platform: Platform;
	private readonly surface: RenderSurface;
	private readonly scope = new Scope();
	private readonly threeRenderer: WebGLRenderer;
	private readonly scene = new Scene();
	private readonly camera: PerspectiveCamera;
	private readonly pipeline: FramePipeline;
	private readonly resources: Resources;
	private readonly events = new Map<
		keyof RendererEvents,
		Set<(payload: never) => void>
	>();
	private readonly playerSet = new Set<Player>();
	private readonly modelSet = new Set<Model>();
	private readonly cosmeticSet = new Set<Cloak | Elytra>();

	private lightingScope: Scope | null = null;
	private groundScope: Scope | null = null;
	private appliedPixelRatio = 1;
	private width: number;
	private height: number;
	private renderTime = 0;
	private lastRenderTimeMs: number | null = null;
	private lastLoopFrameMs: number | null = null;
	private readonly minIntervalMs: number;

	private running = false;
	private pending = false;
	private rafId: number | null = null;
	private timerId: ReturnType<typeof setTimeout> | null = null;
	private disposePromise: Promise<void> | null = null;

	private constructor(
		config: ResolvedRendererOptions,
		platform: Platform,
		surface: RenderSurface,
		pipelineOptions: PipelineOptions,
	) {
		this.config = config;
		this.platform = platform;
		this.surface = surface;
		this.width = config.width;
		this.height = config.height;
		this.minIntervalMs = config.maxFps === null ? 0 : 1000 / config.maxFps;

		// Register surface first so it is disposed last (LIFO).
		this.scope.defer(() => surface.dispose());
		surface.activate?.();

		const contextMsaa = usesContextMsaa(pipelineOptions);
		const renderer = new WebGLRenderer({
			canvas: surface.canvas as unknown as HTMLCanvasElement,
			context: surface.gl,
			alpha: config.alpha,
			antialias: contextMsaa,
			preserveDrawingBuffer: config.preserveDrawingBuffer,
			powerPreference: config.powerPreference,
		});
		this.threeRenderer = renderer;
		this.scope.defer(() => renderer.dispose());

		if (config.shadows) {
			renderer.shadowMap.enabled = true;
			renderer.shadowMap.type = mapShadowType(config.shadows.type);
			renderer.shadowMap.autoUpdate = config.shadows.autoUpdate;
		}

		const camera = new PerspectiveCamera(
			config.fov,
			config.width / config.height,
			config.near,
			config.far,
		);
		camera.position.set(...config.cameraPosition);
		camera.lookAt(new Vector3(...config.cameraTarget));
		this.scene.add(camera);
		this.camera = camera;

		this.pipeline = new FramePipeline(
			renderer,
			this.scene,
			camera,
			pipelineOptions,
		);
		this.scope.defer(() => this.pipeline.dispose());

		this.resources = new Resources(platform, config.assetTimeoutMs);
		this.scope.defer(() => this.resources.dispose());

		this.setLightingInternal(config.lighting);
		if (config.ground) this.setGroundInternal(config.ground);

		if (config.controls) {
			if (platform.name === "node") {
				throw new Error("OrbitControls are not available on the Node platform");
			}
			const controls = new OrbitControls(
				camera,
				surface.canvas as unknown as HTMLElement,
			);
			const settings =
				typeof config.controls === "object" ? config.controls : {};
			controls.autoRotate = settings.autoRotate ?? false;
			if (settings.autoRotateSpeed !== undefined) {
				controls.autoRotateSpeed = settings.autoRotateSpeed;
			}
			if (settings.enablePan !== undefined)
				controls.enablePan = settings.enablePan;
			if (settings.enableZoom !== undefined)
				controls.enableZoom = settings.enableZoom;
			if (settings.enableRotate !== undefined)
				controls.enableRotate = settings.enableRotate;
			if (settings.enableDamping !== undefined)
				controls.enableDamping = settings.enableDamping;
			if (settings.dampingFactor !== undefined)
				controls.dampingFactor = settings.dampingFactor;
			if (settings.minDistance !== undefined)
				controls.minDistance = settings.minDistance;
			if (settings.maxDistance !== undefined)
				controls.maxDistance = settings.maxDistance;
			if (settings.minPolarAngle !== undefined)
				controls.minPolarAngle = settings.minPolarAngle;
			if (settings.maxPolarAngle !== undefined)
				controls.maxPolarAngle = settings.maxPolarAngle;
			if (settings.minAzimuthAngle !== undefined)
				controls.minAzimuthAngle = settings.minAzimuthAngle;
			if (settings.maxAzimuthAngle !== undefined)
				controls.maxAzimuthAngle = settings.maxAzimuthAngle;
			if (settings.target) controls.target.set(...settings.target);
			controls.addEventListener("change", () => this.requestRender());
			controls.update();
			this.controls = controls;
			this.scope.defer(() => controls.dispose());
		}

		this.applySize(config.width, config.height);
		if (config.mode === "live") this.start();
	}

	public static async create(
		options: RendererOptions = {},
	): Promise<MantleRenderer> {
		const config = resolveRendererOptions(options);
		let platform = options.platform ?? getPlatform();
		if (!platform) {
			if (options.canvas || typeof document !== "undefined") {
				platform = new BrowserPlatform();
			} else {
				// Keep the Node adapter out of browser bundles: bundlers must not
				// follow this dynamic import statically.
				const nodePlatformSpecifier = "../platform/node.js";
				const nodePlatform = (await import(
					/* webpackIgnore: true */ /* @vite-ignore */ nodePlatformSpecifier
				)) as typeof import("../platform/node.js");
				platform = nodePlatform.createNodePlatform();
			}
		}

		if (config.controls && platform.name === "node") {
			throw new Error("OrbitControls are not available on the Node platform");
		}

		const pipelineOptions: PipelineOptions = {
			antialias: config.antialias,
			ssaa: config.ssaa,
			bloom: config.bloom,
			alpha: config.alpha,
		};

		const surface = await platform.createSurface({
			...(config.canvas ? { canvas: config.canvas } : {}),
			width: config.width,
			height: config.height,
			alpha: config.alpha,
			antialias: usesContextMsaa(pipelineOptions),
			preserveDrawingBuffer: config.preserveDrawingBuffer,
			powerPreference: config.powerPreference,
		});

		try {
			return new MantleRenderer(config, platform, surface, pipelineOptions);
		} catch (error) {
			surface.dispose();
			throw error;
		}
	}

	public get canvas(): CanvasLike {
		return this.surface.canvas;
	}

	public get disposed(): boolean {
		return this.scope.disposed;
	}

	public get players(): ReadonlySet<Player> {
		return this.playerSet;
	}

	public get models(): ReadonlySet<Model> {
		return this.modelSet;
	}

	public get unsafe(): ThreeContext {
		return {
			renderer: this.threeRenderer,
			scene: this.scene,
			camera: this.camera,
		};
	}

	public on<K extends keyof RendererEvents>(
		event: K,
		listener: (payload: RendererEvents[K]) => void,
	): () => void {
		let set = this.events.get(event);
		if (!set) {
			set = new Set();
			this.events.set(event, set);
		}
		set.add(listener as (payload: never) => void);
		return () => this.off(event, listener);
	}

	public once<K extends keyof RendererEvents>(
		event: K,
		listener: (payload: RendererEvents[K]) => void,
	): () => void {
		const unsubscribe = this.on(event, (payload) => {
			unsubscribe();
			listener(payload);
		});
		return unsubscribe;
	}

	public off<K extends keyof RendererEvents>(
		event: K,
		listener: (payload: RendererEvents[K]) => void,
	): void {
		this.events.get(event)?.delete(listener as (payload: never) => void);
	}

	public start(): void {
		if (this.scope.disposed || this.running) return;
		this.running = true;
		this.lastLoopFrameMs = null;
		this.scheduleFrame();
	}

	public stop(): void {
		if (this.scope.disposed) return;
		this.running = false;
		this.pending = false;
		this.lastLoopFrameMs = null;
		this.cancelScheduled();
	}

	public requestRender(): void {
		if (this.scope.disposed) return;
		this.pending = true;
		this.scheduleFrame();
	}

	public getRenderTime(): number {
		return this.renderTime;
	}

	/** Synchronous manual render. Also emits frame events and updates animations. */
	public render(timeMs?: number): void {
		if (this.scope.disposed) return;
		this.pending = false;
		this.lastLoopFrameMs = null;
		this.renderInternal(timeMs ?? performance.now());
	}

	public setSize(width: number, height: number): void {
		this.assertUsable();
		if (
			!Number.isFinite(width) ||
			!Number.isFinite(height) ||
			width <= 0 ||
			height <= 0
		) {
			throw new RangeError(`Invalid renderer size ${width}x${height}`);
		}
		const pixelRatio = this.resolvePixelRatio();
		if (
			width === this.width &&
			height === this.height &&
			pixelRatio === this.appliedPixelRatio
		) {
			return;
		}
		this.width = width;
		this.height = height;
		this.applySize(width, height);
		this.emit("resize", { width, height, pixelRatio: this.appliedPixelRatio });
		this.requestRender();
	}

	public async addPlayer(options: PlayerOptions = {}): Promise<Player> {
		this.assertUsable();
		const player = await Player.create(
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: () => this.requestRender(),
			},
			options,
		);
		if (this.scope.disposed) {
			await player.dispose();
			throw createAbortError("Renderer has been disposed");
		}
		this.playerSet.add(player);
		this.scene.add(player.object);
		this.requestRender();
		return player;
	}

	public async removePlayer(player: Player): Promise<void> {
		if (this.scope.disposed) return;
		if (!this.playerSet.delete(player)) return;
		player.object.removeFromParent();
		await player.dispose();
		this.requestRender();
	}

	public getPlayer(): Player {
		const player = this.playerSet.values().next().value as Player | undefined;
		if (!player) throw new Error("No player has been added to this renderer");
		return player;
	}

	public tryGetPlayer(): Player | null {
		return (this.playerSet.values().next().value as Player | undefined) ?? null;
	}

	public async createModel(
		spec: ModelSpec,
		options: ModelOptions = {},
	): Promise<Model> {
		this.assertUsable();
		const model = await Model.create(
			spec,
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: () => this.requestRender(),
			},
			options,
		);
		if (this.scope.disposed) {
			await model.dispose();
			throw createAbortError("Renderer has been disposed");
		}
		this.modelSet.add(model);
		this.scene.add(model.object);
		this.requestRender();
		return model;
	}

	public async removeModel(model: Model): Promise<void> {
		if (this.scope.disposed) return;
		this.modelSet.delete(model);
		model.object.removeFromParent();
		await model.dispose();
		this.requestRender();
	}

	public async createCloak(options: CloakOptions = {}): Promise<Cloak> {
		this.assertUsable();
		const cloak = new Cloak(
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: () => this.requestRender(),
			},
			options,
		);
		try {
			await cloak.ready;
		} catch (error) {
			await cloak.dispose();
			throw error;
		}
		if (this.scope.disposed) {
			await cloak.dispose();
			throw createAbortError("Renderer has been disposed");
		}
		this.cosmeticSet.add(cloak);
		this.scene.add(cloak.object);
		this.requestRender();
		return cloak;
	}

	public async createElytra(options: ElytraOptions = {}): Promise<Elytra> {
		this.assertUsable();
		const elytra = new Elytra(
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: () => this.requestRender(),
			},
			options,
		);
		try {
			await elytra.ready;
		} catch (error) {
			await elytra.dispose();
			throw error;
		}
		if (this.scope.disposed) {
			await elytra.dispose();
			throw createAbortError("Renderer has been disposed");
		}
		this.cosmeticSet.add(elytra);
		this.scene.add(elytra.object);
		this.requestRender();
		return elytra;
	}

	public async createTexture(
		source: TextureSource,
		options: TextureOptions = {},
	): Promise<import("three").Texture> {
		this.assertUsable();
		const signal = options.signal ?? this.scope.signal;
		const texture = await this.resources.createTexture(source, {
			...options,
			signal,
		});
		if (this.scope.disposed) {
			texture.dispose();
			throw createAbortError("Renderer has been disposed");
		}
		this.scope.defer(() => texture.dispose());
		this.requestRender();
		return texture;
	}

	public async capture(options: CaptureOptions = {}): Promise<EncodedImage> {
		this.assertUsable();
		const image = this.renderCaptureImage(options);
		return this.encodeImage(image, options.format ?? "png", options.quality);
	}

	/** Sets camera position/target/fov without reaching into Three objects. */
	public setCameraView(view: CameraViewOptions): void {
		this.assertUsable();
		if (view.fov !== undefined) {
			if (!(view.fov > 0) || view.fov >= 180) {
				throw new RangeError(`Invalid fov ${view.fov}`);
			}
			this.camera.fov = view.fov;
			this.camera.updateProjectionMatrix();
		}
		if (view.position) {
			this.camera.position.set(...view.position);
		}
		if (view.target) {
			this.camera.lookAt(...view.target);
			if (this.controls) this.controls.target.set(...view.target);
		}
		this.camera.updateMatrixWorld();
		if (this.controls) this.controls.update();
		this.requestRender();
	}

	/** Frames the camera around renderable target(s) and returns computed geometry. */
	public frame(target: FrameTarget, options: FrameOptions = {}): FrameInfo {
		const bounds = resolveTargetBounds(target);
		const { center, radius } = boundsMetrics(bounds);
		const fov = options.fov ?? this.camera.fov;
		if (options.fov !== undefined) {
			this.camera.fov = options.fov;
			this.camera.updateProjectionMatrix();
		}
		const margin = options.margin ?? 1.1;
		const distance =
			options.distance ??
			(radius > 0 ? (radius / Math.sin((fov * Math.PI) / 360)) * margin : 10);
		this.setCameraOrbit(center, distance, options.yaw ?? 0, options.pitch ?? 0);
		if (this.controls) {
			this.controls.target.set(center[0], center[1], center[2]);
			this.controls.update();
		}
		this.requestRender();
		return { center, radius, distance };
	}

	public async captureTurntable(
		target: FrameTarget,
		options: TurntableOptions = {},
	): Promise<EncodedImage[]> {
		this.assertUsable();
		const views = options.views ?? 8;
		if (!Number.isInteger(views) || views < 1) {
			throw new RangeError(`Invalid turntable view count ${views}`);
		}
		const restoreCamera = options.restoreCamera ?? true;

		const oldPosition = this.camera.position.clone();
		const oldQuaternion = this.camera.quaternion.clone();
		const oldFov = this.camera.fov;
		const oldTarget = this.controls ? this.controls.target.clone() : null;

		const viewsOut: EncodedImage[] = [];
		try {
			const bounds = resolveTargetBounds(target);
			const { center, radius } = boundsMetrics(bounds);
			const fov = options.fov ?? this.camera.fov;
			if (options.fov !== undefined) {
				this.camera.fov = options.fov;
				this.camera.updateProjectionMatrix();
			}
			const margin = options.margin ?? 1.1;
			const distance =
				options.distance ??
				(radius > 0 ? (radius / Math.sin((fov * Math.PI) / 360)) * margin : 10);
			const incline = options.incline ?? 0;
			const baseAngle = options.angleOffset ?? 0;
			const direction = options.clockwise ? -1 : 1;

			if (options.sheet) {
				const rawViews: RawImage[] = [];
				for (let i = 0; i < views; i++) {
					const angle = baseAngle + (direction * i * Math.PI * 2) / views;
					this.setCameraOrbit(center, distance, angle, incline);
					rawViews.push(this.renderCaptureImage(options));
				}
				const sheet = composeImages(rawViews, {
					columns: options.sheet.columns ?? 1,
				});
				viewsOut.push(
					await this.encodeImage(
						sheet,
						options.format ?? "png",
						options.quality,
					),
				);
			} else {
				for (let i = 0; i < views; i++) {
					const angle = baseAngle + (direction * i * Math.PI * 2) / views;
					this.setCameraOrbit(center, distance, angle, incline);
					viewsOut.push(await this.capture(options));
				}
			}
		} finally {
			if (restoreCamera) {
				this.camera.position.copy(oldPosition);
				this.camera.quaternion.copy(oldQuaternion);
				this.camera.fov = oldFov;
				this.camera.updateProjectionMatrix();
				if (this.controls && oldTarget) {
					this.controls.target.copy(oldTarget);
					this.controls.update();
				}
			}
		}
		return viewsOut;
	}

	public setLighting(setting: LightingSetting): void {
		this.assertUsable();
		this.setLightingInternal(setting);
		this.requestRender();
	}

	public setGround(options: GroundOptions | false | null): void {
		this.assertUsable();
		if (this.groundScope) {
			const old = this.groundScope;
			this.groundScope = null;
			old.dispose().catch(() => {});
		}
		if (options) {
			this.setGroundInternal({
				y: options.y ?? -15,
				size: options.size ?? 1000,
				opacity: options.opacity ?? 0.3,
				color: options.color ?? 0x000000,
			});
		}
		this.requestRender();
	}

	public dispose(): Promise<void> {
		if (this.disposePromise) return this.disposePromise;
		this.running = false;
		this.pending = false;
		this.cancelScheduled();

		const promise = (async () => {
			try {
				this.surface.activate?.();
				await this.scope.dispose();
			} finally {
				this.events.clear();
				this.playerSet.clear();
				this.modelSet.clear();
				this.cosmeticSet.clear();
			}
		})();
		this.disposePromise = promise;
		// Fire-and-forget cleanup calls shouldn't produce unhandled rejections.
		promise.catch(() => {});
		return promise;
	}

	private setLightingInternal(setting: LightingSetting): void {
		const lightingScope = this.scope.add(new Scope());
		const resolved = resolveLighting(setting);
		setupLighting(
			resolved,
			this.scene,
			this.camera,
			lightingScope,
			this.config.shadows ? this.config.shadows.mapSize : 1024,
		);
		if (this.lightingScope) {
			const old = this.lightingScope;
			old.dispose().catch(() => {});
		}
		this.lightingScope = lightingScope;
	}

	private setGroundInternal(options: Required<GroundOptions>): void {
		const groundScope = this.scope.add(new Scope());
		setupGround(options, this.scene, groundScope);
		this.groundScope = groundScope;
	}

	private renderCaptureImage(options: CaptureOptions): RawImage {
		const width =
			options.width ??
			Math.max(1, Math.round(this.width * this.appliedPixelRatio));
		const height =
			options.height ??
			Math.max(1, Math.round(this.height * this.appliedPixelRatio));
		this.surface.activate?.();
		return this.pipeline.renderToImage({
			width,
			height,
			supersample: options.supersample ?? 1,
		});
	}

	private async encodeImage(
		image: RawImage,
		format: "png" | "jpeg",
		quality?: number,
	): Promise<EncodedImage> {
		const bytes = await this.platform.encodeImage(
			image,
			format,
			quality,
			this.scope.signal,
		);
		return {
			bytes,
			mimeType: format === "jpeg" ? "image/jpeg" : "image/png",
			width: image.width,
			height: image.height,
		};
	}

	private setCameraOrbit(
		center: Vec3,
		distance: number,
		yaw: number,
		pitch: number,
	): void {
		const cosPitch = Math.cos(pitch);
		const x = center[0] + Math.sin(yaw) * cosPitch * distance;
		const y = center[1] + Math.sin(pitch) * distance;
		const z = center[2] - Math.cos(yaw) * cosPitch * distance;
		this.camera.position.set(x, y, z);
		this.camera.lookAt(center[0], center[1], center[2]);
		this.camera.updateMatrixWorld();
	}

	private renderInternal(timeMs: number): void {
		if (this.scope.disposed) return;
		const previous = this.lastRenderTimeMs;
		this.lastRenderTimeMs = timeMs;
		this.renderTime = timeMs;
		const deltaMs =
			previous === null ? 0 : Math.min(Math.max(0, timeMs - previous), 100);

		for (const player of this.playerSet) {
			if (player.disposed) {
				this.playerSet.delete(player);
				continue;
			}
			player.updateAnimation(timeMs);
		}
		for (const model of [...this.modelSet]) {
			if (model.disposed) {
				this.modelSet.delete(model);
				continue;
			}
			model.updateAnimation(timeMs);
		}
		for (const cosmetic of [...this.cosmeticSet]) {
			if (cosmetic.disposed) {
				this.cosmeticSet.delete(cosmetic);
				continue;
			}
			cosmetic.updateAnimation(timeMs);
		}

		this.emit("frame", { timeMs, deltaMs });
		this.controls?.update();
		this.surface.activate?.();
		this.pipeline.render();
		this.emit("afterRender", { timeMs, deltaMs });
	}

	private applySize(width: number, height: number): void {
		const pixelRatio = this.resolvePixelRatio();
		this.appliedPixelRatio = pixelRatio;
		this.threeRenderer.setPixelRatio(pixelRatio);
		const updateStyle =
			this.config.updateStyle &&
			(this.surface.canvas as { style?: unknown }).style !== undefined;
		this.threeRenderer.setSize(width, height, updateStyle);
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		this.pipeline.setSize(width, height, pixelRatio);
	}

	private resolvePixelRatio(): number {
		return (
			this.config.pixelRatio ??
			Math.min(this.platform.devicePixelRatio(), this.config.maxPixelRatio)
		);
	}

	private emit<K extends keyof RendererEvents>(
		event: K,
		payload: RendererEvents[K],
	): void {
		const listeners = this.events.get(event);
		if (!listeners) return;
		for (const listener of [...listeners]) {
			try {
				(listener as (payload: RendererEvents[K]) => void)(payload);
			} catch (error) {
				console.error(`Error in renderer "${event}" listener`, error);
			}
		}
	}

	private assertUsable(): void {
		if (this.scope.disposed) {
			throw new Error("Renderer has been disposed");
		}
	}

	private scheduleFrame(): void {
		if (this.scope.disposed) return;
		if (!this.running && !this.pending) return;
		if (this.rafId !== null || this.timerId !== null) return;

		if (typeof globalThis.requestAnimationFrame === "function") {
			this.rafId = requestAnimationFrame(this.onAnimationFrame);
			return;
		}

		let wait = 0;
		if (this.running) {
			// Without rAF there is no display refresh to limit us; use a 60 Hz
			// fallback when uncapped so Node timers don't spin at 100%.
			const interval = this.minIntervalMs > 0 ? this.minIntervalMs : 1000 / 60;
			wait =
				this.lastLoopFrameMs === null
					? 0
					: Math.max(0, interval - (performance.now() - this.lastLoopFrameMs));
		}
		this.timerId = setTimeout(this.onTimer, wait);
	}

	private readonly onAnimationFrame = (timeMs: number): void => {
		this.rafId = null;
		if (this.scope.disposed) return;
		this.processFrame(timeMs);
		this.scheduleIfNeeded();
	};

	private readonly onTimer = (): void => {
		this.timerId = null;
		if (this.scope.disposed) return;
		this.processFrame(performance.now());
		this.scheduleIfNeeded();
	};

	private processFrame(timeMs: number): void {
		if (
			this.minIntervalMs > 0 &&
			this.running &&
			this.lastLoopFrameMs !== null &&
			timeMs - this.lastLoopFrameMs + 0.5 < this.minIntervalMs
		) {
			return;
		}
		this.lastLoopFrameMs = timeMs;
		this.pending = false;
		this.renderInternal(timeMs);
	}

	private scheduleIfNeeded(): void {
		if (this.scope.disposed) return;
		if (!this.running && !this.pending) return;
		this.scheduleFrame();
	}

	private cancelScheduled(): void {
		if (this.rafId !== null) {
			cancelAnimationFrame(this.rafId);
			this.rafId = null;
		}
		if (this.timerId !== null) {
			clearTimeout(this.timerId);
			this.timerId = null;
		}
	}
}
