import {
	MODEL_FACES,
	type ModelAxis,
	type ModelElement,
	type ModelFace,
	type ModelFaceUv,
	type ModelRotation,
	type ModelSpec,
	type ModelTexture,
	type UvRect,
	type Vec3,
} from "./spec.js";

export interface JavaModelRotationJson {
	readonly origin?: readonly number[];
	readonly axis: string;
	readonly angle: number;
}

export interface JavaFaceJson {
	readonly uv?: readonly number[];
	readonly texture: string;
	readonly rotation?: number;
	readonly cullface?: string;
	readonly tintindex?: number;
}

export interface JavaElementJson {
	readonly from: readonly number[];
	readonly to: readonly number[];
	readonly rotation?: JavaModelRotationJson;
	readonly faces?: Readonly<Record<string, JavaFaceJson>>;
	readonly shade?: boolean;
}

export interface JavaBlockModelJson {
	readonly parent?: string;
	readonly textures?: Readonly<Record<string, string>>;
	readonly elements?: readonly JavaElementJson[];
}

export type JavaBlockModelLoader = (
	modelId: string,
) => JavaBlockModelJson | Promise<JavaBlockModelJson>;

export interface ParseJavaBlockModelOptions {
	/**
	 * URL for resolved texture references:
	 * - string: same URL for every texture
	 * - function: maps a resolved reference like "minecraft:block/stone" to a URL (or null)
	 * - omitted: urls are null
	 */
	readonly textureUrl?: string | ((textureReference: string) => string | null);
}

const DEFAULT_FACE_UV: UvRect = [0, 0, 16, 16];
const BLOCK_TEXTURE_SIZE = 16;

/**
 * Converts a single Java block model JSON (parent inheritance already merged,
 * or a standalone model) into a ModelSpec. Ignores `parent`; use
 * loadJavaBlockModel for parent resolution.
 */
export function parseJavaBlockModel(
	json: JavaBlockModelJson,
	options: ParseJavaBlockModelOptions = {},
): ModelSpec {
	const textureVariables = json.textures ?? {};
	const textureByReference = new Map<string, ModelTexture>();
	const elements: ModelElement[] = [];

	for (const elementJson of json.elements ?? []) {
		const from = toVec3(elementJson.from, "element.from");
		const to = toVec3(elementJson.to, "element.to");

		let rotation: ModelRotation | undefined;
		if (elementJson.rotation) {
			const rawAxis = elementJson.rotation.axis.toLowerCase();
			if (rawAxis !== "x" && rawAxis !== "y" && rawAxis !== "z") {
				throw new Error(
					`Unsupported model rotation axis "${elementJson.rotation.axis}"`,
				);
			}
			const axis: ModelAxis = rawAxis;
			rotation = {
				origin: toVec3(
					elementJson.rotation.origin ?? [8, 8, 8],
					"rotation.origin",
				),
				axis,
				angle: elementJson.rotation.angle,
			};
		}

		const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
		const facesJson = elementJson.faces ?? {};

		for (const face of MODEL_FACES) {
			const faceJson = facesJson[face];
			if (!faceJson) continue;

			const reference = resolveTextureReference(
				faceJson.texture,
				textureVariables,
			);

			if (!textureByReference.has(reference)) {
				textureByReference.set(reference, {
					name: reference,
					url: resolveTextureUrl(reference, options.textureUrl),
					width: BLOCK_TEXTURE_SIZE,
					height: BLOCK_TEXTURE_SIZE,
				});
			}

			const uv = faceJson.uv
				? toUv(faceJson.uv, `element.faces.${face}.uv`)
				: DEFAULT_FACE_UV;
			const uvRotation = faceJson.rotation ?? 0;

			faces[face] = {
				texture: reference,
				uv,
				rotation: uvRotation,
			};
		}

		elements.push({
			from,
			to,
			faces,
			...(rotation ? { rotation } : {}),
		});
	}

	return {
		textures: [...textureByReference.values()],
		elements,
	};
}

/**
 * Loads a model (object or id) and resolves its parent chain through `loader`.
 * Child textures override parent textures; child elements replace parent
 * elements when present.
 */
export async function loadJavaBlockModel(
	model: JavaBlockModelJson | string,
	loader: JavaBlockModelLoader,
	options: ParseJavaBlockModelOptions = {},
): Promise<ModelSpec> {
	const visited = new Set<string>();

	const resolved =
		typeof model === "string"
			? await loadModelWithParents(model, loader, visited)
			: await resolveParents(model, loader, visited);

	return parseJavaBlockModel(resolved, options);
}

async function loadModelWithParents(
	id: string,
	loader: JavaBlockModelLoader,
	visited: Set<string>,
): Promise<JavaBlockModelJson> {
	if (visited.has(id)) {
		throw new Error(`Circular model parent chain at "${id}"`);
	}
	visited.add(id);
	const json = await loader(id);
	return resolveParents(json, loader, visited);
}

async function resolveParents(
	json: JavaBlockModelJson,
	loader: JavaBlockModelLoader,
	visited: Set<string>,
): Promise<JavaBlockModelJson> {
	if (!json.parent) return json;

	const parentId = json.parent;
	if (visited.has(parentId)) {
		throw new Error(`Circular model parent chain at "${parentId}"`);
	}
	visited.add(parentId);

	const parentJson = await loader(parentId);
	const resolvedParent = await resolveParents(parentJson, loader, visited);

	const elements =
		json.elements !== undefined ? json.elements : resolvedParent.elements;

	return {
		textures: {
			...(resolvedParent.textures ?? {}),
			...(json.textures ?? {}),
		},
		...(elements !== undefined ? { elements } : {}),
	};
}

function resolveTextureReference(
	texture: string,
	textures: Readonly<Record<string, string>>,
): string {
	let current = texture;
	const seen = new Set<string>();

	while (current.startsWith("#")) {
		const key = current.slice(1);
		if (seen.has(key)) {
			throw new Error(`Circular texture reference "#${key}"`);
		}
		seen.add(key);

		const next = textures[key];
		if (next === undefined) {
			throw new Error(`Unknown texture variable "${current}"`);
		}
		current = next;
	}

	if (current.length === 0) {
		throw new Error("Empty texture reference");
	}

	return current;
}

function resolveTextureUrl(
	reference: string,
	option: ParseJavaBlockModelOptions["textureUrl"],
): string | null {
	if (typeof option === "string") return option;
	if (typeof option === "function") return option(reference) ?? null;
	return null;
}

function toVec3(value: readonly number[], label: string): Vec3 {
	if (
		!Array.isArray(value) ||
		value.length < 3 ||
		typeof value[0] !== "number" ||
		typeof value[1] !== "number" ||
		typeof value[2] !== "number"
	) {
		throw new Error(`Invalid ${label}: expected three numbers`);
	}
	return [value[0], value[1], value[2]];
}

function toUv(
	value: readonly number[],
	label: string,
): readonly [number, number, number, number] {
	if (
		!Array.isArray(value) ||
		value.length < 4 ||
		typeof value[0] !== "number" ||
		typeof value[1] !== "number" ||
		typeof value[2] !== "number" ||
		typeof value[3] !== "number"
	) {
		throw new Error(`Invalid ${label}: expected four numbers`);
	}
	return [value[0], value[1], value[2], value[3]];
}
