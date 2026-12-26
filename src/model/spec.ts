export type Vec2 = readonly [number, number];
export type Vec3 = readonly [number, number, number];

export type ModelFace = "up" | "down" | "north" | "south" | "east" | "west";

export const MODEL_FACES: readonly ModelFace[] = [
	"up",
	"down",
	"north",
	"south",
	"east",
	"west",
];

export type ModelAxis = "x" | "y" | "z";

export interface ModelRotation {
	readonly origin: Vec3;
	readonly axis: ModelAxis;
	/** Rotation angle in degrees, right-handed around axis. */
	readonly angle: number;
}

/** [x1, y1, x2, y2] in texture units (top-left origin). Coordinates may be reversed. */
export type UvRect = readonly [number, number, number, number];

export interface ModelFaceUv {
	readonly texture: string;
	readonly uv: UvRect;
	/** Clockwise rotation in degrees (multiples of 90). */
	readonly rotation: number;
}

export interface ModelElement {
	readonly from: Vec3;
	readonly to: Vec3;
	readonly rotation?: ModelRotation;
	readonly faces: Partial<Record<ModelFace, ModelFaceUv>>;
}

export interface ModelTexture {
	readonly name: string;
	readonly url: string | null;
	/** UV coordinate space width: 16 for block models, 64 for player skins. */
	readonly width: number;
	readonly height: number;
}

export interface ModelSpec {
	readonly textures: readonly ModelTexture[];
	readonly elements: readonly ModelElement[];
}

export interface Bounds3 {
	readonly min: Vec3;
	readonly max: Vec3;
}

export interface GeometryData {
	readonly positions: Float32Array;
	readonly normals: Float32Array;
	readonly uvs: Float32Array;
	readonly indices: Uint16Array | Uint32Array;
	readonly bounds: Bounds3;
}

/** Corners in image coordinates (top-left origin): [bottom-left, bottom-right, top-right, top-left]. */
export type UvQuad = readonly [Vec2, Vec2, Vec2, Vec2];

/**
 * Converts a face UV rectangle into normalized corners of a top-down image.
 * Rotation follows Minecraft's clockwise 90-degree steps.
 */
export function faceQuadFromRect(
	rect: UvRect,
	textureWidth: number,
	textureHeight: number,
	rotationDegrees = 0,
): UvQuad {
	if (!(textureWidth > 0) || !(textureHeight > 0)) {
		throw new RangeError(
			`Invalid texture size ${textureWidth}x${textureHeight}`,
		);
	}

	const [x1, y1, x2, y2] = rect;
	const corners: [Vec2, Vec2, Vec2, Vec2] = [
		[x1 / textureWidth, y2 / textureHeight],
		[x2 / textureWidth, y2 / textureHeight],
		[x2 / textureWidth, y1 / textureHeight],
		[x1 / textureWidth, y1 / textureHeight],
	];

	const steps = ((Math.round(rotationDegrees / 90) % 4) + 4) % 4;
	if (steps === 0) return corners;

	return [
		corners[steps % 4]!,
		corners[(1 + steps) % 4]!,
		corners[(2 + steps) % 4]!,
		corners[(3 + steps) % 4]!,
	];
}

/**
 * Standard Minecraft box-UV unwrap for a box of size (width, height, depth)
 * placed at atlas position (u, v). Rects are in the same order/sign convention
 * the v1 renderer used, including reversed coordinates on up/down faces.
 */
export function boxUvLayout(
	u: number,
	v: number,
	width: number,
	height: number,
	depth: number,
): Record<ModelFace, UvRect> {
	const w = width;
	const h = height;
	const d = depth;

	return {
		up: [u + w + d, v + d, u + d, v],
		down: [u + w * 2 + d, v, u + w + d, v + d],
		east: [u, v + d, u + d, v + d + h],
		north: [u + d, v + d, u + w + d, v + d + h],
		west: [u + w + d, v + d, u + w + d * 2, v + h + d],
		south: [u + w + d * 2, v + d, u + w * 2 + d * 2, v + h + d],
	};
}

interface FaceShape {
	readonly normal: Vec3;
	/** BoxGeometry-compatible vertex order: [v0, v1, v2, v3]. */
	readonly corners: readonly [Vec3, Vec3, Vec3, Vec3];
}

