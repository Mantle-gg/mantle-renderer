# Mantle Renderer v2

Minecraft-focused WebGL2 renderer for browsers and Node.js. Renders players, skins, cloaks, elytras, Java block-model accessories, and supports both live canvases and deterministic offscreen captures.

Requires Three.js `^0.188.0` (peer dependency). Node rendering uses `canvas` (image decode/encode) and `webgl-node` (WebGL2 via EGL/GLES3, with ANGLE on macOS/Windows).

## Install

```sh
npm install mantle-renderer three
```

For Node rendering:

```sh
npm install canvas webgl-node
```

`canvas` 3.x and 4.x (including 4.0.0-rc releases) are supported.

## Browser usage

```ts
import { MantleRenderer } from "mantle-renderer";

const renderer = await MantleRenderer.create({
	canvas: document.querySelector("canvas")!,
	mode: "live",
	alpha: true,
	antialias: "fxaa",
	controls: true,
	lighting: "portrait", // ambient + camera-attached point light
	shadows: true,
});

const player = await renderer.addPlayer({
	skin: "https://textures.minecraft.net/texture/...",
	slim: false,
});

player.setAnimation("idle");

player.getCloak().setTexture(cloakUrl, { frames: 4 });
player.getCloak().play(2); // 20 / 2 = 10 fps
player.setBackEquipment("cloak");

const accessory = await player.addAccessory(spec, {
	key: "hat",
	attachTo: "head",
	offset: [-8, -4, -8],
	frames: 4,
	srgb: true,
});
accessory.play(2);

renderer.on("frame", ({ timeMs }) => {
	player.getPart("head").setRotation(0, Math.sin(timeMs / 1000) * 0.1, 0);
});

// Clean up owned GPU resources and contexts.
await renderer.dispose();
```

### First-class helpers

- `lighting`: `"none" | "flat" | "portrait" | "studio"` or custom `{ ambient, lights }` (point/directional/ambient, camera-attached, shadow configuration, point `decay`/`distance`). Presets are calibrated for Three.js physical light units; when migrating raw v1 intensities, multiply by `Math.PI` and use `decay: 0` for non-attenuating camera point lights.
- `ground: { y, size, opacity }` — library-managed shadow catcher.
- `controls`: typed `renderer.controls` OrbitControls instance, with optional initial settings.
- Live rendering is uncapped by default (limited by `requestAnimationFrame`/display refresh); set `maxFps` to a positive number for an explicit cap.
- Player parts: `player.getPart(id).setRotation(x, y, z)`; built-in `"idle"` animation.
- Back equipment: `player.setBackEquipment("none" | "cloak" | "elytra" | "both")`.
- Accessories: `setOffset`, `setScale`, `setMirror`, `setFrames`, `setFrame`, `play`, `pause`, `replaceTexture`, `textureNames`, `setShadowOptions`, `bounds`.
- Framing/capture: `renderer.frame(target, { margin, fov, yaw, pitch })`, `renderer.capture({ width, height, format, supersample })`, `renderer.captureTurntable(target | targets, { views, incline, sheet })`, `renderer.setCameraView({ position, target, fov })`.
- Pure utilities: `parseJavaBlockModel`, `loadJavaBlockModel`, `avoidZFighting`, `buildModelGeometry`, `boxUvLayout`, `faceQuadFromRect`, `normalizeSkin`, `formatCloakFrames`, `composeImages`, `formatSkin` (browser canvas helper).

Advanced/custom Three.js scene work is available through `renderer.unsafe` (`{ renderer, scene, camera }`).

## Node.js rendering

```ts
import { MantleRenderer, parseJavaBlockModel } from "mantle-renderer/node";

const renderer = await MantleRenderer.create({
	mode: "demand",
	width: 1024,
	height: 1024,
	alpha: true,
	antialias: "fxaa",
	lighting: "portrait",
});

const player = await renderer.addPlayer({ skin: "./skin.png" });
player.getCloak().setTexture("./cape.png", { frames: 8 });
player.getCloak().play(1);
player.setBackEquipment("cloak");

renderer.frame(player, { margin: 1.1 });

const image = await renderer.capture({
	width: 512,
	height: 512,
	format: "png",
	supersample: 4,
});
// image.bytes is a Uint8Array containing the PNG.
await import("node:fs/promises").then((fs) =>
	fs.writeFile("avatar.png", image.bytes),
);

await renderer.dispose();
```

Node captures render offscreen at arbitrary resolution, independent of a visible canvas. `mantle-renderer/node` registers the Node platform automatically, and `MantleRenderer.create()` also auto-detects Node when no browser DOM is present.

Import `mantle-renderer` (without `/node`) in browser bundles; the default entry has no native Node imports.

## Development

```sh
npm run typecheck
npm test
npm run build
```
