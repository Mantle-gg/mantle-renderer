import {
	Box3,
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	FrontSide,
	Group,
	Mesh,
	MeshLambertMaterial,
	Vector3,
	type Texture,
} from "three";

import {
	createRawImage,
	formatCloakFrames,
	normalizeSkin,
	type RawImage,
} from "../core/image.js";
import {
	LatestTask,
	Scope,
	createAbortError,
	type Disposable,
} from "../core/lifecycle.js";
import {
	Model,
	createFrameMaterial,
	getObjectBounds,
	type FrameUniforms,
	type ModelOptions,
} from "../model/model.js";
import {
	MODEL_FACES,
	boxUvLayout,
	buildModelGeometry,
	type Bounds3,
	type GeometryData,
	type ModelFace,
	type ModelFaceUv,
	type ModelSpec,
	type Vec3,
} from "../model/spec.js";
import type { Resources, TextureSource } from "../renderer/resources.js";
import {
	buildPlayerPartGeometry,
	getPlayerPartDefinitions,
	type PlayerPartId,
} from "./parts.js";

export type SkinSource = string | RawImage;

export type BackEquipment = "none" | "cloak" | "elytra" | "both";

export interface PlayerServices {
	readonly resources: Resources;
	readonly scope: Scope;
	readonly requestRender?: () => void;
}

interface CosmeticServices {
	readonly resources: Resources;
	readonly scope: Scope;
	readonly requestRender?: () => void;
}

export interface CloakOptions {
	readonly texture?: TextureSource | null;
	readonly frames?: number;
	readonly frame?: number;
	readonly ticksPerFrame?: number | null;
	readonly angle?: number;
	readonly visible?: boolean;
	readonly scale?: number;
	readonly position?: Vec3;
	readonly rotation?: Vec3;
}

export interface ElytraOptions {
	readonly texture?: TextureSource | null;
	readonly frames?: number;
	readonly frame?: number;
	readonly ticksPerFrame?: number | null;
	readonly spread?: number;
	readonly visible?: boolean;
	readonly scale?: number;
	readonly position?: Vec3;
	readonly rotation?: Vec3;
}

export interface PlayerOptions {
	readonly skin?: SkinSource;
	readonly slim?: boolean;
	/** Player root rotation around Y in radians. Defaults to 0.5 (v1 framing). */
	readonly rotationY?: number;
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	/** Enables the built-in idle sway animation. Defaults to false. */
	readonly idleAnimation?: boolean;
	readonly backEquipment?: BackEquipment;
	readonly cloak?: CloakOptions;
	readonly elytra?: ElytraOptions;
}

export interface AccessoryOptions extends ModelOptions {
	readonly key: string;
	readonly attachTo?: PlayerPartId;
}

interface AccessoryEntry {
	readonly model: Model;
	attachTo: PlayerPartId;
}

const DEFAULT_ALPHA_TEST = 1e-5;

export class PlayerPart {
	public readonly id: PlayerPartId;
	/** @internal Three pivot used for rotation. */
	public readonly pivot: Group;
	/** @internal Three attachment container. */
	public readonly container: Group;
	/** @internal Three mesh. */
	public readonly mesh: Mesh;

	constructor(id: PlayerPartId, pivot: Group, container: Group, mesh: Mesh) {
		this.id = id;
		this.pivot = pivot;
		this.container = container;
		this.mesh = mesh;
	}

	public get rotation(): {
		readonly x: number;
		readonly y: number;
		readonly z: number;
	} {
		const r = this.pivot.rotation;
		return { x: r.x, y: r.y, z: r.z };
	}

	public setRotation(x = 0, y = 0, z = 0): void {
		this.pivot.rotation.set(x, y, z);
	}

	public getRotation(): Vec3 {
		const r = this.pivot.rotation;
		return [r.x, r.y, r.z];
	}

	public setVisible(visible: boolean): void {
		this.container.visible = visible;
	}

	public get visible(): boolean {
		return this.container.visible;
	}
}