const FACE_SHAPES: Record<ModelFace, FaceShape> = {
	east: {
		normal: [1, 0, 0],
		corners: [
			[1, 1, 1],
			[1, 1, -1],
			[1, -1, 1],
			[1, -1, -1],
		],
	},
	west: {
		normal: [-1, 0, 0],
		corners: [
			[-1, 1, -1],
			[-1, 1, 1],
			[-1, -1, -1],
			[-1, -1, 1],
		],
	},
	up: {
		normal: [0, 1, 0],
		corners: [
			[-1, 1, -1],
			[1, 1, -1],
			[-1, 1, 1],
			[1, 1, 1],
		],
	},
	down: {
		normal: [0, -1, 0],
		corners: [
			[-1, -1, 1],
			[1, -1, 1],
			[-1, -1, -1],
			[1, -1, -1],
		],
	},
	south: {
		normal: [0, 0, 1],
		corners: [
			[-1, 1, 1],
			[1, 1, 1],
			[-1, -1, 1],
			[1, -1, 1],
		],
	},
	north: {
		normal: [0, 0, -1],
		corners: [
			[1, 1, -1],
			[-1, 1, -1],
			[1, -1, -1],
			[-1, -1, -1],
		],
	},
};

type Mat3 = readonly [Vec3, Vec3, Vec3];

function createRotationMatrix(rotation: ModelRotation): Mat3 {
	const radians = (rotation.angle * Math.PI) / 180;
	const c = Math.cos(radians);
	const s = Math.sin(radians);

	switch (rotation.axis) {
		case "x":
			return [
				[1, 0, 0],
				[0, c, -s],
				[0, s, c],
			];
		case "y":
			return [
				[c, 0, s],
				[0, 1, 0],
				[-s, 0, c],
			];
		case "z":
			return [
				[c, -s, 0],
				[s, c, 0],
				[0, 0, 1],
			];
	}
}

function applyMatrix(matrix: Mat3, vector: Vec3): Vec3 {
	const [x, y, z] = vector;
	const [a00, a01, a02] = matrix[0];
	const [a10, a11, a12] = matrix[1];
	const [a20, a21, a22] = matrix[2];

	return [
		a00 * x + a01 * y + a02 * z,
		a10 * x + a11 * y + a12 * z,
		a20 * x + a21 * y + a22 * z,
	];
}

interface Bucket {
	positions: number[];
	normals: number[];
	uvs: number[];
	indices: number[];
	minX: number;
	minY: number;
	minZ: number;
	maxX: number;
	maxY: number;
	maxZ: number;
}

function createBucket(): Bucket {
	return {
		positions: [],
		normals: [],
		uvs: [],
		indices: [],
		minX: Infinity,
		minY: Infinity,
		minZ: Infinity,
		maxX: -Infinity,
		maxY: -Infinity,
		maxZ: -Infinity,
	};
}

function includePoint(bucket: Bucket, point: Vec3): void {
	const [x, y, z] = point;
	if (x < bucket.minX) bucket.minX = x;
	if (y < bucket.minY) bucket.minY = y;
	if (z < bucket.minZ) bucket.minZ = z;
	if (x > bucket.maxX) bucket.maxX = x;
	if (y > bucket.maxY) bucket.maxY = y;
	if (z > bucket.maxZ) bucket.maxZ = z;
}

// BoxGeometry per-face UV vertex order matches old orderUvs: [TL, TR, BL, BR]
// when quad is indexed as [BL, BR, TR, TL].
const UV_ORDER = [3, 2, 0, 1] as const;

/**
 * Expands elements so no dimension is smaller than epsilon, preserving each
 * element's center. Useful for zero-thickness cosmetic elements that would
 * otherwise z-fight.
 */
export function avoidZFighting(spec: ModelSpec, epsilon = 0.001): ModelSpec {
	if (!(epsilon > 0)) {
		throw new RangeError(`Invalid z-fighting epsilon ${epsilon}`);
	}

	return {
		...spec,
		elements: spec.elements.map((element) => {
			const [fx, fy, fz] = element.from;
			const [tx, ty, tz] = element.to;

			const cx = (fx + tx) / 2;
			const cy = (fy + ty) / 2;
			const cz = (fz + tz) / 2;
			const sx = Math.max(Math.abs(tx - fx), epsilon);
			const sy = Math.max(Math.abs(ty - fy), epsilon);
			const sz = Math.max(Math.abs(tz - fz), epsilon);

			return {
				...element,
				from: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
				to: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
			};
		}),
	};
}

