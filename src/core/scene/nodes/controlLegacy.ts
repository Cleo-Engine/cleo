// Loading control data saved before "possess" became "control" (player contract 58).
//
// A Controller saved `possessedId` (the node it drove) and the aim source `'possessed'` (the camera rig under that
// node); a Character and a Character Body 2D saved `driveWhenUnpossessed`. They are written as `controlledId`,
// `'controlled'` and `driveWithoutController` now, and every reader goes through this file, so the old spellings live
// here and nowhere else. Pure JSON, no imports: parse code, the template-variant diff and the player-template check
// all use it without an import cycle.

/** The id a controller's JSON says it controls, from either spelling; null when it names none. */
export function readControlledId(json: any): string | null {
    if (!json || typeof json !== 'object') return null;
    const id = 'controlledId' in json ? json.controlledId : json.possessedId;
    return typeof id === 'string' && id ? id : null;
}

/** A saved aim source, with the old `'possessed'` read as `'controlled'`. */
export function readAimSource(value: unknown): unknown {
    return value === 'possessed' ? 'controlled' : value;
}

/** A Character's (or a 2D body's settings') "drive without a controller" flag, from either spelling. */
export function readDriveWithoutController(data: any): boolean | undefined {
    if (!data || typeof data !== 'object') return undefined;
    const v = 'driveWithoutController' in data ? data.driveWithoutController : data.driveWhenUnpossessed;
    return typeof v === 'boolean' ? v : undefined;
}

/**
 * Rewrite a node subtree's JSON to the current spellings, in place, and return it. For code that compares or merges
 * saved JSON as data (a template variant laid over its base) rather than parsing it, where one side may be old and
 * the other new.
 */
export function upgradeControlJson<T>(json: T): T {
    const walk = (n: any): void => {
        if (!n || typeof n !== 'object') return;
        if ('possessedId' in n) {
            if (!('controlledId' in n)) n.controlledId = n.possessedId;
            delete n.possessedId;
        }
        if (n.aimSource === 'possessed') n.aimSource = 'controlled';
        if ('driveWhenUnpossessed' in n) {
            if (!('driveWithoutController' in n)) n.driveWithoutController = n.driveWhenUnpossessed;
            delete n.driveWhenUnpossessed;
        }
        const body2D = n.characterBody2D;
        if (body2D && typeof body2D === 'object' && 'driveWhenUnpossessed' in body2D) {
            if (!('driveWithoutController' in body2D)) body2D.driveWithoutController = body2D.driveWhenUnpossessed;
            delete body2D.driveWhenUnpossessed;
        }
        if (Array.isArray(n.children)) for (const c of n.children) walk(c);
    };
    walk(json);
    return json;
}
