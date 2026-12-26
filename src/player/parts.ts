import {
	MODEL_FACES,
	boxUvLayout,
	buildModelGeometry,
	type GeometryData,
	type ModelFace,
	type ModelFaceUv,
	type ModelSpec,
	type Vec3,
} from "../model/spec.js";

export const PLAYER_PART_IDS = [
	"body",
	"jacket",
	"head",
	"hat",
	"armRight",
	"sleeveRight",
	"armLeft",
	"sleeveLeft",
	"legLeft",
	"trouserLeft",
	"legRight",
	"trouserRight",
] as const;

export type PlayerPartId = (typeof PLAYER_PART_IDS)[number];

export type PlayerPartLayer = "base" | "overlay";

export interface UvBox {
	readonly u: number;
	readonly v: number;
	readonly width: number;
	readonly height: number;
	readonly depth: number;
}

export interface PlayerPartDefinition {
	readonly id: PlayerPartId;
	/** Parent part whose mesh owns this part's pivot; null means player root. */
	readonly parent: PlayerPartId | null;
	readonly layer: PlayerPartLayer;
	/** Pivot position in parent-mesh space (v1 ModelPart pivot.position). */
	readonly pivotOffset: Vec3;
	/** Container position in pivot space (v1 ModelPart container.position). */
	readonly containerOffset: Vec3;
	/** Rendered box dimensions (centered on the container origin). */
	readonly boxSize: Vec3;
	/** UV layout box dimensions in the 64x64 skin texture. */
	readonly uvBox: UvBox;
}

/**
 * Exact v1 player anatomy/transform layout. Existing accessory offsets are
 * defined against these container origins and pivots, so these numbers are
 * deliberate data compatibility, not arbitrary tuning.
 */
export function getPlayerPartDefinitions(
	slim: boolean,
): readonly PlayerPartDefinition[] {
	const armWidth = slim ? 3 : 4;
	const armPivotX = slim ? 5.5 : 6;

	return [
		{
			id: "body",
			parent: null,
			layer: "base",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [8, 12, 4],
			uvBox: { u: 16, v: 16, width: 8, height: 12, depth: 4 },
		},
		{
			id: "jacket",
			parent: "body",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [8.5, 12.5, 4.5],
			uvBox: { u: 16, v: 32, width: 8, height: 12, depth: 4 },
		},
		{
			id: "head",
			parent: "body",
			layer: "base",
			pivotOffset: [0, 6, 0],
			containerOffset: [0, 4, 0],
			boxSize: [8, 8, 8],
			uvBox: { u: 0, v: 0, width: 8, height: 8, depth: 8 },
		},
		{
			id: "hat",
			parent: "head",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [9, 9, 9],
			uvBox: { u: 32, v: 0, width: 8, height: 8, depth: 8 },
		},
		{
			id: "armRight",
			parent: "body",
			layer: "base",
			pivotOffset: [armPivotX, 4, 0],
			containerOffset: [0, -4, 0],
			boxSize: [armWidth, 12, 4],
			uvBox: { u: 40, v: 16, width: armWidth, height: 12, depth: 4 },
		},
		{
			id: "sleeveRight",
			parent: "armRight",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [armWidth + 0.5, 12.5, 5],
			uvBox: { u: 40, v: 32, width: armWidth, height: 12, depth: 4 },
		},
		{
			id: "armLeft",
			parent: "body",
			layer: "base",
			pivotOffset: [-armPivotX, 4, 0],
			containerOffset: [0, -4, 0],
			boxSize: [armWidth, 12, 4],
			uvBox: { u: 32, v: 48, width: armWidth, height: 12, depth: 4 },
		},
		{
			id: "sleeveLeft",
			parent: "armLeft",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [armWidth + 0.5, 12.5, 5],
			uvBox: { u: 48, v: 48, width: armWidth, height: 12, depth: 4 },
		},
		{
			id: "legLeft",
			parent: "body",
			layer: "base",
			pivotOffset: [-1.99, -6, 0],
			containerOffset: [0, -6, 0],
			boxSize: [4, 12, 4],
			uvBox: { u: 16, v: 48, width: 4, height: 12, depth: 4 },
		},
		{
			id: "trouserLeft",
			parent: "legLeft",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [4.5, 12.5, 4.5],
			uvBox: { u: 0, v: 48, width: 4, height: 12, depth: 4 },
		},
		{
			id: "legRight",
			parent: "body",
			layer: "base",
			pivotOffset: [1.99, -6, 0],
			containerOffset: [0, -6, 0],
			boxSize: [4, 12, 4],
			uvBox: { u: 0, v: 16, width: 4, height: 12, depth: 4 },
		},
		{
			id: "trouserRight",
			parent: "legRight",
			layer: "overlay",
			pivotOffset: [0, 0, 0],
			containerOffset: [0, 0, 0],
			boxSize: [4.5, 12.5, 4.5],
			uvBox: { u: 0, v: 32, width: 4, height: 12, depth: 4 },
		},
	];
}

/** Builds the skin geometry for one part (centered on its container origin). */
export function buildPlayerPartGeometry(
	definition: PlayerPartDefinition,
): GeometryData {
	const { uvBox, boxSize } = definition;
	const rects = boxUvLayout(
		uvBox.u,
		uvBox.v,
		uvBox.width,
		uvBox.height,
		uvBox.depth,
	);
	const faces: Partial<Record<ModelFace, ModelFaceUv>> = {};
	for (const face of MODEL_FACES) {
		faces[face] = {
			texture: "skin",
			uv: rects[face],
			rotation: 0,
		};
	}

	const [w, h, d] = boxSize;
	const spec: ModelSpec = {
		textures: [{ name: "skin", url: null, width: 64, height: 64 }],
		elements: [
			{
				from: [-w / 2, -h / 2, -d / 2],
				to: [w / 2, h / 2, d / 2],
				faces,
			},
		],
	};

	const geometry = buildModelGeometry(spec).get("skin");
	if (!geometry) {
		throw new Error(
			`Failed to build geometry for player part ${definition.id}`,
		);
	}
	return geometry;
}