/**
 * Compiles all elements into one merged geometry per referenced texture.
 * Element rotations are baked into positions and normals.
 */
export function buildModelGeometry(spec: ModelSpec): Map<string, GeometryData> {
	const textures = new Map<string, ModelTexture>();
	for (const texture of spec.textures) {
		textures.set(texture.name, texture);
	}

	const buckets = new Map<string, Bucket>();

	for (const element of spec.elements) {
		const [fx, fy, fz] = element.from;
		const [tx, ty, tz] = element.to;

		const minX = Math.min(fx, tx);
		const minY = Math.min(fy, ty);
		const minZ = Math.min(fz, tz);
		const maxX = Math.max(fx, tx);
		const maxY = Math.max(fy, ty);
		const maxZ = Math.max(fz, tz);

		const centerX = (minX + maxX) / 2;
		const centerY = (minY + maxY) / 2;
		const centerZ = (minZ + maxZ) / 2;
		const halfX = (maxX - minX) / 2;
		const halfY = (maxY - minY) / 2;
		const halfZ = (maxZ - minZ) / 2;

		const rotation = element.rotation;
		const matrix = rotation ? createRotationMatrix(rotation) : null;
		const [originX, originY, originZ] = rotation
			? rotation.origin
			: ([0, 0, 0] as const);

		const transformPoint = (point: Vec3): Vec3 => {
			if (!matrix) return point;
			const rotated = applyMatrix(matrix, [
				point[0] - originX,
				point[1] - originY,
				point[2] - originZ,
			]);
			return [rotated[0] + originX, rotated[1] + originY, rotated[2] + originZ];
		};

		for (const face of MODEL_FACES) {
			const faceUv = element.faces[face];
			if (!faceUv) continue;

			const texture = textures.get(faceUv.texture);
			if (!texture) {
				throw new Error(`Unknown texture "${faceUv.texture}" on ${face} face`);
			}

			let bucket = buckets.get(texture.name);
			if (!bucket) {
				bucket = createBucket();
				buckets.set(texture.name, bucket);
			}

			const quad = faceQuadFromRect(
				faceUv.uv,
				texture.width,
				texture.height,
				faceUv.rotation,
			);
			const shape = FACE_SHAPES[face];
			const normal = matrix ? applyMatrix(matrix, shape.normal) : shape.normal;

			const vertexOffset = bucket.positions.length / 3;

			for (let i = 0; i < 4; i++) {
				const sign = shape.corners[i]!;
				const local: Vec3 = [
					centerX + sign[0] * halfX,
					centerY + sign[1] * halfY,
					centerZ + sign[2] * halfZ,
				];
				const world = transformPoint(local);

				bucket.positions.push(world[0], world[1], world[2]);
				bucket.normals.push(normal[0], normal[1], normal[2]);

				const uv = quad[UV_ORDER[i]!]!;
				bucket.uvs.push(uv[0], uv[1]);

				includePoint(bucket, world);
			}

			bucket.indices.push(
				vertexOffset,
				vertexOffset + 2,
				vertexOffset + 1,
				vertexOffset + 2,
				vertexOffset + 3,
				vertexOffset + 1,
			);
		}
	}

	const result = new Map<string, GeometryData>();

	for (const [name, bucket] of buckets) {
		const vertexCount = bucket.positions.length / 3;
		const indices =
			vertexCount > 65535
				? new Uint32Array(bucket.indices)
				: new Uint16Array(bucket.indices);

		result.set(name, {
			positions: new Float32Array(bucket.positions),
			normals: new Float32Array(bucket.normals),
			uvs: new Float32Array(bucket.uvs),
			indices,
			bounds: {
				min: [bucket.minX, bucket.minY, bucket.minZ],
				max: [bucket.maxX, bucket.maxY, bucket.maxZ],
			},
		});
	}

	return result;
}
