/**
 * Corrective shapes: morphs a skeleton drives from how far a bone has turned, so a mesh keeps its volume where
 * skinning alone pinches or collapses it (an elbow's inner crease, a shoulder raised, a knee bent, a wrist
 * twisted). Authored on the rig (Studio's Skeleton part ▸ Correctives) and carried on the skin
 * (`Skin.correctives`), by bone and morph NAME, so every model on the skeleton with that morph follows.
 *
 * Each frame the Animator measures each corrective's bone: its turn from rest about one of its own axes (the twist
 * of the turn about that axis, so the bone's other turns do not count), and maps the angle from `from` to `to`
 * degrees onto 0..1. The weights reach the model's morphs added on top of everything else (MorphState).
 * Pure math: no scene, no GPU.
 */
import { quat } from 'gl-matrix';

export interface MorphCorrective {
    /** The morph it drives, by name. */
    morph: string;
    /** The bone whose turn drives it, by name. */
    bone: string;
    /** The bone's own axis (at rest) the turn is measured about. */
    axis: 'x' | 'y' | 'z';
    /** Degrees of turn about the axis, from rest, where the morph starts (weight 0) and where it is full (weight 1). */
    from: number;
    to: number;
}

/** The correctives in `raw` worth keeping: a morph, a bone, an axis and two different angles each. */
export function parseCorrectives(raw: unknown): MorphCorrective[] {
    if (!Array.isArray(raw)) return [];
    const out: MorphCorrective[] = [];
    for (const r of raw) {
        if (!r || typeof r !== 'object') continue;
        const c = r as Partial<MorphCorrective>;
        const axis = c.axis === 'x' || c.axis === 'y' || c.axis === 'z' ? c.axis : null;
        const from = Number(c.from), to = Number(c.to);
        if (typeof c.morph !== 'string' || !c.morph || typeof c.bone !== 'string' || !c.bone || !axis) continue;
        if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) continue;
        out.push({ morph: c.morph, bone: c.bone, axis, from, to });
    }
    return out;
}

const AXIS = { x: 0, y: 1, z: 2 } as const;

/**
 * A bone's turn from `rest` to `local` about its own `axis`, degrees in (-180, 180]: the twist part of
 * `rest⁻¹ × local`, so a swing about another axis adds nothing.
 */
export function turnAbout(rest: quat, local: quat, axis: 'x' | 'y' | 'z', scratch: quat = quat.create()): number {
    const d = quat.multiply(scratch, quat.invert(scratch, rest), local);
    const along = d[AXIS[axis]];
    let angle = 2 * Math.atan2(along, d[3]);
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle <= -Math.PI) angle += 2 * Math.PI;
    return angle * 180 / Math.PI;
}

/** A corrective's weight at `degrees`: 0 at `from`, 1 at `to`, held beyond either. */
export function correctiveWeight(c: Pick<MorphCorrective, 'from' | 'to'>, degrees: number): number {
    const u = (degrees - c.from) / (c.to - c.from);
    return u <= 0 ? 0 : u >= 1 ? 1 : u;
}