function makeGeometry(data: GeometryData): BufferGeometry {
	const geometry = new BufferGeometry();
	geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
	geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
	geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
	geometry.setIndex(new BufferAttribute(data.indices, 1));
	geometry.boundingBox = new Box3(
		new Vector3(...data.bounds.min),
		new Vector3(...data.bounds.max),
	);
	geometry.computeBoundingSphere();
	return geometry;
}

function createCosmeticGeometry(
	uv: {
		readonly u: number;
		readonly v: number;
		readonly width: number;
		readonly height: number;
		readonly depth: number;
	},
	boxSize: Vec3,
	textureWidth: number,
	textureHeight: number,
): GeometryData {
	const rects = boxUvLayout(uv.u, uv.v, uv.width, uv.height, uv.depth);
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
	for (const face of MODEL_FACES) {
		faces[face] = { texture: "cosmetic", uv: rects[face], rotation: 0 };
	}
	const [w, h, d] = boxSize;
	const spec: ModelSpec = {
		textures: [
			{
				name: "cosmetic",
				url: null,
				width: textureWidth,
				height: textureHeight,
			},
		],
		elements: [
			{
				from: [-w / 2, -h / 2, -d / 2],
				to: [w / 2, h / 2, d / 2],
				faces,
			},
		],
	};
	const geometry = buildModelGeometry(spec).get("cosmetic");
	if (!geometry) throw new Error("Failed to build cosmetic geometry");
	return geometry;
}

function normalizeFrames(frames: number): number {
	if (!Number.isFinite(frames)) {
		throw new RangeError(`Invalid frames ${frames}`);
	}
	return Math.max(1, Math.floor(frames));
}

function normalizeFrame(frame: number, frames: number): number {
	if (!Number.isFinite(frame)) return 0;
	return ((Math.floor(frame) % frames) + frames) % frames;
}

function normalizeTicks(ticksPerFrame: number): number {
	if (!Number.isFinite(ticksPerFrame) || ticksPerFrame <= 0) {
		throw new RangeError(`Invalid ticksPerFrame ${ticksPerFrame}`);
	}
	return ticksPerFrame;
}

function attachSafe<T>(promise: Promise<T>): Promise<T> {
	// Fire-and-forget legacy-style callers shouldn't crash with unhandled
	// rejections; awaiting the returned promise still reports errors.
	promise.catch(() => {});
	return promise;
}

abstract class BaseCosmetic implements Disposable {
	public readonly object = new Group();
	protected readonly scope: Scope;
	protected readonly resources: Resources;
	protected readonly requestRender: () => void;
	protected readonly latest: LatestTask;
	protected readonly material: MeshLambertMaterial;
	protected readonly uniforms: FrameUniforms;
	protected frames: number;
	protected frame: number;
	protected ticksPerFrame: number | null;
	protected texture: Texture | null = null;
	protected source: TextureSource | null = null;
	protected geometry: BufferGeometry | null = null;
	protected readonly disposables: (() => void)[] = [];

	public ready: Promise<void> = Promise.resolve();

	constructor(
		services: CosmeticServices,
		options: {
			frames?: number;
			frame?: number;
			ticksPerFrame?: number | null;
			visible?: boolean;
			scale?: number;
			position?: Vec3;
			rotation?: Vec3;
		},
	) {
		this.scope = services.scope.add(new Scope());
		this.resources = services.resources;
		this.requestRender = services.requestRender ?? (() => {});
		this.latest = new LatestTask(this.scope);
		this.frames = normalizeFrames(options.frames ?? 1);
		this.frame = normalizeFrame(options.frame ?? 0, this.frames);
		this.ticksPerFrame = options.ticksPerFrame ?? null;
		this.uniforms = {
			uFrame: { value: this.frame },
			uFrames: { value: this.frames },
		};
		this.material = createFrameMaterial(
			true,
			true,
			DEFAULT_ALPHA_TEST,
			this.uniforms,
		);
		this.material.visible = false;
		this.object.visible = options.visible ?? true;
		if (options.scale !== undefined) {
			this.object.scale.setScalar(options.scale);
		}
		if (options.position) {
			this.object.position.set(...options.position);
		}
		if (options.rotation) {
			this.object.rotation.set(...options.rotation);
		}

		this.scope.defer(() => {
			for (const dispose of this.disposables) dispose();
			this.disposables.length = 0;
			this.texture?.dispose();
			this.texture = null;
			this.material.dispose();
		});
	}

