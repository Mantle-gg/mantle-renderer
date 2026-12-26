import {
	DataTexture,
	LinearFilter,
	NearestFilter,
	NoColorSpace,
	RGBAFormat,
	SRGBColorSpace,
	UnsignedByteType,
	type MagnificationTextureFilter,
	type MinificationTextureFilter,
} from "three";

import type { RawImage } from "../core/image.js";
import { createAbortError, type Disposable } from "../core/lifecycle.js";
import type { Platform } from "../platform/types.js";

export type FilterMode = "nearest" | "linear";

export type TextureSource = string | RawImage;

export interface TextureOptions {
	/** Bake texture as sRGB. Defaults to false (linear). */
	readonly srgb?: boolean;
	/** Magnification filter. Defaults to nearest. */
	readonly magFilter?: FilterMode;
	/** Minification filter. Defaults to linear. */
	readonly minFilter?: FilterMode;
	readonly mipmaps?: boolean;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
}

export interface ImageLoadOptions {
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
}

const toMagFilter = (mode: FilterMode): MagnificationTextureFilter =>
	mode === "linear" ? LinearFilter : NearestFilter;

const toMinFilter = (mode: FilterMode): MinificationTextureFilter =>
	mode === "linear" ? LinearFilter : NearestFilter;

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw signal.reason ?? createAbortError();
	}
}

/**
 * Per-renderer asset layer: URL loading with in-flight dedupe/cache and
 * RawImage -> DataTexture creation. Top-down pixel buffers are uploaded
 * without flipping, matching the library's UV convention.
 */
export class Resources implements Disposable {
	private readonly images = new Map<string, Promise<RawImage>>();
	private readonly platform: Platform;
	private readonly defaultTimeoutMs: number;
	private disposed = false;

	constructor(platform: Platform, defaultTimeoutMs = 15_000) {
		this.platform = platform;
		this.defaultTimeoutMs = defaultTimeoutMs;
	}

	public async loadImage(
		source: TextureSource,
		options: ImageLoadOptions = {},
	): Promise<RawImage> {
		if (typeof source !== "string") {
			throwIfAborted(options.signal);
			return source;
		}

		if (this.disposed) {
			throw createAbortError("Resources have been disposed");
		}

		let pending = this.images.get(source);
		if (!pending) {
			pending = this.loadUrl(
				source,
				options.timeoutMs ?? this.defaultTimeoutMs,
			).catch((error: unknown) => {
				this.images.delete(source);
				throw error;
			});
			this.images.set(source, pending);
		}

		return raceWithSignal(pending, options.signal);
	}

	public async createTexture(
		source: TextureSource,
		options: TextureOptions = {},
	): Promise<DataTexture> {
		const image = await this.loadImage(source, {
			...(options.signal ? { signal: options.signal } : {}),
			...(options.timeoutMs !== undefined
				? { timeoutMs: options.timeoutMs }
				: {}),
		});
		throwIfAborted(options.signal);

		const data = new Uint8Array(image.data.length);
		data.set(image.data);

		const texture = new DataTexture(
			data,
			image.width,
			image.height,
			RGBAFormat,
			UnsignedByteType,
		);
		texture.flipY = false;
		texture.generateMipmaps = options.mipmaps ?? false;
		texture.magFilter = toMagFilter(options.magFilter ?? "nearest");
		texture.minFilter = toMinFilter(options.minFilter ?? "linear");
		texture.colorSpace = options.srgb ? SRGBColorSpace : NoColorSpace;
		texture.needsUpdate = true;

		return texture;
	}

	public dispose(): void {
		this.disposed = true;
		this.images.clear();
	}

	private async loadUrl(url: string, timeoutMs: number): Promise<RawImage> {
		const controller = new AbortController();
		const timeoutError = new Error(
			`Timed out after ${timeoutMs}ms loading "${url}"`,
		);
		const timer = setTimeout(
			() => {
				controller.abort(timeoutError);
			},
			Math.max(1, timeoutMs),
		);

		try {
			const bytes = await this.platform.fetchBytes(url, controller.signal);
			throwIfAborted(controller.signal);
			const image = await this.platform.decodeImage(bytes, controller.signal);
			throwIfAborted(controller.signal);
			return image;
		} catch (error) {
			if (controller.signal.aborted && controller.signal.reason) {
				throw controller.signal.reason;
			}
			throw error;
		} finally {
			clearTimeout(timer);
		}
	}
}

function raceWithSignal<T>(
	promise: Promise<T>,
	signal?: AbortSignal,
): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		promise.catch(() => {});
		return Promise.reject(signal.reason ?? createAbortError());
	}

	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			cleanup();
			reject(signal.reason ?? createAbortError());
		};
		const cleanup = () => {
			signal.removeEventListener("abort", onAbort);
		};

		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				cleanup();
				resolve(value);
			},
			(error: unknown) => {
				cleanup();
				reject(error);
			},
		);
	});
}
