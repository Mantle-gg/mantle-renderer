import { describe, expect, it } from "vitest";
import {
	DisposedError,
	LatestTask,
	Scope,
	isAbortError,
} from "../../src/core/lifecycle.js";

describe("Scope", () => {
	it("disposes LIFO, awaits cleanups, and is idempotent", async () => {
		const scope = new Scope();
		const order: string[] = [];

		scope.defer(async () => {
			await Promise.resolve();
			order.push("first");
		});
		scope.add({
			dispose: () => {
				order.push("second");
			},
		});
		scope.defer(() => {
			order.push("third");
		});

		const first = scope.dispose();
		const second = scope.dispose();
		expect(second).toBe(first);

		await first;
		expect(order).toEqual(["third", "second", "first"]);
		expect(scope.disposed).toBe(true);
		expect(() => scope.defer(() => {})).toThrow(DisposedError);
		expect(() => scope.add({ dispose: () => {} })).toThrow(DisposedError);
	});

	it("aborts tasks and waits for them before disposing resources", async () => {
		const scope = new Scope();
		const events: string[] = [];

		scope.add({
			dispose: () => {
				events.push("resource-disposed");
			},
		});

		const task = scope.task(
			(signal) =>
				new Promise<void>((_resolve, reject) => {
					events.push("task-started");
					signal.addEventListener(
						"abort",
						() => {
							events.push("task-aborted");
							setTimeout(() => {
								events.push("task-settled");
								reject(signal.reason);
							}, 5);
						},
						{ once: true },
					);
				}),
		);
		const outcome = task.then(
			() => null,
			(error: unknown) => error,
		);

		await scope.dispose();
		expect(isAbortError(await outcome)).toBe(true);
		expect(events).toEqual([
			"task-started",
			"task-aborted",
			"task-settled",
			"resource-disposed",
		]);
	});

	it("collects disposal errors and still releases everything", async () => {
		const scope = new Scope();
		const order: string[] = [];

		scope.defer(() => {
			order.push("first");
		});
		scope.defer(() => {
			order.push("failing");
			throw new Error("boom");
		});
		scope.defer(() => {
			order.push("last");
		});

		await expect(scope.dispose()).rejects.toThrow("boom");
		expect(order).toEqual(["last", "failing", "first"]);
	});

	it("aggregates multiple cleanup errors", async () => {
		const scope = new Scope();
		scope.defer(() => {
			throw new Error("one");
		});
		scope.defer(() => {
			throw new Error("two");
		});
		const error = await scope.dispose().catch((e: unknown) => e);
		expect(error).toBeInstanceOf(AggregateError);
		expect((error as AggregateError).errors).toHaveLength(2);
	});

	it("rejects synchronous task throws and tasks started after disposal", async () => {
		const scope = new Scope();
		await expect(
			scope.task(() => {
				throw new Error("sync");
			}),
		).rejects.toThrow("sync");
		await scope.dispose();
		await expect(scope.task(async () => 1)).rejects.toSatisfy(isAbortError);
		await expect(
			Promise.resolve(scope.track(Promise.resolve(1))),
		).rejects.toSatisfy(isAbortError);
	});
});

describe("LatestTask", () => {
	it("rejects superseded runs with AbortError", async () => {
		const scope = new Scope();
		const latest = new LatestTask(scope);

		const first = latest.run(
			(signal) =>
				new Promise<number>((resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), {
						once: true,
					});
					setTimeout(() => resolve(1), 50);
				}),
		);
		const firstOutcome = first.then(
			(value) => value,
			(error: unknown) => error,
		);

		const second = await latest.run(async () => 2);
		expect(second).toBe(2);
		expect(isAbortError(await firstOutcome)).toBe(true);

		await scope.dispose();
	});

	it("is cancelled when its scope is disposed", async () => {
		const scope = new Scope();
		const latest = new LatestTask(scope);

		const run = latest.run(
			(signal) =>
				new Promise<never>((_resolve, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), {
						once: true,
					});
				}),
		);
		const outcome = run.then(
			() => null,
			(error: unknown) => error,
		);

		await scope.dispose();
		expect(isAbortError(await outcome)).toBe(true);
	});
});