	public get bounds(): Bounds3 {
		return getObjectBounds(this.object);
	}

	public get disposed(): boolean {
		return this.scope.disposed;
	}

	public getFrames(): number {
		return this.frames;
	}

	public getFrame(): number {
		return this.frame;
	}

	public setFrames(frames: number): void {
		const next = normalizeFrames(frames);
		if (next === this.frames) return;
		this.frames = next;
		this.frame = normalizeFrame(this.frame, next);
		this.uniforms.uFrames.value = next;
		this.uniforms.uFrame.value = this.frame;
		this.requestRender();
	}

	public get isPlaying(): boolean {
		return this.ticksPerFrame !== null;
	}

	public setFrame(frame: number): void {
		const next = normalizeFrame(frame, this.frames);
		if (next === this.frame) return;
		this.frame = next;
		this.uniforms.uFrame.value = next;
		this.requestRender();
	}

	public play(ticksPerFrame = 1): void {
		this.ticksPerFrame = normalizeTicks(ticksPerFrame);
		this.requestRender();
	}

	public pause(): void {
		this.ticksPerFrame = null;
	}

	public updateAnimation(timeMs: number): void {
		if (this.ticksPerFrame === null || this.frames <= 1) return;
		const speed = 20 / this.ticksPerFrame;
		const next = normalizeFrame(
			Math.floor((timeMs / 1000) * speed),
			this.frames,
		);
		if (next === this.frame) return;
		this.frame = next;
		this.uniforms.uFrame.value = next;
	}

	public setVisible(visible: boolean): void {
		this.object.visible = visible;
		this.requestRender();
	}

	public setPosition(position: Vec3): void {
		this.object.position.set(...position);
		this.requestRender();
	}

	public setRotation(rotation: Vec3): void {
		this.object.rotation.set(...rotation);
		this.requestRender();
	}

	public setScale(scale: number): void {
		this.object.scale.setScalar(scale);
		this.requestRender();
	}

	public async dispose(): Promise<void> {
		this.object.removeFromParent();
		await this.scope.dispose();
		this.requestRender();
	}

	protected applyFrameState(frames: number, frame: number): void {
		this.frames = frames;
		this.frame = normalizeFrame(frame, frames);
		this.uniforms.uFrame.value = this.frame;
		this.uniforms.uFrames.value = frames;
	}

	protected async replaceCosmeticTexture(
		source: TextureSource | null,
		options: { frames?: number } = {},
		prepare?: (raw: RawImage, frames: number) => RawImage,
	): Promise<void> {
		const task = this.latest.run(async (signal) => {
			const frames = normalizeFrames(options.frames ?? this.frames);

			if (source === null) {
				this.applyFrameState(frames, this.frame);
				const old = this.texture;
				this.texture = null;
				this.source = null;
				this.material.map = null;
				this.material.visible = false;
				this.material.needsUpdate = true;
				old?.dispose();
				this.requestRender();
				return;
			}

			const raw = await this.resources.loadImage(source, { signal });
			const prepared = prepare ? prepare(raw, frames) : raw;
			const texture = await this.resources.createTexture(prepared, {
				srgb: true,
				magFilter: "nearest",
				minFilter: "linear",
				signal,
			});
			if (signal.aborted) {
				texture.dispose();
				throw signal.reason;
			}
			const old = this.texture;
			this.applyFrameState(frames, this.frame);
			this.texture = texture;
			this.source = source;
			this.material.map = texture;
			this.material.visible = true;
			this.material.needsUpdate = true;
			old?.dispose();
			this.requestRender();
		});

		attachSafe(task);
		return task;
	}
}

export class Cloak extends BaseCosmetic {
	private angle = 0;

