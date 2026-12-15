// ---------------------------------------------------------------------------
// A motion database: which clips (and which stretches of them) a motion-matching state may play, what it
// compares to choose a frame, and how quickly it moves. Pure data plus defaults; the baked form, built from
// the clips themselves on the character that plays them, is motionBake.ts.
//
// Small on purpose. A state embeds a copy of this (as a blend space's state embeds its field), so it rides
// through scene saves, templates and the published game unchanged; what is derived from the clips (the
// feature table) is rebuilt where it plays and never shipped.
// ---------------------------------------------------------------------------

/** One clip in the database: the stretches of it to use, what they are, and whether its mirror image joins too. */
export interface MotionDatabaseEntry {
    /** The clip's name on the skeleton. */
    clip: string;
    /** The stretches used, in the clip's seconds. Absent: the whole clip. */
    ranges?: [number, number][];
    /** Stretches never used (a capture's calibration pose, a stumble), cut out of `ranges`. */
    exclude?: [number, number][];
    /** What the frames are (`walk`, `crouched`), for a state to pick a subset by. */
    tags?: string[];
    /**
     * Also use the clip mirrored left to right: a capture that only ever turned left then turns right as well.
     * Its frames carry the same tags.
     */
    mirror?: boolean;
    /**
     * The clip vaults or climbs an obstacle in this stretch (one stretch: its `ranges`' first). A motion state that
     * moves by `'traverse'` picks among such stretches by how well they fit the obstacle it is given.
     */
    traverse?: MotionTraverse;
    /**
     * The clip jumps in this stretch (one stretch: its `ranges`' first): leaves the ground and lands. A motion state
     * that moves by `'air'` picks among such stretches as the character leaves the ground.
     */
    jump?: MotionJump;
}

/** A jump a stretch of capture makes: when its feet leave the ground and when they touch it again. */
export interface MotionJump {
    /** Clip seconds at which the last foot leaves the ground. */
    takeoff: number;
    /** Clip seconds at which the first foot touches it again. */
    land: number;
}

/** An obstacle a stretch of capture vaults or climbs. */
export interface MotionTraverse {
    /** Clip seconds at which the hands (or the leading foot) meet the obstacle's edge. */
    contact: number;
    /** The obstacle's height above the floor the stretch starts on, in model units. */
    height: number;
    /** How deep it is, in model units: a wall to vault (thin) or a ledge to climb onto (deep). */
    depth?: number;
}

/** One bone the search compares, by humanoid slot (`foot.L`, `hand.R`), and how much each of its measures counts. */
export interface MotionFeatureBone {
    slot: string;
    /** Weight of where it is, relative to the hips on the ground. 0 leaves it out. */
    position?: number;
    /** Weight of how it moves. 0 leaves it out. */
    velocity?: number;
}

/** The path ahead the search compares: where the character will be, and which way it will face. */
export interface MotionTrajectory {
    /** Seconds ahead, in order. */
    times?: number[];
    /** Weight of where it will be. */
    position?: number;
    /** Weight of which way it will face. */
    direction?: number;
}

export interface MotionDatabase {
    entries: MotionDatabaseEntry[];
    /** The bones compared. Absent: both feet, where they are and how they move. */
    bones?: MotionFeatureBone[];
    /** Weight of how the hips move. */
    hipsVelocity?: number;
    trajectory?: MotionTrajectory;
    /** Frames a second the clips are measured at. */
    sampleRate?: number;
    /** Seconds between searches while the current frame still fits. */
    searchInterval?: number;
    /** Seconds for a switch's difference in pose to halve (inertialization). */
    blendHalfLife?: number;
}

/** Every setting of a database, defaulted and clamped. */
export interface MotionSettings {
    bones: Required<MotionFeatureBone>[];
    hipsVelocity: number;
    trajectory: Required<MotionTrajectory>;
    sampleRate: number;
    searchInterval: number;
    blendHalfLife: number;
}

export const MOTION_DATABASE_DEFAULTS: MotionSettings = {
    bones: [
        { slot: 'foot.L', position: 0.75, velocity: 1 },
        { slot: 'foot.R', position: 0.75, velocity: 1 },
    ],
    hipsVelocity: 1,
    trajectory: { times: [1 / 3, 2 / 3, 1], position: 1, direction: 1.5 },
    sampleRate: 30,
    searchInterval: 0.1,
    blendHalfLife: 0.1,
};

