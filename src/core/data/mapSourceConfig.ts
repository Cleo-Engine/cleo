// The map sources an application was published with (`config.data.maps`; Options ▸ Project ▸ Data), on their way to the
// Map tiles feature (src/modules/mapTiles), which an application may go without. The player sets them before the first
// scene, Studio whenever they change; the feature reads them (src/mapTiles/sources.ts), and a Map Tiles node takes the
// new address of a source it is drawing at the next frame.
//
// A leaf: no imports.

let sources: readonly unknown[] = [];
let version = 0;

/** The application's own map sources, as published, each read by the feature. */
export function setMapSourceConfig(list: unknown): void {
    sources = Array.isArray(list) ? [...list] : [];
    version++;
}

export function mapSourceConfig(): readonly unknown[] {
    return sources;
}

/** Goes up each time the sources are set: who keeps something made from them makes it again. */
export function mapSourceConfigVersion(): number {
    return version;
}