	constructor(services: CosmeticServices, options: CloakOptions = {}) {
		super(services, options);
		this.object.name = "Cloak";

		const data = createCosmeticGeometry(
			{ u: 0, v: 0, width: 10, height: 16, depth: 1 },
			[10, 16, 1],
			22,
			17,
		);
		const geometry = makeGeometry(data);
		this.geometry = geometry;
		this.disposables.push(() => geometry.dispose());

		const mesh = new Mesh(geometry, this.material);
		mesh.scale.set(-1, 1, -1);
		mesh.position.set(0, -8, 0.5);
		mesh.castShadow = false;
		mesh.receiveShadow = false;
		this.object.add(mesh);

		this.setAngle(options.angle ?? 0.5);
		if (options.rotation) this.object.rotation.set(...options.rotation);

		if (options.texture !== undefined) {
			this.ready = attachSafe(
				this.setTexture(options.texture, {
					frames: options.frames ?? this.frames,
				}),
			);
		}
	}

	public setTexture(
		source: TextureSource | null,
		options: { frames?: number } = {},
	): Promise<void> {
		return this.replaceCosmeticTexture(source, options, (raw, frames) =>
			formatCloakFrames(raw, frames),
		);
	}

	public setAngle(angle: number): void {
		const clamped = Math.min(Math.max(angle, 0), Math.PI);
		this.angle = clamped;
		this.object.rotation.x = -clamped;
		this.requestRender();
	}

	public getAngle(): number {
		return this.angle;
	}
}

export class Elytra extends BaseCosmetic {
	private readonly leftGroup: Group;
	private readonly rightGroup: Group;
	private spread = 0;

	constructor(services: CosmeticServices, options: ElytraOptions = {}) {
		super(services, options);
		this.object.name = "Elytra";

		const data = createCosmeticGeometry(
			{ u: 22, v: 0, width: 10, height: 20, depth: 2 },
			[10, 20, 2],
			64,
			32,
		);
		const geometry = makeGeometry(data);
		this.geometry = geometry;
		this.disposables.push(() => geometry.dispose());

		const rightMesh = new Mesh(geometry, this.material);
		rightMesh.position.set(-5, -10, 0);
		rightMesh.scale.set(-1, 1, 1);
		this.rightGroup = new Group();
		this.rightGroup.add(rightMesh);
		this.rightGroup.position.set(4, 0, 0);
		this.rightGroup.rotation.set(0, -0.1, 0.26);

		const leftMesh = new Mesh(geometry, this.material);
		leftMesh.position.set(5, -10, 0);
		this.leftGroup = new Group();
		this.leftGroup.add(leftMesh);
		this.leftGroup.position.set(-4, 0, 0);
		this.leftGroup.rotation.set(0, 0.1, -0.26);

		const inner = new Group();
		inner.add(this.leftGroup, this.rightGroup);
		inner.rotation.set(-0.3, 0, 0);
		this.object.add(inner);

		this.setSpread(options.spread ?? 0);

		if (options.texture !== undefined) {
			this.ready = attachSafe(
				this.setTexture(options.texture, {
					frames: options.frames ?? this.frames,
				}),
			);
		}
	}

	public setTexture(
		source: TextureSource | null,
		options: { frames?: number } = {},
	): Promise<void> {
		return this.replaceCosmeticTexture(source, options);
	}

	public setSpread(spread: number): void {
		const clamped = Math.min(Math.max(spread, 0), 1);
		this.spread = clamped;
		this.rightGroup.rotation.z = 0.26 + clamped;
		this.leftGroup.rotation.z = -0.26 - clamped;
		this.requestRender();
	}

	public getSpread(): number {
		return this.spread;
	}
}

function createDefaultSkin(): RawImage {
	return normalizeSkin(createRawImage(64, 32, [128, 128, 128, 255]));
}

/**
 * Minecraft player rig, cosmetics, accessories and skin handling.
 */
export class Player implements Disposable {
	public readonly object = new Group();

	private readonly scope: Scope;
	private readonly resources: Resources;
	private readonly requestRender: () => void;
	private readonly partMap = new Map<PlayerPartId, PlayerPart>();
	private readonly accessories = new Map<string, AccessoryEntry>();
	private readonly skinTask: LatestTask;
	private readonly initialSkin: Promise<void>;