const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** The settings a database plays by: its own, with every missing or unusable one defaulted. */
export function motionSettings(db: Pick<MotionDatabase, 'bones' | 'hipsVelocity' | 'trajectory' | 'sampleRate' | 'searchInterval' | 'blendHalfLife'>): MotionSettings {
    const d = MOTION_DATABASE_DEFAULTS;
    const bones = (db.bones?.length ? db.bones : d.bones)
        .filter(b => typeof b?.slot === 'string' && b.slot.length > 0)
        .map(b => ({ slot: b.slot, position: Math.max(0, finite(b.position, 0)), velocity: Math.max(0, finite(b.velocity, 0)) }));
    const times = (db.trajectory?.times?.length ? db.trajectory.times : d.trajectory.times)
        .filter(t => Number.isFinite(t) && t > 0)
        .sort((a, b) => a - b);
    return {
        bones,
        hipsVelocity: Math.max(0, finite(db.hipsVelocity, d.hipsVelocity)),
        trajectory: {
            times: times.length ? times : d.trajectory.times,
            position: Math.max(0, finite(db.trajectory?.position, d.trajectory.position)),
            direction: Math.max(0, finite(db.trajectory?.direction, d.trajectory.direction)),
        },
        sampleRate: Math.min(120, Math.max(5, finite(db.sampleRate, d.sampleRate))),
        searchInterval: Math.min(2, Math.max(0.02, finite(db.searchInterval, d.searchInterval))),
        blendHalfLife: Math.min(1, Math.max(0, finite(db.blendHalfLife, d.blendHalfLife))),
    };
}

/** Every tag the database's entries use, in first-seen order. Bit `i` of a frame's tag mask is `tags[i]`. */
export function motionTags(db: Pick<MotionDatabase, 'entries'>): string[] {
    const out: string[] = [];
    for (const e of db.entries ?? []) for (const t of e.tags ?? []) if (!out.includes(t)) out.push(t);
    return out;
}

/**
 * The stretches of a clip `duration` seconds long that an entry uses: its ranges (or the whole clip) clamped to
 * the clip, with its exclusions cut out, in order. Stretches shorter than `minLength` are dropped.
 */
export function entrySpans(entry: Pick<MotionDatabaseEntry, 'ranges' | 'exclude'>, duration: number, minLength = 0): [number, number][] {
    let spans: [number, number][] = (entry.ranges?.length ? entry.ranges : [[0, duration]])
        .map(([a, b]) => [Math.max(0, Math.min(a, b)), Math.min(duration, Math.max(a, b))] as [number, number])
        .filter(([a, b]) => b > a)
        .sort((x, y) => x[0] - y[0]);
    for (const [ea, eb] of entry.exclude ?? []) {
        const lo = Math.min(ea, eb), hi = Math.max(ea, eb);
        spans = spans.flatMap(([a, b]): [number, number][] => {
            if (hi <= a || lo >= b) return [[a, b]];
            const out: [number, number][] = [];
            if (lo > a) out.push([a, lo]);
            if (hi < b) out.push([hi, b]);
            return out;
        });
    }
    return spans.filter(([a, b]) => b - a >= minLength);
}

/**
 * A key for what a database bakes into: everything but the playback settings (search interval, half-life),
 * which change nothing in the table. Two states embedding equal databases share one baked table.
 */
export function motionDatabaseKey(db: MotionDatabase): string {
    const s = motionSettings(db);
    return JSON.stringify({
        e: (db.entries ?? []).map(e => [e.clip, e.ranges ?? null, e.exclude ?? null, e.tags ?? [], !!e.mirror, ...(e.traverse ? [e.traverse] : []), ...(e.jump ? [{ j: e.jump }] : [])]),
        b: s.bones.map(b => [b.slot, b.position, b.velocity]),
        h: s.hipsVelocity,
        t: [s.trajectory.times, s.trajectory.position, s.trajectory.direction],
        r: s.sampleRate,
    });
}
