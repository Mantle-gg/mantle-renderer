export interface RawImage {
	readonly width: number;
	readonly height: number;
	readonly data: Uint8ClampedArray;
}

type Rgba = readonly [number, number, number, number];

export function createRawImage(
	width: number,
	height: number,
	fill?: Rgba,
): RawImage {
	if (
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width <= 0 ||
		height <= 0
	) {
		throw new RangeError(`Invalid image size ${width}x${height}`);
	}

	const data = new Uint8ClampedArray(width * height * 4);

	if (fill) {
		const [r, g, b, a] = fill;
		for (let i = 0; i < data.length; i += 4) {
			data[i] = r;
			data[i + 1] = g;
			data[i + 2] = b;
			data[i + 3] = a;
		}
	}

	return { width, height, data };
}

export function cloneRawImage(image: RawImage): RawImage {
	return {
		width: image.width,
		height: image.height,
		data: new Uint8ClampedArray(image.data),
	};
}

/** Converts bottom-up pixels (WebGL readPixels) to top-down. */
export function flipImageY(image: RawImage): RawImage {
	const { width, height, data } = image;
	const rowBytes = width * 4;
	const output = new Uint8ClampedArray(data.length);

	for (let y = 0; y < height; y++) {
		const srcStart = y * rowBytes;
		const dstStart = (height - 1 - y) * rowBytes;
		output.set(data.subarray(srcStart, srcStart + rowBytes), dstStart);
	}

	return { width, height, data: output };
}

export function cropRawImage(
	image: RawImage,
	x: number,
	y: number,
	width: number,
	height: number,
): RawImage {
	if (
		!Number.isInteger(x) ||
		!Number.isInteger(y) ||
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		x < 0 ||
		y < 0 ||
		width <= 0 ||
		height <= 0 ||
		x + width > image.width ||
		y + height > image.height
	) {
		throw new RangeError(
			`Crop ${x},${y} ${width}x${height} outside ${image.width}x${image.height} image`,
		);
	}

	const output = createRawImage(width, height);
	const rowBytes = width * 4;

	for (let row = 0; row < height; row++) {
		const srcStart = ((y + row) * image.width + x) * 4;
		output.data.set(
			image.data.subarray(srcStart, srcStart + rowBytes),
			row * rowBytes,
		);
	}

	return output;
}

/** Splits a vertically stacked sprite sheet (frames stacked in Y). */
export function sliceFrames(image: RawImage, frames: number): RawImage[] {
	if (!Number.isInteger(frames) || frames < 1 || image.height % frames !== 0) {
		throw new RangeError(
			`Cannot split ${image.width}x${image.height} image into ${frames} frames`,
		);
	}

	const frameHeight = image.height / frames;
	const result: RawImage[] = [];
	for (let i = 0; i < frames; i++) {
		result.push(
			cropRawImage(image, 0, i * frameHeight, image.width, frameHeight),
		);
	}
	return result;
}

function copyRegion(
	source: RawImage,
	sourceX: number,
	sourceY: number,
	width: number,
	height: number,
	target: RawImage,
	targetX: number,
	targetY: number,
): void {
	const rowBytes = width * 4;
	for (let row = 0; row < height; row++) {
		const srcStart = ((sourceY + row) * source.width + sourceX) * 4;
		const dstStart = ((targetY + row) * target.width + targetX) * 4;
		target.data.set(
			source.data.subarray(srcStart, srcStart + rowBytes),
			dstStart,
		);
	}
}

function forceOpaque(
	image: RawImage,
	x: number,
	y: number,
	width: number,
	height: number,
): void {
	const rowBytes = width * 4;
	for (let row = 0; row < height; row++) {
		const start = ((y + row) * image.width + x) * 4;
		const end = start + rowBytes;
		for (let i = start + 3; i < end; i += 4) {
			image.data[i] = 255;
		}
	}
}

// Base-layer rectangles in the 64x64 skin layout. Overlay regions keep their alpha.
const BASE_REGIONS: readonly (readonly [number, number, number, number])[] = [
	[8, 0, 16, 8], // head top
	[0, 8, 32, 8], // rest of head
	[4, 16, 8, 4], // right leg top
	[20, 16, 16, 4], // body top
	[44, 16, 8, 4], // right arm top
	[0, 20, 56, 12], // right leg, body, right arm
	[20, 48, 8, 4], // left leg top
	[36, 48, 8, 4], // left arm top
	[16, 52, 32, 12], // left leg and left arm
];

