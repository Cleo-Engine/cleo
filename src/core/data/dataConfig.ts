// Live data's two seams into the core. The feature itself (src/modules/data: the hub, its transports, the Data
// Binding node) is a chunk an application may go without, so what must reach it from outside does so through here:
//
// - the data sources an application was published with (`config.data.sources`), which the player sets before the first
//   scene and Studio sets before Play; the hub reads them when it opens a source;
// - the hub, once the feature has made it, for what talks to it from outside the feature: the page that embeds the
//   application (the player's embed bridge) hands records and tokens to it.
//
// A leaf: no imports.

/** What the embedding page may do with the application's live data. */
export interface DataHubAccess {
    /** Hand records to source `source` (by name or id): what a source whose transport is "page" waits for. */
    push(source: string, records: unknown): void;
    /** The token source `source` signs in with. Never published with the application: the page hands it over. */
    auth(source: string, token: string): void;
}

let sources: readonly unknown[] = [];
let hub: DataHubAccess | null = null;
const listeners = new Set<() => void>();

/** The application's data sources, as published (`config.data.sources`), each read by the feature (src/data/source.ts). */
export function setDataSourceConfig(list: unknown): void {
    sources = Array.isArray(list) ? [...list] : [];
    for (const fn of listeners) fn();
}

export function dataSourceConfig(): readonly unknown[] {
    return sources;
}

/** Called whenever the sources are set again (Studio's Play with an edited source). Returns the function that stops it. */
export function onDataSourceConfig(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

export function setDataHubAccess(access: DataHubAccess | null): void {
    hub = access;
}

/** The feature's hub, when the application has the Live data feature. */
export function dataHubAccess(): DataHubAccess | null {
    return hub;
}
