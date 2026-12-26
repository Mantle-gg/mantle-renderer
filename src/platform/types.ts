import type { RawImage } from "../core/image.js";

export type ImageFormat = "png" | "jpeg";

/**
 * Minimal canvas shape shared by browser canvases and the Node render surface.
 * Kept intentionally loose: Three is cast at the boundary.
 */
export interface CanvasLike {
	width: number;
	height: number;
	readonly style?: { width?: string; height?: string };
	getContext(contextId: string, options?: unknown): unknown;
	addEventListener?(type: string, listener: (...args: any[]) => void): void;
	removeEventListener?(type: string, listener: (...args: any[]) => void): void;
}

export interface RenderSurfaceOptions {
	canvas?: CanvasLike;
	width: number;
	height: number;
	alpha: boolean;
	antialias: boolean;
	preserveDrawingBuffer: boolean;
	powerPreference: WebGLPowerPreference;
}

export interface RenderSurface {
	readonly canvas: CanvasLike;
	readonly gl: WebGL2RenderingContext;
	/** Makes this GL context current before GPU work (needed by multi-context Node backends). */
	activate?(): void;
	dispose(): void;
}

export interface Platform {
	readonly name: string;

	devicePixelRatio(): number;

	fetchBytes(url: string, signal: AbortSignal): Promise<Uint8Array>;

	/** Decode any supported image (PNG/JPEG/WebP/GIF) to top-down RGBA pixels. */
	decodeImage(bytes: Uint8Array, signal?: AbortSignal): Promise<RawImage>;

	/** Encode top-down RGBA pixels to PNG or JPEG. Quality is 0..1 for JPEG. */
	encodeImage(
		image: RawImage,
		format: ImageFormat,
		quality?: number,
		signal?: AbortSignal,
	): Promise<Uint8Array>;

	createSurface(options: RenderSurfaceOptions): Promise<RenderSurface>;
}

let activePlatform: Platform | null = null;

/** Returns the platform registered by an entry point, if any. The renderer falls back to BrowserPlatform. */
export function getPlatform(): Platform | null {
	return activePlatform;
}

export function setPlatform(platform: Platform | null): void {
	activePlatform = platform;
}
