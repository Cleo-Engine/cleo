// Where an Element Model asset a Data Binding names is found while the application runs (src/remote/boundElementContent.ts):
// one of the project's models (an imported IFC file), by its id or its name, read only when it is asked for. The host
// installs the resolver: Studio's Play from its model library, the player and the NetSync host from game.bin, where
// each such model is a record of its own that no scene loads (player/gameContent.ts). A leaf, so the runtime names the
// seam without carrying the library.

/**
 * The Element Model asset `idOrName` (an id first, then a name): its saved data (a node's `elementModel`, its geometry
 * ready to draw), or null when the project has none by that id or name. `signal` aborts when the binding asks for
 * something else first.
 */
export type ElementModelAssetResolver = (idOrName: string, signal?: AbortSignal) => Promise<unknown | null>;

let resolver: ElementModelAssetResolver | null = null;

/** Where Element Model assets are found from now on (null: there are none to find). */
export function setElementModelAssetResolver(next: ElementModelAssetResolver | null): void {
    resolver = next;
}

/** The resolver set, or null. */
export function elementModelAssetResolver(): ElementModelAssetResolver | null {
    return resolver;
}
