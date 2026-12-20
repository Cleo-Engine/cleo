// ---------------------------------------------------------------------------
// A motion database: which clips (and which stretches of them) a motion-matching state may play, what it
// compares to choose a frame, and how quickly it moves. Pure data plus defaults; the baked form, built from
// the clips themselves on the character that plays them, is motionBake.ts.
//
// Small on purpose. A state embeds a copy of this (as a blend space's state embeds its field), so it rides
// through scene saves, templates and the published application unchanged; what is derived from the clips (the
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
    /** What the frames are (`walk`, `crouched`), for a state to pick a subset by: every frame of the entry. */
    tags?: string[];
    /**
     * Tags for stretches of the clip only, by tag: `{ crouch: [[12, 18.5]] }`, in the clip's seconds. A frame carries
     * the entry's `tags` and every tag one of whose stretches covers it, so one long take holds a walk, a crouch and
     * a run apart, and a transition can carry the tags of both sides.
     */
    tagSpans?: Record<string, [number, number][]>;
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
    /**
     * Stretches made less or more likely, `[start, end, cost]` in the clip's seconds: a positive cost is added to the
     * frames' search cost (picked less), a negative one taken off it (picked more). Prefers the cleanest takes, and
     * keeps an odd stretch for when nothing else fits, without cutting it out.
     */
    bias?: [number, number, number][];
    /**
     * Stretches never switched to: they still play on from before them, but no search starts in them (the middle of
     * a gesture, a stumble's recovery).
     */
    noEntry?: [number, number][];
    /**
     * Stretches played through once in them: no search switches away inside them, so a plant-and-turn or a stop
     * finishes as it was captured. A state change still searches.
     */
    playThrough?: [number, number][];
    /**
     * The values of the database's {@link MotionDatabase.attributes} on this clip: one for the whole clip, or
     * `[start, end, value]` stretches (the attribute's default elsewhere).
     */
    values?: Record<string, number | [number, number, number][]>;
    /**
     * The database the entry comes from, in a set of databases searched together ({@link mergeMotionDatabases}): what a
     * style's `databases` picks it by. Absent in a database of its own.
     */
    database?: string;
}

/**
 * A number each frame carries and a motion state matches against one of its animator's parameters (the slope the
 * character walks on, stairs, a load carried): the search adds `weight · ((value − parameter) / scale)²`.
 */
