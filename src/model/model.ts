import {
	Box3,
	BufferAttribute,
	BufferGeometry,
	DoubleSide,
	FrontSide,
	Group,
	Material,
	Mesh,
	MeshLambertMaterial,
	MeshNormalMaterial,
	Texture,
	Vector3,
	type Object3D,
} from "three";

import type { RawImage } from "../core/image.js";
import { LatestTask, Scope, type Disposable } from "../core/lifecycle.js";
import type { Resources, TextureSource } from "../renderer/resources.js";
import {
	buildModelGeometry,
	type Bounds3,
	type ModelSpec,
	type Vec3,
} from "./spec.js";

export type TextureReplacement = string | RawImage | null;

export interface ModelOptions {
	/** Per-texture source overrides keyed by ModelTexture.name. */
	readonly textures?: Readonly<Record<string, TextureSource | null>>;
	readonly frames?: number;
	readonly frame?: number;
	readonly ticksPerFrame?: number | null;
	readonly srgb?: boolean;
	readonly doubleSided?: boolean;
	readonly transparent?: boolean;
	readonly alphaTest?: number;
	readonly offset?: Vec3;
	readonly scale?: number;
	readonly mirror?: boolean;
	readonly castShadow?: boolean;
	readonly receiveShadow?: boolean;
	readonly name?: string;
}

export interface ModelContext {
	readonly resources: Resources;
	readonly scope: Scope;
	readonly requestRender?: () => void;
}

export interface ModelTextureInfo {
	readonly material: Material;
	readonly texture: Texture | null;
	readonly source: string | null;
	readonly srgb: boolean;
}

export interface FrameUniforms {
	readonly uFrame: { value: number };
	readonly uFrames: { value: number };
}

interface TextureEntry {
	readonly name: string;
	material: MeshLambertMaterial;
	readonly normalMaterial: MeshNormalMaterial;
	readonly uniforms: FrameUniforms;
	texture: Texture | null;
	source: string | null;
	srgb: boolean;
	mesh: Mesh | null;
	latest: LatestTask | null;
}

const DEFAULT_ALPHA_TEST = 1e-5;

/** World-space bounds of an Object3D's renderable geometry. */
export function getObjectBounds(object: Object3D): Bounds3 {
	object.updateWorldMatrix(true, true);
	const box = new Box3().setFromObject(object);
	if (!Number.isFinite(box.min.x) || !Number.isFinite(box.max.x)) {
		return {
			min: [0, 0, 0],
			max: [0, 0, 0],
		};
	}
	return {
		min: [box.min.x, box.min.y, box.min.z],
		max: [box.max.x, box.max.y, box.max.z],
	};
}

/**
 * Compiled Java/accessory/standalone model. Geometry is batched into one mesh
 * per texture; frame-sheet animation is handled in the shader so changing
 * frame/frame count is O(1) and does not re-upload textures or geometry.
 */
export class Model implements Disposable {
	private readonly root = new Group();
	private readonly offsetGroup = new Group();
	private readonly entries = new Map<string, TextureEntry>();
	private readonly textureOrder: string[] = [];
	private readonly disposables: (() => void)[] = [];
	private readonly scope: Scope;
	private readonly resources: Resources;
	private readonly requestRender: () => void;

	private frames: number;
	private frame: number;
	private ticksPerFrame: number | null;
	private scaleValue: number;
	private mirror: boolean;

	private constructor(
		context: ModelContext,
		scope: Scope,
		options: ModelOptions,
	) {
		this.scope = scope;
		this.resources = context.resources;
		this.requestRender = context.requestRender ?? (() => {});
		this.frames = normalizeFrames(options.frames ?? 1);
		this.frame = normalizeFrame(options.frame ?? 0, this.frames);
		this.ticksPerFrame = options.ticksPerFrame ?? null;
		this.scaleValue = options.scale ?? 1;
		this.mirror = options.mirror ?? false;

		this.root.name = options.name ?? "Model";
		this.root.add(this.offsetGroup);
		this.applyOffset(options.offset ?? [0, 0, 0]);
		this.applyScale();

		this.scope.defer(() => {
			for (const dispose of this.disposables) dispose();
			this.disposables.length = 0;
		});
	}

	public static async create(
		spec: ModelSpec,
		context: ModelContext,
		options: ModelOptions = {},
	): Promise<Model> {
		const scope = context.scope.add(new Scope());
		const model = new Model(context, scope, options);

		try {
			await model.build(spec, options);
			return model;
		} catch (error) {
			await scope.dispose();
			throw error;
		}
	}

	public get object(): Group {
		return this.root;
	}

	public get bounds(): Bounds3 {
		return getObjectBounds(this.root);
	}

	public get disposed(): boolean {
		return this.scope.disposed;
	}

	public get textureNames(): readonly string[] {
		return this.textureOrder;
	}

	public getFrames(): number {
		return this.frames;
	}

	public getFrame(): number {
		return this.frame;
	}

	public get isPlaying(): boolean {
		return this.ticksPerFrame !== null;
	}

