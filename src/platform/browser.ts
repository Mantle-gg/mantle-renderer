import { createAbortError } from "../core/lifecycle.js";
import type { RawImage } from "../core/image.js";
import type {
	CanvasLike,
	ImageFormat,
	Platform,
	RenderSurface,
	RenderSurfaceOptions,
} from "./types.js";

/** Converts a top-down RawImage into an HTML canvas (browser only). */
export function rawImageToCanvas(image: RawImage): HTMLCanvasElement {
	if (typeof document === "undefined") {
		throw new Error("rawImageToCanvas requires a DOM environment");
	}

	const canvas = document.createElement("canvas");
	canvas.width = image.width;
	canvas.height = image.height;
	const context = canvas.getContext("2d");
	if (!context) {
		throw new Error("Could not create a canvas 2D context");
	}

	const imageData = context.createImageData(image.width, image.height);
	imageData.data.set(image.data);
	context.putImageData(imageData, 0, 0);
	return canvas;
}

export class BrowserPlatform implements Platform {
	public readonly name = "browser";

	public devicePixelRatio(): number {
		const ratio = (globalThis as { devicePixelRatio?: unknown })
			.devicePixelRatio;
		return typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0
			? ratio
			: 1;
	}

	public async createSurface(
		options: RenderSurfaceOptions,
	): Promise<RenderSurface> {
		let canvas: CanvasLike;

		if (options.canvas) {
			canvas = options.canvas;
		} else {
			if (typeof document === "undefined") {
				throw new Error(
					"BrowserPlatform needs a canvas. Pass one in options.canvas, or use mantle-renderer/node in Node.",
				);
			}
			canvas = document.createElement("canvas");
		}

		canvas.width = options.width;
		canvas.height = options.height;

		const attributes: WebGLContextAttributes = {
			alpha: options.alpha,
			antialias: options.antialias,
			depth: true,
			stencil: false,
			premultipliedAlpha: true,
			preserveDrawingBuffer: options.preserveDrawingBuffer,
			powerPreference: options.powerPreference,
			failIfMajorPerformanceCaveat: false,
			desynchronized: false,
		};

		const gl = canvas.getContext(
			"webgl2",
			attributes,
		) as WebGL2RenderingContext | null;
		if (!gl) {
			throw new Error(
				"Could not create a WebGL2 context. The device/browser may not support WebGL2 or GPU access is disabled.",
			);
		}

		const loseContextExtension = gl.getExtension("WEBGL_lose_context");

		return {
			canvas,
			gl,
			dispose: () => {
				// Releases the GPU context promptly instead of waiting for GC.
				if (!gl.isContextLost()) {
					loseContextExtension?.loseContext();
				}
			},
		};
	}

	public async fetchBytes(
		url: string,
		signal: AbortSignal,
	): Promise<Uint8Array> {
		if (typeof fetch !== "function") {
			throw new Error("fetch is not available in this environment");
		}

		const response = await fetch(url, { signal });
		if (!response.ok) {
			throw new Error(
				`Failed to load ${url}: ${response.status} ${response.statusText}`,
			);
		}

		return new Uint8Array(await response.arrayBuffer());
	}

	public async decodeImage(
		bytes: Uint8Array,
		signal?: AbortSignal,
	): Promise<RawImage> {
		if (typeof createImageBitmap !== "function") {
			throw new Error("createImageBitmap is not available in this browser");
		}

		throwIfAborted(signal);

		const mimeType = sniffImageType(bytes);
		const blob = new Blob([bytes as unknown as BlobPart], { type: mimeType });
		const bitmap = await createImageBitmap(blob);

		try {
			throwIfAborted(signal);

			if (bitmap.width <= 0 || bitmap.height <= 0) {
				throw new Error("Decoded image is empty");
			}

			const context = create2dContext(bitmap.width, bitmap.height);
			context.drawImage(bitmap, 0, 0);
			const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);

			return {
				width: bitmap.width,
				height: bitmap.height,
				data: imageData.data,
			};
		} finally {
			bitmap.close();
		}
	}

	public async encodeImage(
		image: RawImage,
		format: ImageFormat,
		quality?: number,
		signal?: AbortSignal,
	): Promise<Uint8Array> {
		throwIfAborted(signal);

		const mimeType = format === "jpeg" ? "image/jpeg" : "image/png";
		const blob = await renderImageToBlob(image, mimeType, quality);

		throwIfAborted(signal);

		return new Uint8Array(await blob.arrayBuffer());
	}
}

type Any2dContext =
	CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function create2dContext(width: number, height: number): Any2dContext {
	// willReadFrequently keeps the canvas CPU-backed for getImageData/putImageData.
	if (typeof OffscreenCanvas !== "undefined") {
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) {
			throw new Error("Could not create an OffscreenCanvas 2D context");
		}
		return context;
	}

	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) {
			throw new Error("Could not create a canvas 2D context");
		}
		return context;
	}

	throw new Error(
		"No 2D canvas implementation is available in this environment",
	);
}

function putImageData(context: Any2dContext, image: RawImage): void {
	const imageData = context.createImageData(image.width, image.height);
	imageData.data.set(image.data);
	context.putImageData(imageData, 0, 0);
}

async function renderImageToBlob(
	image: RawImage,
	mimeType: string,
	quality: number | undefined,
): Promise<Blob> {
	if (typeof OffscreenCanvas !== "undefined") {
		const canvas = new OffscreenCanvas(image.width, image.height);
		const context = canvas.getContext("2d");
		if (!context) {
			throw new Error("Could not create an OffscreenCanvas 2D context");
		}
		putImageData(context, image);
		return canvas.convertToBlob(
			quality === undefined ? { type: mimeType } : { type: mimeType, quality },
		);
	}

	if (typeof document !== "undefined") {
		const canvas = document.createElement("canvas");
		canvas.width = image.width;
		canvas.height = image.height;
		const context = canvas.getContext("2d");
		if (!context) {
			throw new Error("Could not create a canvas 2D context");
		}
		putImageData(context, image);

		return new Promise<Blob>((resolve, reject) => {
			canvas.toBlob(
				(blob) => {
					if (blob) resolve(blob);
					else reject(new Error("Failed to encode image"));
				},
				mimeType,
				quality,
			);
		});
	}

	throw new Error("No canvas encoder is available in this environment");
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw signal.reason ?? createAbortError();
	}
}

function sniffImageType(bytes: Uint8Array): string {
	if (
		bytes.length >= 8 &&
		bytes[0] === 0x89 &&
		bytes[1] === 0x50 &&
		bytes[2] === 0x4e &&
		bytes[3] === 0x47 &&
		bytes[4] === 0x0d &&
		bytes[5] === 0x0a &&
		bytes[6] === 0x1a &&
		bytes[7] === 0x0a
	) {
		return "image/png";
	}

	if (
		bytes.length >= 3 &&
		bytes[0] === 0xff &&
		bytes[1] === 0xd8 &&
		bytes[2] === 0xff
	) {
		return "image/jpeg";
	}

	if (
		bytes.length >= 6 &&
		bytes[0] === 0x47 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x38
	) {
		return "image/gif";
	}

	if (
		bytes.length >= 12 &&
		bytes[0] === 0x52 &&
		bytes[1] === 0x49 &&
		bytes[2] === 0x46 &&
		bytes[3] === 0x46 &&
		bytes[8] === 0x57 &&
		bytes[9] === 0x45 &&
		bytes[10] === 0x42 &&
		bytes[11] === 0x50
	) {
		return "image/webp";
	}

	return "";
}