export interface MotionAttribute {
    name: string;
    /** How much a difference counts against the rest. Default 1. */
    weight?: number;
    /** The difference that counts as one: 10 for degrees of slope. Default 1. */
    scale?: number;
    /** The value of frames no entry gives one. Default 0. */
    default?: number;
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

/** The path the search compares: where the character will be and which way it will face, and where it has been. */
export interface MotionTrajectory {
    /** Seconds ahead, in order. */
    times?: number[];
    /** Weight of where it will be. */
    position?: number;
    /** Weight of which way it will face. */
    direction?: number;
    /**
     * Seconds back: where the character was that long ago, compared with where the frames' own path was. What keeps a
     * search on frames that came the way the character came (a start from a stand, a stop after a sprint). None by
     * default.
     */
    history?: number[];
    /** Weight of where it has been. Default 1. */
    historyWeight?: number;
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
    /** Numbers the frames carry, matched against a motion state's parameters (see {@link MotionAttribute}). */
    attributes?: MotionAttribute[];
    /** Cost added to carrying on with the frames playing: negative keeps a stretch playing longer, positive shorter. */
    continuingBias?: number;
    /**
     * Seconds a search keeps away from what has just played: everything played since the last switch, and this much of
     * the stretch before where it switched in. Without it a pose that hardly moves (standing) is played, found again a
     * moment back in the same stretch and played again, a stutter. 0 (the default): only the frames a fifth of a second
     * either side of the one playing are left out.
     */
    reselectHistory?: number;
}

/** Every setting of a database, defaulted and clamped. */
export interface MotionSettings {
    bones: Required<MotionFeatureBone>[];
    hipsVelocity: number;
    trajectory: Required<MotionTrajectory>;
    sampleRate: number;
    searchInterval: number;
    blendHalfLife: number;
    attributes: Required<MotionAttribute>[];
    continuingBias: number;
    reselectHistory: number;
}

export const MOTION_DATABASE_DEFAULTS: MotionSettings = {
    bones: [
        { slot: 'foot.L', position: 0.75, velocity: 1 },
        { slot: 'foot.R', position: 0.75, velocity: 1 },
    ],
    hipsVelocity: 1,
    trajectory: { times: [1 / 3, 2 / 3, 1], position: 1, direction: 1.5, history: [], historyWeight: 1 },
    sampleRate: 30,
    searchInterval: 0.1,
    blendHalfLife: 0.1,
    attributes: [],
    continuingBias: 0,
    reselectHistory: 0,
};

const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** The settings a database plays by: its own, with every missing or unusable one defaulted. */
export function motionSettings(db: Pick<MotionDatabase, 'bones' | 'hipsVelocity' | 'trajectory' | 'sampleRate' | 'searchInterval' | 'blendHalfLife' | 'attributes' | 'continuingBias' | 'reselectHistory'>): MotionSettings {
    const d = MOTION_DATABASE_DEFAULTS;
    const bones = (db.bones?.length ? db.bones : d.bones)
        .filter(b => typeof b?.slot === 'string' && b.slot.length > 0)
        .map(b => ({ slot: b.slot, position: Math.max(0, finite(b.position, 0)), velocity: Math.max(0, finite(b.velocity, 0)) }));
    const times = (db.trajectory?.times?.length ? db.trajectory.times : d.trajectory.times)
        .filter(t => Number.isFinite(t) && t > 0)
        .sort((a, b) => a - b);
    // Seconds back, nearest last, at most two.
    const history = (db.trajectory?.history ?? [])
        .filter((t, i, all) => Number.isFinite(t) && t > 0 && t <= 2 && all.indexOf(t) === i)
        .sort((a, b) => b - a);
    return {
        bones,
        hipsVelocity: Math.max(0, finite(db.hipsVelocity, d.hipsVelocity)),
        trajectory: {
            times: times.length ? times : d.trajectory.times,
            position: Math.max(0, finite(db.trajectory?.position, d.trajectory.position)),
            direction: Math.max(0, finite(db.trajectory?.direction, d.trajectory.direction)),
            history,
            historyWeight: Math.max(0, finite(db.trajectory?.historyWeight, d.trajectory.historyWeight)),
        },
        sampleRate: Math.min(120, Math.max(5, finite(db.sampleRate, d.sampleRate))),
        searchInterval: Math.min(2, Math.max(0.02, finite(db.searchInterval, d.searchInterval))),
        blendHalfLife: Math.min(1, Math.max(0, finite(db.blendHalfLife, d.blendHalfLife))),
        attributes: (db.attributes ?? [])
            .filter((a, i, all) => typeof a?.name === 'string' && a.name.length > 0 && all.findIndex(b => b?.name === a.name) === i)
            .map(a => ({ name: a.name, weight: Math.max(0, finite(a.weight, 1)), scale: Math.max(1e-6, finite(a.scale, 1)), default: finite(a.default, 0) })),
        continuingBias: finite(db.continuingBias, d.continuingBias),
        reselectHistory: Math.min(5, Math.max(0, finite(db.reselectHistory, d.reselectHistory))),
    };
}

/** Whether clip time `t` lies in one of `spans` (`[start, end, ...]`). */
export function inSpans(spans: readonly (readonly number[])[] | undefined, t: number): boolean {
    for (const s of spans ?? []) if (t >= Math.min(s[0], s[1]) && t <= Math.max(s[0], s[1])) return true;
    return false;
}

/** The cost an entry's bias adds at clip time `t`: every bias stretch covering it, summed. */
export function entryBiasAt(entry: Pick<MotionDatabaseEntry, 'bias'>, t: number): number {
    let c = 0;
    for (const s of entry.bias ?? []) if (t >= Math.min(s[0], s[1]) && t <= Math.max(s[0], s[1]) && Number.isFinite(s[2])) c += s[2];
    return c;
}

/** The value of attribute `name` on an entry at clip time `t`: a stretch's covering it, the entry's own, else `fallback`. */
export function entryValueAt(entry: Pick<MotionDatabaseEntry, 'values'>, name: string, t: number, fallback: number): number {
    const v = entry.values?.[name];
    if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
    for (const s of v ?? []) if (t >= Math.min(s[0], s[1]) && t <= Math.max(s[0], s[1]) && Number.isFinite(s[2])) return s[2];
    return fallback;
}

/** The most databases one motion state searches together: a frame's database is a bit of a 32-bit mask. */
export const MAX_MOTION_DATABASES = 32;

/**
 * Several databases searched as one, each entry marked with the database it comes from (`entry.database`): one bake,
 * one measure of every feature's spread across all of them, so a frame of one costs what a frame of another does and a
 * search can go from a stop to an idle, or a loop to a pivot, by cost alone. A state's styles pick which of them are
 * searched (`AnimationStyle.databases`). The first database's matching settings (bones, path, sample rate, weights)
 * measure them all; the others' are not read. Past {@link MAX_MOTION_DATABASES}, the rest are left out.
 */
export function mergeMotionDatabases(list: readonly { name: string; database: MotionDatabase }[]): MotionDatabase {
    const kept = list.filter((d, i) => d.name && list.findIndex(o => o.name === d.name) === i).slice(0, MAX_MOTION_DATABASES);
    const first = kept[0]?.database;
    const { entries: _entries, ...settings } = first ?? { entries: [] };
    return { ...settings, entries: kept.flatMap(d => (d.database.entries ?? []).map(e => ({ ...e, database: d.name }))) };
}

/** The databases a merged database's entries come from, in first-seen order (empty for a database of its own). */
export function motionDatabaseNames(db: Pick<MotionDatabase, 'entries'>): string[] {
    const out: string[] = [];
    for (const e of db.entries ?? []) if (e.database && !out.includes(e.database)) out.push(e.database);
    return out.slice(0, MAX_MOTION_DATABASES);
}

/**
 * The most tags a database's frames can carry: a frame's tags are the bits of a 32-bit mask. Tags past this many (in
 * {@link motionTags}' order) tag nothing; the bake lists them in `MotionTable.droppedTags`.
 */
export const MAX_MOTION_TAGS = 32;

/** The tags an entry uses: its own, then its stretch tags (those with a stretch). */
export function entryTags(entry: Pick<MotionDatabaseEntry, 'tags' | 'tagSpans'>): string[] {
    const out: string[] = [];
    for (const t of entry.tags ?? []) if (t && !out.includes(t)) out.push(t);
    for (const [t, spans] of Object.entries(entry.tagSpans ?? {})) if (t && spans?.length && !out.includes(t)) out.push(t);
    return out;
}

const SIDE_WORD = /(^|[\s_.-])(left|right|Left|Right|LEFT|RIGHT)$/;
const SIDE_CAMEL = /[a-z0-9](Left|Right)$/;
const SIDE_SWAP: Record<string, string> = { left: 'right', right: 'left', Left: 'Right', Right: 'Left', LEFT: 'RIGHT', RIGHT: 'LEFT' };

/**
 * The tag a mirrored frame carries for `tag`: one naming a side has it swapped, any other is itself. A side is a last
 * word `left` or `right` (`left`, `strafe-left`, `step_Right`) or a camel-case ending (`turnLeft`, `jogBackRight`);
 * `upright` names none. A take that strafes left, mirrored, strafes right, so its frames must say so: a state
 * searching `walkLeft` would otherwise be handed the mirror image of a walk to the left, which goes right.
 */
export function mirroredTag(tag: string): string {
    const word = SIDE_WORD.exec(tag);
    const side = word ? word[2] : SIDE_CAMEL.exec(tag)?.[1];
    return side ? tag.slice(0, tag.length - side.length) + SIDE_SWAP[side] : tag;
}

/**
 * Every tag the database's frames carry, whole-entry and stretch tags alike, in first-seen order: an entry's own, then,
 * when it is mirrored, the {@link mirroredTag}s its mirror image carries. Bit `i` of a frame's tag mask is `tags[i]`,
 * for the first {@link MAX_MOTION_TAGS}.
 */
export function motionTags(db: Pick<MotionDatabase, 'entries'>): string[] {
    const out: string[] = [];
    for (const e of db.entries ?? []) {
        const own = entryTags(e);
        for (const t of own) if (!out.includes(t)) out.push(t);
        if (e.mirror) for (const t of own) { const m = mirroredTag(t); if (!out.includes(m)) out.push(m); }
    }
    return out;
}

/** The tags an entry gives its frame at clip time `t`: its own, and every stretch tag with a stretch covering `t`. */
export function entryTagsAt(entry: Pick<MotionDatabaseEntry, 'tags' | 'tagSpans'>, t: number): string[] {
    const out = (entry.tags ?? []).filter((x, i, all) => x && all.indexOf(x) === i);
    for (const [tag, spans] of Object.entries(entry.tagSpans ?? {})) if (tag && !out.includes(tag) && inSpans(spans, t)) out.push(tag);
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
        e: (db.entries ?? []).map(e => [e.clip, e.ranges ?? null, e.exclude ?? null, e.tags ?? [], !!e.mirror, ...(e.traverse ? [e.traverse] : []), ...(e.jump ? [{ j: e.jump }] : []),
            ...(e.database ? [{ d: e.database }] : []),
            ...(e.tagSpans && Object.keys(e.tagSpans).length ? [{ s: e.tagSpans }] : []),
            ...(e.bias?.length || e.noEntry?.length || e.playThrough?.length || e.values ? [{ b: e.bias ?? null, n: e.noEntry ?? null, p: e.playThrough ?? null, v: e.values ?? null }] : [])]),
        b: s.bones.map(b => [b.slot, b.position, b.velocity]),
        h: s.hipsVelocity,
        t: [s.trajectory.times, s.trajectory.position, s.trajectory.direction, ...(s.trajectory.history.length ? [s.trajectory.history, s.trajectory.historyWeight] : [])],
        r: s.sampleRate,
        ...(s.attributes.length ? { a: s.attributes } : {}),
        ...(s.continuingBias ? { c: s.continuingBias } : {}),
    });
}