	public getTextures(): Readonly<Record<string, ModelTextureInfo>> {
		const record: Record<string, ModelTextureInfo> = {};
		for (const [name, entry] of this.entries) {
			record[name] = {
				material: entry.texture ? entry.material : entry.normalMaterial,
				texture: entry.texture,
				source: entry.source,
				srgb: entry.srgb,
			};
		}
		return record;
	}

	public setFrame(frame: number): void {
		const next = normalizeFrame(frame, this.frames);
		if (next === this.frame) return;
		this.frame = next;
		this.applyFrameUniforms();
		this.requestRender();
	}

	public setFrames(frames: number): void {
		const nextFrames = normalizeFrames(frames);
		if (nextFrames === this.frames) return;
		this.frames = nextFrames;
		this.frame = normalizeFrame(this.frame, nextFrames);
		for (const entry of this.entries.values()) {
			entry.uniforms.uFrames.value = nextFrames;
		}
		this.applyFrameUniforms();
		this.requestRender();
	}

	public play(ticksPerFrame = 1): void {
		if (!Number.isFinite(ticksPerFrame) || ticksPerFrame <= 0) {
			throw new RangeError(`Invalid ticksPerFrame ${ticksPerFrame}`);
		}
		this.ticksPerFrame = ticksPerFrame;
		this.requestRender();
	}

	public pause(): void {
		this.ticksPerFrame = null;
	}

	public updateAnimation(timeMs: number): void {
		if (this.ticksPerFrame === null || this.frames <= 1) return;
		const speed = 20 / this.ticksPerFrame;
		const raw = Math.floor((timeMs / 1000) * speed);
		const next = normalizeFrame(raw, this.frames);
		if (next === this.frame) return;
		this.frame = next;
		this.applyFrameUniforms();
	}

	public setOffset(offset: Vec3): void {
		this.applyOffset(offset);
		this.requestRender();
	}

	public setPosition(position: Vec3): void {
		this.root.position.set(position[0], position[1], position[2]);
		this.requestRender();
	}

	public setRotation(rotation: Vec3): void {
		this.root.rotation.set(rotation[0], rotation[1], rotation[2]);
		this.requestRender();
	}

	public setScale(scale: number): void {
		if (!Number.isFinite(scale) || scale === 0) {
			throw new RangeError(`Invalid scale ${scale}`);
		}
		this.scaleValue = Math.abs(scale);
		this.applyScale();
		this.requestRender();
	}

	public setMirror(mirror: boolean): void {
		if (mirror === this.mirror) return;
		this.mirror = mirror;
		this.applyScale();
		this.requestRender();
	}

	public setShadowOptions(castShadow: boolean, receiveShadow: boolean): void {
		for (const entry of this.entries.values()) {
			if (!entry.mesh) continue;
			entry.mesh.castShadow = castShadow;
			entry.mesh.receiveShadow = receiveShadow;
		}
		this.requestRender();
	}

	public setVisible(visible: boolean): void {
		this.root.visible = visible;
		this.requestRender();
	}

	/**
	 * Replaces a texture by name or declaration index. Loads first, then swaps
	 * so a failed/missing URL leaves the previous texture intact. Starting a
	 * new replacement for the same texture cancels/supersedes the old one.
	 */
	public replaceTexture(
		nameOrIndex: string | number,
		source: TextureReplacement,
		options: { srgb?: boolean } = {},
	): Promise<void> {
		const name =
			typeof nameOrIndex === "number"
				? this.textureOrder[nameOrIndex]
				: nameOrIndex;
		const entry = name !== undefined ? this.entries.get(name) : undefined;
		if (!entry) {
			return Promise.reject(
				new Error(`Texture "${String(nameOrIndex)}" not found`),
			);
		}

		entry.latest ??= new LatestTask(this.scope);
		const task = entry.latest.run(async (signal) => {
			const srgb = options.srgb ?? entry.srgb;
			if (source === null) {
				const old = entry.texture;
				entry.texture = null;
				entry.source = null;
				entry.srgb = srgb;
				entry.material.map = null;
				entry.material.needsUpdate = true;
				entry.material.name = "";
				if (entry.mesh) entry.mesh.material = entry.normalMaterial;
				old?.dispose();
				this.requestRender();
				return;
			}

			const texture = await this.resources.createTexture(source, {
				srgb,
				magFilter: "nearest",
				minFilter: "nearest",
				signal,
			});

			if (signal.aborted) {
				texture.dispose();
				throw signal.reason;
			}

			const old = entry.texture;
			entry.texture = texture;
			entry.source = typeof source === "string" ? source : null;
			entry.srgb = srgb;
			entry.material.map = texture;
			entry.material.needsUpdate = true;
			entry.material.name = entry.source ?? "";
			if (entry.mesh) entry.mesh.material = entry.material;
			old?.dispose();
			this.requestRender();
		});

		// Fire-and-forget callers shouldn't produce unhandled rejections; awaiting
		// the returned promise still receives failures.
		task.catch(() => {});
		return task;
	}

	public async dispose(): Promise<void> {
		this.root.removeFromParent();
		await this.scope.dispose();
		this.requestRender();
	}