	private readonly baseMaterial: MeshLambertMaterial;
	private readonly overlayMaterial: MeshLambertMaterial;
	private skinTexture: Texture | null = null;
	private readonly geometries: BufferGeometry[] = [];
	private readonly armGeometries = new Map<
		PlayerPartId,
		{ normal: BufferGeometry; slim: BufferGeometry }
	>();

	private readonly cloak: Cloak;
	private readonly elytra: Elytra;

	private slimValue = false;
	private rotationYValue = 0.5;
	private idleAnimationValue = false;
	private backEquipmentValue: BackEquipment = "both";
	private castShadowValue = false;
	private receiveShadowValue = false;

	private constructor(services: PlayerServices, options: PlayerOptions) {
		this.scope = services.scope.add(new Scope());
		this.resources = services.resources;
		this.requestRender = services.requestRender ?? (() => {});
		this.skinTask = new LatestTask(this.scope);

		this.castShadowValue = options.castShadow ?? false;
		this.receiveShadowValue = options.receiveShadow ?? false;
		this.rotationYValue = options.rotationY ?? 0.5;
		this.object.name = "Root";
		this.object.rotation.y = this.rotationYValue;

		this.baseMaterial = new MeshLambertMaterial({ side: FrontSide });
		this.overlayMaterial = new MeshLambertMaterial({
			side: DoubleSide,
			transparent: true,
			alphaTest: DEFAULT_ALPHA_TEST,
		});

		this.buildRig(options.slim ?? false);
		this.idleAnimationValue = options.idleAnimation ?? false;

		this.cloak = new Cloak(
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: this.requestRender,
			},
			options.cloak ?? {},
		);
		this.cloak.object.position.set(0, 6, 2);
		this.partMap.get("body")!.mesh.add(this.cloak.object);

