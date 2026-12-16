// Loading Start Point data saved before "Player Spawn" became "Start Point" (player contract 96).
//
// A Player Spawn saved its node type as `'playerSpawn'` and its template under `playerSpawn: { templateId }`. Both are
// written as `'startPoint'` and `startPoint` now, and every reader goes through this file, so the old spellings live
// here and nowhere else (Studio's raw-JSON readers keep a copy: they import nothing from the engine). Pure JSON, no
// imports, like controlLegacy.ts.

/** The node type a Start Point was saved under before it was renamed. */
export const LEGACY_START_POINT_TYPE = 'playerSpawn';

/** A Start Point's saved payload, `{ templateId }`, from either spelling; undefined when the node has none. */
export function readStartPointPayload(json: any): { templateId?: unknown } | undefined {
    if (!json || typeof json !== 'object') return undefined;
    const payload = json.startPoint ?? json.playerSpawn;
    return payload && typeof payload === 'object' ? payload : undefined;
}

/**
 * Rewrite a node subtree's JSON to the current spellings, in place, and return it. For code that compares or merges
 * saved JSON as data rather than parsing it, where one side may be old and the other new.
 */
export function upgradeStartPointJson<T>(json: T): T {
    const walk = (n: any): void => {
        if (!n || typeof n !== 'object') return;
        if (n.type === LEGACY_START_POINT_TYPE) n.type = 'startPoint';
        if ('playerSpawn' in n) {
            if (!('startPoint' in n)) n.startPoint = n.playerSpawn;
            delete n.playerSpawn;
        }
        if (Array.isArray(n.children)) for (const c of n.children) walk(c);
    };
    walk(json);
    return json;
}
