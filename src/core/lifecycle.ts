export interface Disposable {
	dispose(): void | Promise<void>;
}

export type Cleanup = () => void | Promise<void>;

export class DisposedError extends Error {
	constructor(message = "Scope has been disposed") {
		super(message);
		this.name = "DisposedError";
	}
}

export function createAbortError(message = "Operation aborted"): DOMException {
	return new DOMException(message, "AbortError");
}

export function isAbortError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"name" in error &&
		(error as { name?: unknown }).name === "AbortError"
	);
}

/**
 * Owns resources and in-flight async work.
 * - dispose() aborts tasks, waits for them to settle, then disposes LIFO.
 * - idempotent: concurrent dispose() calls return the same promise.
 * - rejects new work once disposal has started.
 */
export class Scope implements Disposable {
	private readonly controller = new AbortController();
	private readonly disposers: Cleanup[] = [];
	private readonly tasks = new Set<Promise<unknown>>();
	private _disposed = false;
	private disposePromise: Promise<void> | null = null;

	public get disposed(): boolean {
		return this._disposed;
	}

	public get signal(): AbortSignal {
		return this.controller.signal;
	}

	public add<T extends Disposable>(resource: T): T {
		this.assertActive("add a resource");
		this.disposers.push(() => resource.dispose());
		return resource;
	}

	public defer(cleanup: Cleanup): void {
		this.assertActive("defer a cleanup");
		this.disposers.push(cleanup);
	}

	/** Runs fn with the scope signal and tracks the promise for disposal. */
	public task<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
		if (this._disposed) {
			return Promise.reject(createAbortError("Scope has been disposed"));
		}

		let promise: Promise<T>;
		try {
			promise = fn(this.controller.signal);
		} catch (error) {
			return Promise.reject(error);
		}

		return this.track(promise);
	}

	/** Tracks an externally-created promise (used by LatestTask). */
	public track<T>(promise: Promise<T>): Promise<T> {
		if (this._disposed) {
			promise.catch(() => {});
			return Promise.reject(createAbortError("Scope has been disposed"));
		}

		this.tasks.add(promise);
		const remove = () => {
			this.tasks.delete(promise);
		};

		// Attach both handlers so the tracking branch never produces an unhandled rejection.
		promise.then(remove, remove);
		return promise;
	}

	public dispose(): Promise<void> {
		if (this.disposePromise) return this.disposePromise;

		this._disposed = true;
		this.controller.abort(createAbortError("Scope has been disposed"));
		this.disposePromise = this.disposeAll();
		return this.disposePromise;
	}

	private async disposeAll(): Promise<void> {
		// Let aborted work settle first so it can't touch resources being disposed.
		await Promise.allSettled([...this.tasks]);

		const errors: unknown[] = [];
		while (this.disposers.length > 0) {
			const disposer = this.disposers.pop();
			if (!disposer) break;
			try {
				await disposer();
			} catch (error) {
				errors.push(error);
			}
		}

		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) {
			throw new AggregateError(errors, "Errors occurred while disposing scope");
		}
	}

	private assertActive(action: string): void {
		if (this._disposed) {
			throw new DisposedError(`Cannot ${action} on a disposed scope`);
		}
	}
}

/**
 * Runs an async operation where only the latest call matters.
 * Starting a new run aborts the previous one; superseded calls reject with
 * AbortError immediately, even if the abandoned function ignores its signal.
 */
export class LatestTask {
	private controller: AbortController | null = null;
	private readonly scope: Scope;

	constructor(scope: Scope) {
		this.scope = scope;
	}

	public run<T>(fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
		if (this.scope.disposed) {
			return Promise.reject(createAbortError("Scope has been disposed"));
		}

		this.controller?.abort(createAbortError("Superseded by a newer task"));

		const controller = new AbortController();
		this.controller = controller;

		const onScopeAbort = () => {
			controller.abort(createAbortError("Scope has been disposed"));
		};
		this.scope.signal.addEventListener("abort", onScopeAbort, { once: true });

		let inner: Promise<T>;
		try {
			inner = fn(controller.signal);
		} catch (error) {
			this.scope.signal.removeEventListener("abort", onScopeAbort);
			return Promise.reject(error);
		}

		const result = new Promise<T>((resolve, reject) => {
			let done = false;
			let abortListener: () => void;

			const cleanup = () => {
				controller.signal.removeEventListener("abort", abortListener);
				this.scope.signal.removeEventListener("abort", onScopeAbort);
			};

			abortListener = () => {
				if (done) return;
				done = true;
				cleanup();
				reject(controller.signal.reason ?? createAbortError());
			};

			controller.signal.addEventListener("abort", abortListener, {
				once: true,
			});

			inner.then(
				(value) => {
					if (done) return;
					done = true;
					cleanup();
					resolve(value);
				},
				(error) => {
					if (done) return;
					done = true;
					cleanup();
					reject(error);
				},
			);
		});

		return this.scope.track(result);
	}
}
