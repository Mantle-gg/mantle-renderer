import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import type { RawImage } from "../core/image.js";
import { createAbortError } from "../core/lifecycle.js";
import type {
	CanvasLike,
	ImageFormat,
	Platform,
	RenderSurface,
	RenderSurfaceOptions,
} from "./types.js";

interface CanvasApi {
	createCanvas(
		width: number,
		height: number,
	): {
		width: number;
		height: number;
		getContext(type: "2d"): {
			drawImage(image: unknown, x: number, y: number): void;
			getImageData(
				x: number,
				y: number,
				w: number,
				h: number,
			): { data: Uint8ClampedArray };
			createImageData(w: number, h: number): { data: Uint8ClampedArray };
			putImageData(data: unknown, x: number, y: number): void;
		} | null;
		toBuffer(mime?: string, config?: unknown): Uint8Array;
	};
	Image: new () => {
		width: number;
		height: number;
		src: Uint8Array | string;
		onload: (() => void) | null;
		onerror: ((error: unknown) => void) | null;
	};
}

interface WebGlNodeApi {
	createWebGL2Context(
		width: number,
		height: number,
		options?: Record<string, unknown>,
	): {
		canvas: {
			width: number;
			height: number;
			getContext(type: string): unknown;
		};
		gl: WebGL2RenderingContext;
		makeCurrent?: (() => void) | null;
		resize(width: number, height: number): boolean;
		destroy(): void;
	};
}

/**
 * Native Node platform. Uses `canvas` for 2D decode/encode and `webgl-node`
 * (EGL/GLES3 + ANGLE) for WebGL2 rendering, so no browser is required.
 */
export class NodePlatform implements Platform {
	public readonly name = "node";

	private canvasApiPromise: Promise<CanvasApi> | null = null;
	private webglApiPromise: Promise<WebGlNodeApi> | null = null;

	public devicePixelRatio(): number {
		return 1;
	}

	public async fetchBytes(
		url: string,
		signal: AbortSignal,
	): Promise<Uint8Array> {
		this.throwIfAborted(signal);

		if (
			url.startsWith("http://") ||
			url.startsWith("https://") ||
			url.startsWith("data:")
		) {
			if (typeof fetch !== "function") {
				throw new Error("fetch is not available in this Node runtime");
			}
			const response = await fetch(url, { signal });
			if (!response.ok) {
				throw new Error(
					`Failed to load ${url}: ${response.status} ${response.statusText}`,
				);
			}
			return new Uint8Array(await response.arrayBuffer());
		}

		const filePath = url.startsWith("file://") ? fileURLToPath(url) : url;
		const buffer = await readFile(filePath, { signal });
		return new Uint8Array(buffer);
	}

