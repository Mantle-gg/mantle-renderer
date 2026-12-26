import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRawImage } from "../../src/core/image.js";
import { NodePlatform } from "../../src/platform/node.js";

describe("NodePlatform", () => {
	it("encodes and decodes RGBA images via canvas", async () => {
		const platform = new NodePlatform();
		expect(platform.name).toBe("node");
		expect(platform.devicePixelRatio()).toBe(1);

		const source = createRawImage(2, 2);
		source.data.set([
			255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 0,
		]);

		const png = await platform.encodeImage(source, "png");
		expect(png).toBeInstanceOf(Uint8Array);
		expect(png[0]).toBe(0x89);
		const decoded = await platform.decodeImage(png);
		expect(decoded.width).toBe(2);
		expect(decoded.height).toBe(2);
		expect(Array.from(decoded.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
		// Canvas premultiplies alpha, so a fully transparent pixel loses RGB.
		expect(decoded.data[15]).toBe(0);

		const jpeg = await platform.encodeImage(source, "jpeg", 0.9);
		expect(jpeg[0]).toBe(0xff);
		expect(jpeg[1]).toBe(0xd8);
		const decodedJpeg = await platform.decodeImage(jpeg);
		expect(decodedJpeg.width).toBe(2);
	});

	it("rejects invalid image bytes and aborted work", async () => {
		const platform = new NodePlatform();
		await expect(
			platform.decodeImage(new Uint8Array([1, 2, 3])),
		).rejects.toThrow();

		const controller = new AbortController();
		controller.abort(new Error("cancelled"));
		await expect(
			platform.fetchBytes("data:text/plain;base64,QQ==", controller.signal),
		).rejects.toThrow("cancelled");
		await expect(
			platform.decodeImage(new Uint8Array([1]), controller.signal),
		).rejects.toThrow("cancelled");
	});

	it("creates WebGL2 surfaces, resizes, switches current context, and disposes safely", async () => {
		const platform = new NodePlatform();
		const surface = await platform.createSurface({
			width: 16,
			height: 16,
			alpha: true,
			antialias: false,
			preserveDrawingBuffer: false,
			powerPreference: "default",
		});
		expect(surface.gl).toBeTruthy();
		surface.activate?.();
		expect(surface.canvas.width).toBe(16);
		expect(surface.canvas.height).toBe(16);
		surface.canvas.width = 32;
		expect(surface.canvas.width).toBe(32);
		surface.canvas.height = 24;
		expect(surface.canvas.height).toBe(24);
		expect(surface.canvas.getContext("webgl2")).toBe(surface.gl);
		surface.dispose();
		expect(() => surface.dispose()).not.toThrow();
	});

	it("rejects aborted encode work", async () => {
		const platform = new NodePlatform();
		const controller = new AbortController();
		controller.abort(new Error("no encode"));
		await expect(
			platform.encodeImage(
				createRawImage(1, 1, [1, 2, 3, 255]),
				"png",
				undefined,
				controller.signal,
			),
		).rejects.toThrow("no encode");
	});

	it("fetches local files and HTTP endpoints and surfaces HTTP errors", async () => {
		const platform = new NodePlatform();
		const dir = await mkdtemp(join(tmpdir(), "mantle-node-platform-"));
		const file = join(dir, "data.txt");
		await writeFile(file, "file-bytes");
		try {
			const controller = new AbortController();
			const fileBytes = await platform.fetchBytes(file, controller.signal);
			expect(new TextDecoder().decode(fileBytes)).toBe("file-bytes");

			const server = createServer((req, res) => {
				if (req.url === "/ok") {
					res.writeHead(200, { "content-type": "text/plain" });
					res.end("http-ok");
				} else {
					res.writeHead(404, { "content-type": "text/plain" });
					res.end("missing");
				}
			});
			await new Promise<void>((resolve) =>
				server.listen(0, "127.0.0.1", resolve),
			);
			const address = server.address();
			const port = typeof address === "object" && address ? address.port : 0;
			try {
				const okBytes = await platform.fetchBytes(
					`http://127.0.0.1:${port}/ok`,
					controller.signal,
				);
				expect(new TextDecoder().decode(okBytes)).toBe("http-ok");
				await expect(
					platform.fetchBytes(
						`http://127.0.0.1:${port}/missing`,
						controller.signal,
					),
				).rejects.toThrow(/404/);
			} finally {
				await new Promise<void>((resolve, reject) =>
					server.close((err) => (err ? reject(err) : resolve())),
				);
			}
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("fetches data URLs, files, and rejects missing inputs", async () => {
		const platform = new NodePlatform();
		const controller = new AbortController();
		const bytes = await platform.fetchBytes(
			"data:text/plain;base64,aGVsbG8=",
			controller.signal,
		);
		expect(new TextDecoder().decode(bytes)).toBe("hello");
		await expect(
			platform.fetchBytes("./definitely-missing-file-xyz", controller.signal),
		).rejects.toThrow();
	});
});
