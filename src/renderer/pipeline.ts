import {
	HalfFloatType,
	LinearFilter,
	Mesh,
	NoBlending,
	NoToneMapping,
	OrthographicCamera,
	PlaneGeometry,
	RGBAFormat,
	SRGBColorSpace,
	Scene,
	ShaderMaterial,
	UnsignedByteType,
	Vector2,
	WebGLRenderTarget,
	type PerspectiveCamera,
	type WebGLRenderer,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { SSAARenderPass } from "three/addons/postprocessing/SSAARenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { FXAAShader } from "three/addons/shaders/FXAAShader.js";

import { flipImageY, type RawImage } from "../core/image.js";
import type { Disposable } from "../core/lifecycle.js";

export type AntialiasMode = "none" | "fxaa" | "msaa";

export interface ResolvedBloomOptions {
	readonly strength: number;
	readonly radius: number;
	readonly threshold: number;
}

export interface PipelineOptions {
	readonly antialias: AntialiasMode;
	readonly ssaa: boolean;
	readonly bloom: ResolvedBloomOptions | null;
	readonly alpha: boolean;
}

export interface ImageRenderOptions {
	readonly width: number;
	readonly height: number;
	readonly supersample?: number;
}

/** True when post-processing passes require an offscreen composer chain. */
export function needsComposer(options: PipelineOptions): boolean {
	return options.antialias === "fxaa" || options.ssaa || options.bloom !== null;
}

/** True when MSAA must be requested from the canvas/context instead of a composer. */
export function usesContextMsaa(options: PipelineOptions): boolean {
	return options.antialias === "msaa" && !needsComposer(options);
}

interface DisposablePass {
	dispose?: () => void;
}

/**
 * Single rendering pipeline for live canvas output and offscreen capture.
 * Decides direct vs Composer rendering, manages effect passes and reads
 * pixels at arbitrary size with the same color/effects configuration.
 */
export class FramePipeline implements Disposable {
	private readonly composer: EffectComposer | null = null;
	private readonly composerTarget: WebGLRenderTarget | null = null;
	private readonly passes: DisposablePass[] = [];
	private readonly fxaaPass: ShaderPass | null = null;
	private readonly useComposer: boolean;
	private readonly renderer: WebGLRenderer;
	private readonly scene: Scene;
	private readonly camera: PerspectiveCamera;
	private readonly options: PipelineOptions;

	constructor(
		renderer: WebGLRenderer,
		scene: Scene,
		camera: PerspectiveCamera,
		options: PipelineOptions,
	) {
		this.renderer = renderer;
		this.scene = scene;
		this.camera = camera;
		this.options = options;
		this.renderer.outputColorSpace = SRGBColorSpace;
		this.renderer.toneMapping = NoToneMapping;
		this.useComposer = needsComposer(options);

		if (!this.useComposer) return;

		const targetType = supportsFloatBuffers(renderer)
			? HalfFloatType
			: UnsignedByteType;
		const target = new WebGLRenderTarget(1, 1, {
			type: targetType,
			format: RGBAFormat,
			minFilter: LinearFilter,
			magFilter: LinearFilter,
			samples: options.antialias === "msaa" ? 4 : 0,
		});
		this.composerTarget = target;

		const composer = new EffectComposer(renderer, target);
		this.composer = composer;

		if (options.ssaa) {
			const ssaaPass = new SSAARenderPass(scene, camera, 0x000000, 0);
			ssaaPass.unbiased = true;
			ssaaPass.sampleLevel = 4;
			composer.addPass(ssaaPass);
			this.passes.push(ssaaPass);
		} else {
			const renderPass = new RenderPass(scene, camera);
			renderPass.clearAlpha = 0;
			composer.addPass(renderPass);
			this.passes.push(renderPass);
		}

		if (options.bloom) {
			const bloomPass = new UnrealBloomPass(
				new Vector2(1, 1),
				options.bloom.strength,
				options.bloom.radius,
				options.bloom.threshold,
			);
			composer.addPass(bloomPass);
			this.passes.push(bloomPass);
		}

		const outputPass = new OutputPass();
		outputPass.clear = true;
		composer.addPass(outputPass);
		this.passes.push(outputPass);

		if (options.antialias === "fxaa") {
			const fxaaPass = new ShaderPass(FXAAShader);
			composer.addPass(fxaaPass);
			this.passes.push(fxaaPass);
			this.fxaaPass = fxaaPass;
		}
	}

	public setSize(width: number, height: number, pixelRatio: number): void {
		if (this.composer) {
			this.composer.setPixelRatio(pixelRatio);
			this.composer.setSize(width, height);
		}
		this.updateFxaaResolution(width, height, pixelRatio);
	}

	public render(): void {
		if (this.composer) {
			this.composer.render();
		} else {
			this.renderer.render(this.scene, this.camera);
		}
	}

	/**
	 * Renders the scene offscreen with the same effects/color pipeline and
	 * returns top-down RGBA pixels at the requested final size.
	 */
	public renderToImage(options: ImageRenderOptions): RawImage {
		const outputWidth = validateDimension(options.width, "width");
		const outputHeight = validateDimension(options.height, "height");
		const supersample = options.supersample ?? 1;
		if (!Number.isInteger(supersample) || supersample < 1) {
			throw new RangeError(`Invalid supersample ${supersample}`);
		}

		const renderWidth = outputWidth * supersample;
		const renderHeight = outputHeight * supersample;
		const maxSize = this.renderer.capabilities.maxTextureSize;
		if (renderWidth > maxSize || renderHeight > maxSize) {
			throw new RangeError(
				`Capture size ${renderWidth}x${renderHeight} exceeds max texture size ${maxSize}`,
			);
		}

		const previousAspect = this.camera.aspect;
		const previousTarget = this.renderer.getRenderTarget();
		const targetType = supportsFloatBuffers(this.renderer)
			? HalfFloatType
			: UnsignedByteType;

		const captureTarget = new WebGLRenderTarget(renderWidth, renderHeight, {
			type: targetType,
			format: RGBAFormat,
			minFilter: LinearFilter,
			magFilter: LinearFilter,
			samples: this.options.antialias === "msaa" ? 4 : 0,
		});
		const finalTarget = new WebGLRenderTarget(renderWidth, renderHeight, {
			type: UnsignedByteType,
			format: RGBAFormat,
			minFilter: LinearFilter,
			magFilter: LinearFilter,
			depthBuffer: false,
			stencilBuffer: false,
		});

		const composer = new EffectComposer(this.renderer, captureTarget);
		const passes: DisposablePass[] = [];
		const copyGeometry = new PlaneGeometry(2, 2);
		const copyMaterial = new ShaderMaterial({
			uniforms: { tDiffuse: { value: null } },
			vertexShader: /* glsl */ `
				varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = vec4(position.xy, 0.0, 1.0);
				}
			`,
			fragmentShader: /* glsl */ `
				uniform sampler2D tDiffuse;
				varying vec2 vUv;
				void main() {
					gl_FragColor = texture2D(tDiffuse, vUv);
				}
			`,
			depthTest: false,
			depthWrite: false,
			blending: NoBlending,
			toneMapped: false,
		});
		const copyScene = new Scene();
		const copyCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
		const copyQuad = new Mesh(copyGeometry, copyMaterial);
		copyQuad.frustumCulled = false;
		copyScene.add(copyQuad);

		try {
			this.camera.aspect = outputWidth / outputHeight;
			this.camera.updateProjectionMatrix();

			composer.setPixelRatio(1);
			composer.setSize(renderWidth, renderHeight);
			composer.renderToScreen = false;

			if (this.options.ssaa) {
				const ssaaPass = new SSAARenderPass(
					this.scene,
					this.camera,
					0x000000,
					0,
				);
				ssaaPass.unbiased = true;
				ssaaPass.sampleLevel = 4;
				composer.addPass(ssaaPass);
				passes.push(ssaaPass);
			} else {
				const renderPass = new RenderPass(this.scene, this.camera);
				renderPass.clearAlpha = 0;
				composer.addPass(renderPass);
				passes.push(renderPass);
			}

			if (this.options.bloom) {
				const bloomPass = new UnrealBloomPass(
					new Vector2(renderWidth, renderHeight),
					this.options.bloom.strength,
					this.options.bloom.radius,
					this.options.bloom.threshold,
				);
				composer.addPass(bloomPass);
				passes.push(bloomPass);
			}

			const outputPass = new OutputPass();
			outputPass.clear = true;
			composer.addPass(outputPass);
			passes.push(outputPass);

			if (this.options.antialias === "fxaa") {
				const fxaaPass = new ShaderPass(FXAAShader);
				const fxaaResolution = fxaaPass.uniforms["resolution"]?.value as
					Vector2 | undefined;
				fxaaResolution?.set(1 / renderWidth, 1 / renderHeight);
				composer.addPass(fxaaPass);
				passes.push(fxaaPass);
			}

			composer.render();

			// Copy the rendered result into an RGBA8 target so pixel readback is
			// straightforward regardless of the HDR intermediate format.
			copyMaterial.uniforms.tDiffuse!.value = composer.readBuffer.texture;
			this.renderer.setRenderTarget(finalTarget);
			this.renderer.render(copyScene, copyCamera);

			const pixels = new Uint8Array(renderWidth * renderHeight * 4);
			this.renderer.readRenderTargetPixels(
				finalTarget,
				0,
				0,
				renderWidth,
				renderHeight,
				pixels,
			);

			const flipped = flipImageY({
				width: renderWidth,
				height: renderHeight,
				data: new Uint8ClampedArray(
					pixels.buffer,
					pixels.byteOffset,
					pixels.byteLength,
				),
			});

			if (supersample === 1) return flipped;
			return downsampleImage(flipped, outputWidth, outputHeight);
		} finally {
			this.renderer.setRenderTarget(previousTarget);
			this.camera.aspect = previousAspect;
			this.camera.updateProjectionMatrix();

			composer.dispose();
			for (const pass of passes) pass.dispose?.();
			captureTarget.dispose();
			finalTarget.dispose();
			copyGeometry.dispose();
			copyMaterial.dispose();
		}
	}

	public dispose(): void {
		if (this.composer) {
			this.composer.dispose();
			for (const pass of this.passes) pass.dispose?.();
		}
		this.composerTarget?.dispose();
	}

	private updateFxaaResolution(
		width: number,
		height: number,
		pixelRatio: number,
	): void {
		if (!this.fxaaPass) return;
		const resolution = this.fxaaPass.uniforms["resolution"]?.value as
			Vector2 | undefined;
		resolution?.set(
			1 / Math.max(1, width * pixelRatio),
			1 / Math.max(1, height * pixelRatio),
		);
	}
}

function supportsFloatBuffers(renderer: WebGLRenderer): boolean {
	const extensions = renderer.extensions;
	if (!extensions) return false;
	return (
		extensions.has("EXT_color_buffer_float") ||
		extensions.has("EXT_color_buffer_half_float")
	);
}

function validateDimension(value: number, name: string): number {
	if (!Number.isFinite(value) || value <= 0) {
		throw new RangeError(`Invalid capture ${name} ${value}`);
	}
	const rounded = Math.round(value);
	if (rounded < 1) {
		throw new RangeError(`Invalid capture ${name} ${value}`);
	}
	return rounded;
}

/**
 * Premultiplied-alpha box downsample. Used for supersampled captures so
 * transparent edges don't darken.
 */
export function downsampleImage(
	source: RawImage,
	width: number,
	height: number,
): RawImage {
	const output = new Uint8ClampedArray(width * height * 4);
	const sw = source.width;
	const sh = source.height;
	const data = source.data;

	for (let y = 0; y < height; y++) {
		const sy0 = Math.floor((y * sh) / height);
		const sy1 = Math.max(sy0 + 1, Math.floor(((y + 1) * sh) / height));
		for (let x = 0; x < width; x++) {
			const sx0 = Math.floor((x * sw) / width);
			const sx1 = Math.max(sx0 + 1, Math.floor(((x + 1) * sw) / width));

			let sumR = 0;
			let sumG = 0;
			let sumB = 0;
			let sumA = 0;
			let count = 0;

			for (let sy = sy0; sy < sy1; sy++) {
				for (let sx = sx0; sx < sx1; sx++) {
					const i = (sy * sw + sx) * 4;
					const alpha = data[i + 3]!;
					sumR += data[i]! * alpha;
					sumG += data[i + 1]! * alpha;
					sumB += data[i + 2]! * alpha;
					sumA += alpha;
					count++;
				}
			}

			const out = (y * width + x) * 4;
			if (sumA > 0) {
				output[out] = sumR / sumA;
				output[out + 1] = sumG / sumA;
				output[out + 2] = sumB / sumA;
				output[out + 3] = sumA / count;
			}
		}
	}

	return { width, height, data: output };
}
