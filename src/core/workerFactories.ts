// How this host makes the engine's helper workers, by name: set once at startup by an app that can (Studio, the
// published player), each typically `() => new Worker(new URL('./x.ts', import.meta.url), { type: 'module' })` in
// its bundler's syntax, which only the app can write. A name with no factory means "do the work on this thread".
//
// A leaf, so a feature module can ask for its worker without the player importing the feature to give it one.

const factories = new Map<string, () => Worker>();

/** Make workers of `name` with `make` from now on (null: none, the work stays on this thread). */
export function setWorkerFactory(name: string, make: (() => Worker) | null): void {
    if (make) factories.set(name, make); else factories.delete(name);
}

/** A new worker of `name`, or null where there is no factory or it cannot make one here. */
export function createWorker(name: string): Worker | null {
    const make = factories.get(name);
    if (!make) return null;
    try { return make(); } catch { return null; }
}