		this.elytra = new Elytra(
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: this.requestRender,
			},
			options.elytra ?? {},
		);
		this.elytra.object.position.set(0, 6, 3);
		this.partMap.get("body")!.mesh.add(this.elytra.object);

		this.setBackEquipment(options.backEquipment ?? "both");

		this.initialSkin = this.setSkin(
			options.skin !== undefined ? options.skin : createDefaultSkin(),
		);

		this.scope.defer(() => {
			this.object.removeFromParent();
			for (const geometry of this.geometries) geometry.dispose();
			this.geometries.length = 0;
			this.armGeometries.clear();
			this.baseMaterial.dispose();
			this.overlayMaterial.dispose();
			this.skinTexture?.dispose();
			this.skinTexture = null;
			this.accessories.clear();
			this.partMap.clear();
		});
	}

	public static async create(
		services: PlayerServices,
		options: PlayerOptions = {},
	): Promise<Player> {
		const player = new Player(services, options);
		try {
			await Promise.all([
				player.initialSkin,
				player.cloak.ready,
				player.elytra.ready,
			]);
			player.applyShadowsToTree();
			player.requestRender();
			return player;
		} catch (error) {
			await player.dispose();
			throw error;
		}
	}

	public get parts(): ReadonlyMap<PlayerPartId, PlayerPart> {
		return this.partMap;
	}

	public get disposed(): boolean {
		return this.scope.disposed;
	}

	public get bounds(): Bounds3 {
		return getObjectBounds(this.object);
	}

	public get slim(): boolean {
		return this.slimValue;
	}

	public get rotationY(): number {
		return this.rotationYValue;
	}

	public getCloak(): Cloak {
		return this.cloak;
	}

	public getElytra(): Elytra {
		return this.elytra;
	}

	public getPart(id: PlayerPartId): PlayerPart {
		const part = this.partMap.get(id);
		if (!part) throw new Error(`Unknown player part "${id}"`);
		return part;
	}

	public setRotationY(rotationY: number): void {
		this.rotationYValue = rotationY;
		this.object.rotation.y = rotationY;
		this.requestRender();
	}

	public setSlim(slim: boolean): void {
		if (slim === this.slimValue) return;
		this.slimValue = slim;

		const definitions = new Map(
			getPlayerPartDefinitions(slim).map((def) => [def.id, def]),
		);
		for (const id of [
			"armLeft",
			"armRight",
			"sleeveLeft",
			"sleeveRight",
		] as const) {
			const geometry = this.armGeometries.get(id);
			const part = this.partMap.get(id);
			const def = definitions.get(id);
			if (geometry && part && def) {
				part.mesh.geometry = slim ? geometry.slim : geometry.normal;
			}
		}
		for (const id of ["armLeft", "armRight"] as const) {
			const part = this.partMap.get(id);
			const def = definitions.get(id);
			if (part && def) {
				part.pivot.position.set(...def.pivotOffset);
			}
		}
		this.requestRender();
	}

	public setSkin(skin: SkinSource): Promise<void> {
		const task = this.skinTask.run(async (signal) => {
			const raw =
				typeof skin === "string"
					? await this.resources.loadImage(skin, { signal })
					: skin;
			const normalized = normalizeSkin(raw);
			const texture = await this.resources.createTexture(normalized, {
				srgb: true,
				magFilter: "nearest",
				minFilter: "linear",
				signal,
			});
			if (signal.aborted) {
				texture.dispose();
				throw signal.reason;
			}

			const old = this.skinTexture;
			this.skinTexture = texture;
			this.baseMaterial.map = texture;
			this.baseMaterial.needsUpdate = true;
			this.overlayMaterial.map = texture;
			this.overlayMaterial.needsUpdate = true;
			old?.dispose();
			this.requestRender();
		});
		attachSafe(task);
		return task;
	}

	public setAnimation(animation: "idle" | null): void {
		this.idleAnimationValue = animation === "idle";
		this.requestRender();
	}

	public get animation(): "idle" | null {
		return this.idleAnimationValue ? "idle" : null;
	}

	public setBackEquipment(equipment: BackEquipment): void {
		this.backEquipmentValue = equipment;
		this.cloak.object.visible = equipment === "cloak" || equipment === "both";
		this.elytra.object.visible = equipment === "elytra" || equipment === "both";
		this.requestRender();
	}

	public get backEquipment(): BackEquipment {
		return this.backEquipmentValue;
	}

	public setShadowOptions(castShadow: boolean, receiveShadow: boolean): void {
		this.castShadowValue = castShadow;
		this.receiveShadowValue = receiveShadow;
		this.applyShadowsToTree();
		this.requestRender();
	}

	public getShadowOptions(): {
		readonly castShadow: boolean;
		readonly receiveShadow: boolean;
	} {
		return {
			castShadow: this.castShadowValue,
			receiveShadow: this.receiveShadowValue,
		};
	}

	public async addAccessory(
		spec: ModelSpec,
		options: AccessoryOptions,
	): Promise<Model> {
		if (this.scope.disposed) {
			throw createAbortError("Player has been disposed");
		}
		const { key, attachTo = "body", ...modelOptions } = options;
		if (!key) throw new Error("Accessory key is required");
		if (this.accessories.has(key)) {
			throw new Error(`Accessory "${key}" is already loaded`);
		}
		const part = this.getPart(attachTo);

		const model = await Model.create(
			spec,
			{
				resources: this.resources,
				scope: this.scope,
				requestRender: this.requestRender,
			},
			{
				srgb: true,
				...modelOptions,
				castShadow: modelOptions.castShadow ?? this.castShadowValue,
				receiveShadow: modelOptions.receiveShadow ?? this.receiveShadowValue,
			},
		);

		if (this.scope.disposed || this.accessories.has(key)) {
			await model.dispose();
			if (this.scope.disposed) {
				throw createAbortError("Player has been disposed");
			}
			throw new Error(`Accessory "${key}" is already loaded`);
		}

		this.accessories.set(key, { model, attachTo });
		part.container.add(model.object);
		this.requestRender();
		return model;
	}

	public setAccessoryAttachment(key: string, attachTo: PlayerPartId): void {
		const entry = this.accessories.get(key);
		if (!entry) throw new Error(`Accessory "${key}" is not loaded`);
		if (entry.attachTo === attachTo) return;
		const part = this.getPart(attachTo);
		part.container.add(entry.model.object);
		entry.attachTo = attachTo;
		this.requestRender();
	}

	public async removeAccessory(key: string): Promise<void> {
		const entry = this.accessories.get(key);
		if (!entry) return;
		this.accessories.delete(key);
		await entry.model.dispose();
		this.requestRender();
	}

	public getAccessory(key: string): Model | undefined {
		return this.accessories.get(key)?.model;
	}

	public getAccessories(): ReadonlyMap<string, Model> {
		const result = new Map<string, Model>();
		for (const [key, entry] of this.accessories) {
			result.set(key, entry.model);
		}
		return result;
	}

	public updateAnimation(timeMs: number): void {
		if (this.idleAnimationValue) {
			const t = timeMs;
			const leftArm = this.partMap.get("armLeft")!;
			leftArm.pivot.rotation.set(
				Math.sin(t / 1000) / 10,
				0,
				(Math.sin(t / 1000) / 2 + 0.5) / -15,
			);
			const rightArm = this.partMap.get("armRight")!;
			rightArm.pivot.rotation.set(
				Math.sin(t / 1000) / -10,
				0,
				(Math.sin(t / 1000) / 2 + 0.5) / 15,
			);
			const head = this.partMap.get("head")!;
			head.pivot.rotation.set(
				Math.sin(t / 2500) / 15,
				Math.sin(t / 2000) / 10,
				0,
			);
		}

		for (const [key, entry] of this.accessories) {
			if (entry.model.disposed) {
				this.accessories.delete(key);
				continue;
			}
			entry.model.updateAnimation(timeMs);
		}
		this.cloak.updateAnimation(timeMs);
		this.elytra.updateAnimation(timeMs);
	}

	public async dispose(): Promise<void> {
		this.object.removeFromParent();
		await this.scope.dispose();
		this.requestRender();
	}

	private buildRig(slim: boolean): void {
		const normalDefs = getPlayerPartDefinitions(false);
		const slimDefs = new Map(
			getPlayerPartDefinitions(true).map((def) => [def.id, def]),
		);

		for (const def of normalDefs) {
			const normalGeometry = makeGeometry(buildPlayerPartGeometry(def));
			this.geometries.push(normalGeometry);

			let geometry = normalGeometry;
			if (
				def.id === "armLeft" ||
				def.id === "armRight" ||
				def.id === "sleeveLeft" ||
				def.id === "sleeveRight"
			) {
				const slimDef = slimDefs.get(def.id)!;
				const slimGeometry = makeGeometry(buildPlayerPartGeometry(slimDef));
				this.geometries.push(slimGeometry);
				this.armGeometries.set(def.id, {
					normal: normalGeometry,
					slim: slimGeometry,
				});
				if (slim) geometry = slimGeometry;
			}

			const pivot = new Group();
			const effectiveDef =
				slim && this.isArmPart(def.id) ? (slimDefs.get(def.id) ?? def) : def;
			pivot.position.set(...effectiveDef.pivotOffset);
			const container = new Group();
			container.position.set(...effectiveDef.containerOffset);
			const material =
				def.layer === "base" ? this.baseMaterial : this.overlayMaterial;
			const mesh = new Mesh(geometry, material);
			container.add(mesh);
			pivot.add(container);

			const parent = def.parent ? this.partMap.get(def.parent) : undefined;
			if (parent) {
				parent.mesh.add(pivot);
			} else {
				this.object.add(pivot);
			}

			this.partMap.set(def.id, new PlayerPart(def.id, pivot, container, mesh));
		}

		this.slimValue = slim;
	}

	private isArmPart(id: PlayerPartId): boolean {
		return (
			id === "armLeft" ||
			id === "armRight" ||
			id === "sleeveLeft" ||
			id === "sleeveRight"
		);
	}

	private applyShadowsToTree(): void {
		this.object.traverse((child) => {
			if (child instanceof Mesh) {
				child.castShadow = this.castShadowValue;
				child.receiveShadow = this.receiveShadowValue;
			}
		});
	}
}