/**
 * Normalizes a 64x32 (legacy) or 64x64 skin into 64x64:
 * - derives left limbs from the right limbs for legacy skins
 * - makes base-layer pixels opaque
 * - preserves overlay alpha
 */
export function normalizeSkin(input: RawImage): RawImage {
	if (input.width !== 64 || (input.height !== 32 && input.height !== 64)) {
		throw new Error(
			`Invalid skin size ${input.width}x${input.height}; expected 64x32 or 64x64`,
		);
	}

	const output = createRawImage(64, 64);

	// Top half is shared by both formats (head, body, right limbs).
	copyRegion(input, 0, 0, 64, 32, output, 0, 0);

	if (input.height === 64) {
		copyRegion(input, 0, 32, 64, 32, output, 0, 32);
	} else {
		// Legacy 64x32 skin: mirror right limbs into the left limb regions.
		copyRegion(input, 4, 16, 8, 4, output, 20, 48); // left leg top
		copyRegion(input, 0, 20, 16, 12, output, 16, 52); // left leg
		copyRegion(input, 44, 16, 8, 4, output, 36, 48); // left arm top
		copyRegion(input, 40, 20, 16, 12, output, 32, 52); // left arm
	}

	for (const [x, y, width, height] of BASE_REGIONS) {
		forceOpaque(output, x, y, width, height);
	}

	return output;
}

/**
 * Packs equally sized images into a grid, row-major, returning a new image.
 * Empty cells are left transparent.
 */
export function composeImages(
	images: readonly RawImage[],
	options: { readonly columns: number },
): RawImage {
	if (images.length === 0) {
		throw new RangeError("composeImages requires at least one image");
	}
	const columns = options.columns;
	if (!Number.isInteger(columns) || columns < 1) {
		throw new RangeError(`Invalid column count ${columns}`);
	}
	const first = images[0]!;
	for (const image of images) {
		if (image.width !== first.width || image.height !== first.height) {
			throw new RangeError("All images must have the same dimensions");
		}
	}
	const rows = Math.ceil(images.length / columns);
	const output = createRawImage(first.width * columns, first.height * rows);
	const rowBytes = first.width * 4;

	images.forEach((image, index) => {
		const column = index % columns;
		const row = Math.floor(index / columns);
		const destX = column * first.width;
		const destY = row * first.height;
		for (let y = 0; y < first.height; y++) {
			const srcStart = y * rowBytes;
			const dstStart = ((destY + y) * output.width + destX) * 4;
			output.data.set(
				image.data.subarray(srcStart, srcStart + rowBytes),
				dstStart,
			);
		}
	});

	return output;
}

/**
 * Converts Minecraft cloak textures into tightly packed 22x17 frames stacked
 * in Y. Supports the modern 64x32-per-frame layout and the legacy 22x17 one,
 * including integer HD scales.
 */
export function formatCloakFrames(input: RawImage, frames: number): RawImage {
	if (!Number.isInteger(frames) || frames < 1 || input.height % frames !== 0) {
		throw new Error(
			`Invalid cloak frame count ${frames} for ${input.width}x${input.height}`,
		);
	}

	const frameHeight = input.height / frames;
	let cropWidth: number;
	let cropHeight: number;
	let scale: number;

	if (input.width * 32 === frameHeight * 64) {
		// Modern layout: each source frame is 64x32; the usable cloak is 22x17 at the top-left.
		scale = input.width / 64;
		cropWidth = 22 * scale;
		cropHeight = 17 * scale;
	} else if (input.width * 17 === frameHeight * 22) {
		// Legacy layout: each source frame is already 22x17.
		scale = input.width / 22;
		cropWidth = input.width;
		cropHeight = frameHeight;
	} else {
		throw new Error(
			`Invalid cloak format ${input.width}x${input.height} for ${frames} frame(s)`,
		);
	}

	if (
		!Number.isInteger(cropWidth) ||
		!Number.isInteger(cropHeight) ||
		!Number.isInteger(scale)
	) {
		throw new Error(
			`Invalid cloak dimensions ${input.width}x${input.height} for ${frames} frame(s)`,
		);
	}

	const output = createRawImage(cropWidth, cropHeight * frames);
	for (let i = 0; i < frames; i++) {
		copyRegion(
			input,
			0,
			i * frameHeight,
			cropWidth,
			cropHeight,
			output,
			0,
			i * cropHeight,
		);
	}

	return output;
}