	public async decodeImage(
		bytes: Uint8Array,
		signal?: AbortSignal,
	): Promise<RawImage> {
		this.throwIfAborted(signal);
		const canvasApi = await this.loadCanvasApi();
		this.throwIfAborted(signal);

		const image = new canvasApi.Image();
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = (error: unknown) => {
				reject(
					error instanceof Error
						? error
						: new Error(
								typeof error === "string" ? error : "Failed to decode image",
							),
				);
			};
			image.src = Buffer.from(bytes);
		});
		this.throwIfAborted(signal);

		const width = image.width;
		const height = image.height;
		if (width <= 0 || height <= 0) {
			throw new Error("Decoded image is empty");
		}

		const canvas = canvasApi.createCanvas(width, height);
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Could not create a 2D context");
		context.drawImage(image, 0, 0);
		const imageData = context.getImageData(0, 0, width, height);
		return { width, height, data: imageData.data };
	}

	public async encodeImage(
		image: RawImage,
		format: ImageFormat,
		quality?: number,
		signal?: AbortSignal,
	): Promise<Uint8Array> {
		this.throwIfAborted(signal);
		const canvasApi = await this.loadCanvasApi();
		this.throwIfAborted(signal);

		const canvas = canvasApi.createCanvas(image.width, image.height);
		const context = canvas.getContext("2d");
		if (!context) throw new Error("Could not create a 2D context");
		const imageData = context.createImageData(image.width, image.height);
		imageData.data.set(image.data);
		context.putImageData(imageData, 0, 0);

		let buffer: Uint8Array;
		if (format === "jpeg") {
			buffer = canvas.toBuffer("image/jpeg", {
				quality: quality ?? 0.92,
			});
		} else {
			buffer = canvas.toBuffer("image/png");
		}
		this.throwIfAborted(signal);
		return new Uint8Array(buffer);
	}

	public async createSurface(
		options: RenderSurfaceOptions,
	): Promise<RenderSurface> {
		const webglApi = await this.loadWebglApi();
		const context = webglApi.createWebGL2Context(
			options.width,
			options.height,
			{
				antialias: options.antialias,
				alpha: options.alpha,
				preserveDrawingBuffer: options.preserveDrawingBuffer,
				powerPreference: options.powerPreference,
			},
		);
		context.makeCurrent?.();

		const sourceCanvas = context.canvas;
		const gl = context.gl;

		const canvas: CanvasLike = {
			get width() {
				return sourceCanvas.width;
			},
			set width(value: number) {
				if (value <= 0) return;
				if (sourceCanvas.width !== value) {
					sourceCanvas.width = value;
					context.resize(value, sourceCanvas.height);
				}
			},
			get height() {
				return sourceCanvas.height;
			},
			set height(value: number) {
				if (value <= 0) return;
				if (sourceCanvas.height !== value) {
					sourceCanvas.height = value;
					context.resize(sourceCanvas.width, value);
				}
			},
			style: {},
			addEventListener: () => {},
			removeEventListener: () => {},
			getContext: (type: string) =>
				type === "webgl2" ? gl : sourceCanvas.getContext(type),
		};

		return {
			canvas,
			gl,
			activate: () => {
				context.makeCurrent?.();
			},
			dispose: () => {
				try {
					context.destroy();
				} catch {
					// context may already be destroyed
				}
			},
		};
	}

	private async loadCanvasApi(): Promise<CanvasApi> {
		if (!this.canvasApiPromise) {
			this.canvasApiPromise = loadOptionalModule<unknown>("canvas")
				.then((module) => {
					const candidate = module as {
						createCanvas?: CanvasApi["createCanvas"];
						default?: CanvasApi;
					};
					if (candidate.createCanvas) return candidate as CanvasApi;
					if (candidate.default) return candidate.default;
					throw new Error(
						'Optional dependency "canvas" did not export createCanvas.',
					);
				})
				.catch((error: unknown) => {
					this.canvasApiPromise = null;
					throw error;
				});
		}
		return this.canvasApiPromise;
	}

	private async loadWebglApi(): Promise<WebGlNodeApi> {
		if (!this.webglApiPromise) {
			this.webglApiPromise = loadOptionalModule<WebGlNodeApi>(
				"webgl-node",
			).catch((error: unknown) => {
				this.webglApiPromise = null;
				throw error;
			});
		}
		return this.webglApiPromise;
	}

	private throwIfAborted(signal?: AbortSignal): void {
		if (signal?.aborted) {
			throw signal.reason ?? createAbortError();
		}
	}
}

export function createNodePlatform(): NodePlatform {
	return new NodePlatform();
}

/**
 * Loads an optional native peer at runtime without letting bundlers (Webpack,
 * Vite, Rollup) resolve or bundle it at build time. This keeps optional Node
 * dependencies out of server bundles that mark them external or that don't
 * render with Mantle.
 */
async function loadOptionalModule<T>(packageName: string): Promise<T> {
	try {
		return (await import(
			/* webpackIgnore: true */ /* @vite-ignore */ packageName
		)) as T;
	} catch (cause) {
		throw new Error(
			`Optional dependency "${packageName}" is required for Node rendering. Install it with: npm install ${packageName}`,
			{ cause },
		);
	}
}
