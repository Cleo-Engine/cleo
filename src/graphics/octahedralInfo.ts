// What an octahedral impostor's atlas was baked from (terrain/octahedralImpostor.ts has the projection itself): the
// part a placed model's LOD group (core/scene/nodes/lodGroupNode.ts) reads, kept apart so the runtime core reaches
// none of the landscape feature's modules. Pure.

/** A V3 as the impostor maths spells it. */
export type OctaV3 = [number, number, number];

export interface OctahedralImpostorInfo {
    /** Frames per side of the atlas. */
    frames: number;
    /** Radius of the captured sphere, model units. */
    radius: number;
    /** Centre of the captured sphere, model space. */
    center: OctaV3;
}

/** Read one tolerantly, or null. */
export function parseOctahedralInfo(raw: unknown): OctahedralImpostorInfo | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const frames = Math.round(Number(o.frames));
    const radius = Number(o.radius);
    const c = Array.isArray(o.center) ? o.center.map(Number) : null;
    if (!(frames >= 2 && frames <= 32) || !(radius > 0) || !c || c.length < 3 || c.some(v => !Number.isFinite(v))) return null;
    return { frames, radius, center: [c[0], c[1], c[2]] };
}