	private async build(spec: ModelSpec, options: ModelOptions): Promise<void> {
		const srgb = options.srgb ?? true;
		const doubleSided = options.doubleSided ?? true;
		const transparent = options.transparent ?? true;
		const alphaTest = options.alphaTest ?? DEFAULT_ALPHA_TEST;
		const overrides = options.textures ?? {};

		const geometryByTexture = buildModelGeometry(spec);

		for (const textureSpec of spec.textures) {
			const key = textureSpec.name;
			this.textureOrder.push(key);

			const overridden = Object.prototype.hasOwnProperty.call(overrides, key);
			const source = overridden ? (overrides[key] ?? null) : textureSpec.url;
			const uniforms: FrameUniforms = {
				uFrame: { value: this.frame },
				uFrames: { value: this.frames },
			};
			const material = createFrameMaterial(
				doubleSided,
				transparent,
				alphaTest,
				uniforms,
			);
			const normalMaterial = new MeshNormalMaterial();
			const entry: TextureEntry = {
				name: key,
				material,
				normalMaterial,
				uniforms,
				texture: null,
				source: null,
				srgb,
				mesh: null,
				latest: null,
			};
			this.entries.set(key, entry);
			this.disposables.push(() => {
				entry.material.dispose();
				entry.normalMaterial.dispose();
				entry.texture?.dispose();
				entry.mesh = null;
			});

			if (source !== null) {
				const texture = await this.resources.createTexture(source, {
					srgb,
					magFilter: "nearest",
					minFilter: "nearest",
					signal: this.scope.signal,
				});
				entry.texture = texture;
				entry.source = typeof source === "string" ? source : null;
				material.map = texture;
				material.name = entry.source ?? "";
				material.needsUpdate = true;
			}
		}

		// If a geometry references a texture not declared in spec.textures,
		// buildModelGeometry already threw. Geometry for each texture becomes one
		// merged mesh.
		for (const [textureName, data] of geometryByTexture) {
			const entry = this.entries.get(textureName);
			if (!entry) {
				throw new Error(`Unknown texture "${textureName}"`);
			}

			const geometry = new BufferGeometry();
			geometry.setAttribute("position", new BufferAttribute(data.positions, 3));
			geometry.setAttribute("normal", new BufferAttribute(data.normals, 3));
			geometry.setAttribute("uv", new BufferAttribute(data.uvs, 2));
			geometry.setIndex(new BufferAttribute(data.indices, 1));
			geometry.boundingBox = new Box3(
				new Vector3(data.bounds.min[0], data.bounds.min[1], data.bounds.min[2]),
				new Vector3(data.bounds.max[0], data.bounds.max[1], data.bounds.max[2]),
			);
			geometry.computeBoundingSphere();

			const mesh = new Mesh(
				geometry,
				entry.texture ? entry.material : entry.normalMaterial,
			);
			mesh.castShadow = options.castShadow ?? false;
			mesh.receiveShadow = options.receiveShadow ?? false;
			entry.mesh = mesh;
			this.offsetGroup.add(mesh);

			this.disposables.push(() => {
				geometry.dispose();
			});
		}

		if (options.ticksPerFrame && options.ticksPerFrame > 0) {
			this.ticksPerFrame = options.ticksPerFrame;
		}
	}

	private applyOffset(offset: Vec3): void {
		this.offsetGroup.position.set(offset[0], offset[1], offset[2]);
	}

	private applyScale(): void {
		const x = this.mirror ? -this.scaleValue : this.scaleValue;
		this.root.scale.set(x, this.scaleValue, this.scaleValue);
	}

	private applyFrameUniforms(): void {
		for (const entry of this.entries.values()) {
			entry.uniforms.uFrame.value = this.frame;
			entry.uniforms.uFrames.value = this.frames;
		}
	}
}

export function createFrameMaterial(
	doubleSided: boolean,
	transparent: boolean,
	alphaTest: number,
	uniforms: FrameUniforms,
): MeshLambertMaterial {
	const material = new MeshLambertMaterial({
		color: 0xffffff,
		side: doubleSided ? DoubleSide : FrontSide,
		transparent,
		alphaTest,
	});

	material.onBeforeCompile = (shader) => {
		shader.uniforms.uFrame = uniforms.uFrame;
		shader.uniforms.uFrames = uniforms.uFrames;
		shader.vertexShader = shader.vertexShader
			.replace(
				"#include <common>",
				"#include <common>\nuniform float uFrame;\nuniform float uFrames;",
			)
			.replace(
				"#include <uv_vertex>",
				`#include <uv_vertex>
#ifdef USE_MAP
	vMapUv = vec2(vMapUv.x, (vMapUv.y + uFrame) / max(uFrames, 1.0));
#endif`,
			);
	};
	material.customProgramCacheKey = () => "mantle-frame-uv-v1";
	return material;
}

function normalizeFrames(frames: number): number {
	if (!Number.isFinite(frames))
		throw new RangeError(`Invalid frames ${frames}`);
	return Math.max(1, Math.floor(frames));
}

function normalizeFrame(frame: number, frames: number): number {
	if (!Number.isFinite(frame)) return 0;
	return ((Math.floor(frame) % frames) + frames) % frames;
}
