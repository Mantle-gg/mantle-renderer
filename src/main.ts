import {
	normalizeSkin,
	formatCloakFrames,
	composeImages,
	type RawImage,
} from "./core/image.js";
import type { Disposable } from "./core/lifecycle.js";
import {
	Player,
	PlayerPart,
	Cloak,
	Elytra,
	type AccessoryOptions,
	type BackEquipment,
	type CloakOptions,
	type ElytraOptions,
	type PlayerOptions,
	type SkinSource,
} from "./player/player.js";
import { getPlayerPartDefinitions } from "./player/parts.js";
import {
	Model,
	type ModelOptions,
	type ModelTextureInfo,
} from "./model/model.js";
import {
	MODEL_FACES,
	avoidZFighting,
	boxUvLayout,
	buildModelGeometry,
	faceQuadFromRect,
	type Bounds3,
	type GeometryData,
	type ModelAxis,
	type ModelElement,
	type ModelFace,
	type ModelFaceUv,
	type ModelRotation,
	type ModelSpec,
	type ModelTexture,
	type UvQuad,
	type UvRect,
	type Vec2,
	type Vec3,
} from "./model/spec.js";
import {
	loadJavaBlockModel,
	parseJavaBlockModel,
	type JavaBlockModelJson,
	type JavaBlockModelLoader,
	type JavaElementJson,
	type JavaFaceJson,
	type JavaModelRotationJson,
	type ParseJavaBlockModelOptions,
} from "./model/java.js";
import { BrowserPlatform, rawImageToCanvas } from "./platform/browser.js";
import type {
	CanvasLike,
	Platform,
	RenderSurface,
	RenderSurfaceOptions,
} from "./platform/types.js";
import {
	MantleRenderer,
	type AmbientOptions,
	type BloomOptions,
	type CameraViewOptions,
	type CaptureOptions,
	type ControlsOptions,
	type EncodedImage,
	type FrameInfo,
	type FrameOptions,
	type FrameTarget,
	type Framable,
	type GroundOptions,
	type LightingLightOptions,
	type LightingOptions,
	type LightingPreset,
	type LightingSetting,
	type RenderMode,
	type RendererEvents,
	type RendererOptions,
	type ShadowOptions,
	type ThreeContext,
	type TurntableOptions,
	type TurntableSheetOptions,
} from "./renderer/renderer.js";
import type {
	AntialiasMode,
	ImageRenderOptions,
	PipelineOptions,
	ResolvedBloomOptions,
} from "./renderer/pipeline.js";
import type {
	FilterMode,
	ImageLoadOptions,
	TextureOptions,
	TextureSource,
} from "./renderer/resources.js";

export {
	// renderer
	MantleRenderer,
	// player
	Player,
	PlayerPart,
	Cloak,
	Elytra,
	// model/runtime
	Model,
	// model spec + java parser
	parseJavaBlockModel,
	loadJavaBlockModel,
	avoidZFighting,
	buildModelGeometry,
	boxUvLayout,
	faceQuadFromRect,
	MODEL_FACES,
	// player layout helpers
	getPlayerPartDefinitions,
	// image utilities
	normalizeSkin,
	formatCloakFrames,
	composeImages,
	rawImageToCanvas,
};

export type {
	// renderer types
	AmbientOptions,
	AntialiasMode,
	BloomOptions,
	CameraViewOptions,
	CaptureOptions,
	ControlsOptions,
	EncodedImage,
	FrameInfo,
	FrameOptions,
	FrameTarget,
	Framable,
	GroundOptions,
	ImageRenderOptions,
	LightingLightOptions,
	LightingOptions,
	LightingPreset,
	LightingSetting,
	PipelineOptions,
	RenderMode,
	RendererEvents,
	RendererOptions,
	ResolvedBloomOptions,
	ShadowOptions,
	ThreeContext,
	TurntableOptions,
	TurntableSheetOptions,
	// resources
	FilterMode,
	ImageLoadOptions,
	TextureOptions,
	TextureSource,
	// player
	AccessoryOptions,
	BackEquipment,
	CloakOptions,
	ElytraOptions,
	PlayerOptions,
	SkinSource,
	// model
	ModelOptions,
	ModelTextureInfo,
	Bounds3,
	GeometryData,
	ModelAxis,
	ModelElement,
	ModelFace,
	ModelFaceUv,
	ModelRotation,
	ModelSpec,
	ModelTexture,
	UvQuad,
	UvRect,
	Vec2,
	Vec3,
	// java
	JavaBlockModelJson,
	JavaBlockModelLoader,
	JavaElementJson,
	JavaFaceJson,
	JavaModelRotationJson,
	ParseJavaBlockModelOptions,
	// core/platform
	Disposable,
	RawImage,
	CanvasLike,
	Platform,
	RenderSurface,
	RenderSurfaceOptions,
};

/**
 * Browser convenience: loads/normalizes a skin and returns a 64x64 canvas
 * (v1-compatible use case for drawing face/hat thumbnails with 2D canvas).
 * Node code should use normalizeSkin/RawImage directly.
 */
export async function formatSkin(
	source: string | RawImage,
): Promise<HTMLCanvasElement> {
	if (typeof document === "undefined") {
		throw new Error(
			"formatSkin requires a DOM environment; use normalizeSkin(source) in Node",
		);
	}
	let raw: RawImage;
	if (typeof source === "string") {
		const platform = new BrowserPlatform();
		const controller = new AbortController();
		raw = await platform.decodeImage(
			await platform.fetchBytes(source, controller.signal),
			controller.signal,
		);
	} else {
		raw = source;
	}
	return rawImageToCanvas(normalizeSkin(raw));
}
