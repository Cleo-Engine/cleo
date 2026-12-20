import type { Animation, Skin } from '../animatedModel';
import { bakeMotionTable, frameAt, frameTime, type MotionTable } from './motionBake';
import { motionDatabaseKey, type MotionDatabase } from './motionDatabase';
import { frameCost, frameCostByGroup, frameExtra, searchMotion, setQueryTrajectory } from './motionSearch';
import type { PredictedPath } from './trajectory';
import { Inertializer } from './inertialize';

// ---------------------------------------------------------------------------
// Playing a motion database: which stretch, and where in it, plays now. Every search interval (and whenever the
// stretch is about to run out) it builds a query from the frame playing (its pose and motion) with the path the
// character means to take, and moves to the best frame elsewhere if that one fits the path better than carrying on.
// The Animator does the rest: it plays the clip, applies the switch as an inertialization, and keeps the mesh on
// the character. No Node, no Scene.
// ---------------------------------------------------------------------------

/** How a motion state plays its database. */
export interface MotionPlayOptions {
    /** Only frames with one of these tags; 0 allows every frame. */
    tagMask: number;
    /** The databases of a merged set it may play (bits over `MotionTable.databaseNames`); 0 or absent, all of them. */
    databaseMask?: number;
    /** Seconds between searches while the current frame still fits. */
    searchInterval: number;
    /** Seconds for a switch's offset to halve. */
    blendHalfLife: number;
    /**
     * The values the table's attributes are matched against, in its order (NaN leaves one out): written by the
     * animator from its parameters before each update.
     */
    attributes?: Float32Array;
}

/** A switch is taken only when it beats carrying on by more than this (in scaled feature units). */
const SWITCH_BIAS = 0.05;
/** Seconds either side of the frame playing that do not count as a switch: carrying on is already that. */
const CONTINUATION = 0.2;
/**
 * Between searches the wanted path is looked at this often (seconds), and a search runs at once when it has moved
 * off the one last searched for by more than {@link REACT_DISTANCE} (model units) at any of its points, or turned
 * a facing by more than {@link REACT_ANGLE}: a stick flicked the other way, a stop, or a camera swung round is
 * answered on the frame it happens instead of up to a search interval later.
 */
const REACT_EVERY = 1 / 30;
const REACT_DISTANCE = 0.2;
const REACT_ANGLE = 20 * Math.PI / 180;

/** Whether `next` asks for something else than `last`: a point moved or a facing turned past the reaction limits. */
export function pathChanged(last: PredictedPath, next: PredictedPath, distance = REACT_DISTANCE, angle = REACT_ANGLE): boolean {
    const n = Math.min(last.positions.length, next.positions.length);
    for (let i = 0; i + 1 < n; i += 2) {
        if (Math.hypot(next.positions[i] - last.positions[i], next.positions[i + 1] - last.positions[i + 1]) > distance) return true;
    }
    const cos = Math.cos(angle);
    const m = Math.min(last.directions.length, next.directions.length);
    for (let i = 0; i + 1 < m; i += 2) {
        const a = Math.hypot(last.directions[i], last.directions[i + 1]), b = Math.hypot(next.directions[i], next.directions[i + 1]);
        if (a < 1e-6 || b < 1e-6) continue;
        if ((last.directions[i] * next.directions[i] + last.directions[i + 1] * next.directions[i + 1]) / (a * b) < cos) return true;
    }
    return false;
}

/** What the last search saw, for a debugger. */
export interface MotionSearchReport {
    /** Cost of carrying on, and of the best frame elsewhere. */
    currentCost: number;
    bestCost: number;
    /** The best frame's cost, group by group. */
    groups: { name: string; cost: number }[];
    switched: boolean;
}

/**
 * Write the pose and motion part of a query (everything before the path) from frame `frame` of another table, measured
 * as that table measured it and centred and scaled as `table` does. False, and nothing written, where the two do not
 * measure the same things in the same order (other bones, other weights left out): the pose is then not known.
 */
export function seedQueryPose(table: MotionTable, query: Float32Array, from: MotionTable, frame: number): boolean {
    const o = table.trajectoryOffset;
    if (o <= 0 || from.trajectoryOffset !== o || frame < 0 || frame >= from.frames) return false;
    const pose = (t: MotionTable) => t.groups.filter(g => g.offset < o).map(g => `${g.name}:${g.offset}:${g.size}`).join('|');
    if (pose(table) !== pose(from)) return false;
    for (let d = 0; d < o; d++) {
        const raw = from.features[frame * from.dims + d] / (from.scale[d] || 1) + from.mean[d];
        query[d] = (raw - table.mean[d]) * table.scale[d];
    }
    return true;
}

export class MotionPlayer {
    /** The stretch playing (an index into `table.ranges`) and the clip time in it. */
    range = 0;
    time = 0;
    readonly query: Float32Array;
    readonly inertia = new Inertializer();
    /** Seconds since the last search. */
    private sinceSearch = Infinity;
    /**
     * The stretch and clip time the frames playing were switched to: what has played since, for the database's
     * `reselectHistory`. Range -1: not known (moved by its owner), nothing is held back.
     */
    private playedRange = -1;
    private playedFrom = 0;
    /** What played before that (stretch, clip times from and to), and when it was left (`clock`), for the same. */
    private recent: { range: number; from: number; to: number; at: number }[] = [];
    /** Seconds since the wanted path was last looked at between searches. */
    private sinceReact = 0;
    /** Searches run early because the wanted path changed (for a debugger). */
    reactions = 0;
    /** Times (on `clock`) of recent switches, for a rate. */
    private switches: number[] = [];
    private clock = 0;
    lastSearch: MotionSearchReport | null = null;
    /** The path the last search compared against, in the character's frame. */
    lastPath: PredictedPath | null = null;

    constructor(readonly table: MotionTable, public opts: MotionPlayOptions) {
        this.query = new Float32Array(table.dims);
    }

    /** True when the table has a frame this player may play at all. */
    get playable(): boolean {
        if (!this.table.frames) return false;
        const m = this.opts.tagMask, d = this.databaseMask;
        return this.table.ranges.some(r => (!m || (r.tags & m) !== 0) && (!d || (r.databases & d) !== 0));
    }

    /** The databases it may play now: its options', where the table is a merged set. */
    private get databaseMask(): number {
        return this.table.databaseNames?.length ? (this.opts.databaseMask ?? 0) : 0;
    }

    /**
     * Whether the frames playing may go on playing under the tags asked for: the frame on screen and the next one
     * both carry one. A stretch tag ending ahead (a walk running into a crouch the state does not search) is searched
     * away from before it plays, as the end of a stretch is.
     */
    private allowedAt(range: number, time: number, step: number): boolean {
        const m = this.opts.tagMask, d = this.databaseMask;
        const t = this.table, r = t.ranges[range];
        // A database the state no longer searches (another set picked): searched away from at once.
        if (d && (r.databases & d) === 0) return false;
        if (!m) return true;
        if ((r.tags & m) === 0) return false;
        return (t.frameTags[frameAt(t, range, time)] & m) !== 0 && (t.frameTags[frameAt(t, range, Math.min(r.end, time + step))] & m) !== 0;
    }

    /** The clip of the stretch playing. */
    get clip(): Animation { return this.table.clips[this.table.ranges[this.range].clip]; }

    /** Switches over the last second. */
    get switchesPerSecond(): number { return this.switches.length; }

    /** Start on the frame that best fits `path` from a neutral pose. */
    /**
     * Pick the first frame: the one that fits `path`, and, coming from a frame of another table (the motion state
     * before this one), its pose and motion too, where the two tables measure them alike (see {@link seedQueryPose}).
     */
    start(path: PredictedPath | null, from?: { table: MotionTable; frame: number }): void {
        const t = this.table;
        this.query.fill(0);
        this.seeded = !!from && seedQueryPose(t, this.query, from.table, from.frame);
        if (path) setQueryTrajectory(t, this.query, path.positions, path.directions, path.history);
        this.lastPath = path;
        const m = searchMotion(t, this.query, { tagMask: this.opts.tagMask, databaseMask: this.databaseMask, attributes: this.opts.attributes });
        const f = m.frame >= 0 ? m.frame : this.firstAllowedFrame();
        this.range = t.frameRange[f];
        this.time = frameTime(t, f);
        this.playedRange = this.range;
        this.playedFrom = this.time;
        this.sinceSearch = 0;
        this.inertia.clear();
    }

    private firstAllowedFrame(): number {
        const t = this.table, m = this.opts.tagMask, d = this.databaseMask;
        for (let f = 0; f < t.frames; f++) if ((!m || (t.frameTags[f] & m)) && (!d || (t.frameDatabases[f] & d))) return f;
        return 0;
    }

    /**
     * Decide whether to switch, before the clock moves `dt`. `path` is asked for only when a search runs. Returns
     * true when the stretch or the time changed (a switch: the caller inertializes).
     */
    update(dt: number, path: () => PredictedPath | null): boolean {
        const t = this.table;
        if (this.locked) return false;
        this.clock += Math.max(0, dt);
        while (this.switches.length && this.switches[0] < this.clock - 1) this.switches.shift();
        this.sinceSearch += Math.max(0, dt);
        this.sinceReact += Math.max(0, dt);
        const r = t.ranges[this.range];
        const step = Math.max(dt, 1 / t.settings.sampleRate);
        const runningOut = this.time + step >= r.end - 1e-4;
        const allowed = this.allowedAt(this.range, this.time, step);
        // Inside a stretch played through: no switch until it ends, unless asked to search (a state change).
        if (!runningOut && allowed && t.hold?.[frameAt(t, this.range, this.time)] && Number.isFinite(this.sinceSearch)) return false;
        let fresh: PredictedPath | null | undefined;
        if (!runningOut && allowed && this.sinceSearch < this.opts.searchInterval) {
            // Not due: search early only when what the character is asked to do has changed.
            if (!this.lastPath || this.sinceReact < REACT_EVERY) return false;
            this.sinceReact = 0;
            fresh = path();
            if (!fresh || !pathChanged(this.lastPath, fresh)) return false;
            this.reactions++;
        }
        this.sinceSearch = 0;
        this.sinceReact = 0;

        const cur = frameAt(t, this.range, this.time);
        this.query.set(t.features.subarray(cur * t.dims, (cur + 1) * t.dims));
        const p = fresh !== undefined ? fresh : path();
        this.lastPath = p;
        if (p) setQueryTrajectory(t, this.query, p.positions, p.directions, p.history);
        const attributes = this.opts.attributes;
        // Carrying on costs what the frame playing costs, its bias and attributes too, with the database's continuing bias.
        const carryOn = runningOut || !allowed ? Infinity
            : frameCost(t, this.query, cur) + frameExtra(t, cur, attributes) + t.settings.continuingBias;
        const near = Math.round(CONTINUATION * t.settings.sampleRate);
        // What has just played is not gone back to (the database's `reselectHistory`): neither what it has played since it
        // switched here nor that much before it, the way back into a loop of a pose that hardly moves.
        const history = t.settings.reselectHistory;
        const played = history > 0 && this.playedRange === this.range ? Math.max(0, this.time - this.playedFrom) + history : 0;
        const back = Math.max(near, Math.round(played * t.settings.sampleRate));
        // And what played before that, a moment ago: the way into a loop of two stretches taking turns.
        while (this.recent.length && this.recent[0].at < this.clock - history) this.recent.shift();
        const skips = history > 0 && this.recent.length
            ? this.recent.map(p => [frameAt(t, p.range, Math.max(t.ranges[p.range].start, p.from - history)), frameAt(t, p.range, p.to)] as [number, number])
            : undefined;
        const m = searchMotion(t, this.query, {
            tagMask: this.opts.tagMask, databaseMask: this.databaseMask, attributes, skips,
            skipFrom: cur - back, skipTo: cur + near,
            bestCost: Number.isFinite(carryOn) ? carryOn - SWITCH_BIAS : Infinity,
        });
        this.lastSearch = {
            currentCost: carryOn,
            bestCost: m.cost,
            groups: m.frame >= 0 ? frameCostByGroup(t, this.query, m.frame, attributes) : [],
            switched: m.frame >= 0,
        };
        if (m.frame < 0) {
            // Nothing better and nowhere to carry on to: keep the frames ahead of the stretch's end, wherever they are.
            if (!runningOut) return false;
            // Not back into what has just played either, where anything else will do: a stretch ending under a pose that
            // hardly moves would otherwise loop its last moments.
            const away = searchMotion(t, this.query, { tagMask: this.opts.tagMask, databaseMask: this.databaseMask, attributes, skips, skipFrom: cur - back, skipTo: cur + near });
            const any = away.frame >= 0 ? away : searchMotion(t, this.query, { tagMask: this.opts.tagMask, databaseMask: this.databaseMask, attributes });
            if (any.frame < 0) return false;
            return this.jumpTo(any.frame);
        }
        return this.jumpTo(m.frame);
    }

    private jumpTo(f: number): boolean {
        const t = this.table;
        const range = t.frameRange[f], time = frameTime(t, f);
        if (range === this.range && Math.abs(time - this.time) < 1e-6) return false;
        this.leave();
        this.range = range;
        this.time = time;
        this.playedRange = range;
        this.playedFrom = time;
        this.switches.push(this.clock);
        return true;
    }

    /** What is playing is left: kept, while the database's `reselectHistory` lasts, as what a search keeps away from. */
    private leave(): void {
        if (this.playedRange < 0 || !(this.table.settings.reselectHistory > 0)) return;
        this.recent.push({ range: this.playedRange, from: this.playedFrom, to: this.time, at: this.clock });
        if (this.recent.length > 8) this.recent.shift();
    }

    /** Search on the next update, whatever the interval: what to match has changed (another state's tags). */
    requestSearch(): void {
        this.sinceSearch = Infinity;
    }

    /**
     * Play `range` from `time` to its end without searching (a vault or a climb, picked for an obstacle). Returns true
     * when that is a switch from what was playing (the caller inertializes). `unlock` hands it back to the search.
     */
    lock(range: number, time: number): boolean {
        this.locked = true;
        if (range === this.range && Math.abs(time - this.time) < 1e-6) return false;
        this.leave();
        this.range = range;
        this.time = time;
        this.playedRange = range;
        this.playedFrom = time;
        this.switches.push(this.clock);
        return true;
    }

    unlock(): void {
        this.locked = false;
        this.sinceSearch = Infinity;
    }

    /** Playing a locked stretch through (see {@link lock}): no search, and the clock stops at its end. */
    locked = false;
    /** Started from another table's frame, its pose in {@link query} (see {@link start}). */
    seeded = false;

    /** Move the clock on, held at the stretch's end (a search moves it on from there). */
    advance(dt: number): void {
        const r = this.table.ranges[this.range];
        this.time = Math.min(r.end, this.time + Math.max(0, dt));
    }
}

// ---- one bake per database, skeleton and clip set ----------------------------------------------------------------

/** Per skeleton, per database: its latest tables, each with the clips it was baked from, oldest first. */
const tables = new WeakMap<Skin, Map<string, { clips: string; table: MotionTable }[]>>();
/**
 * Tables kept per skeleton and database. A table holds its clips' measured frames (and the mirror images it plays),
 * so one baked for a clip set that is gone must go: a character whose clips are put back one at a time, or again
 * and again, would otherwise keep a table for every step, hundreds of megabytes each with long captures.
 */
const TABLES_KEPT = 3;
const dataIds = new WeakMap<object, number>();
let nextClipId = 1;
const idOfData = (o: object) => { let id = dataIds.get(o); if (!id) { id = nextClipId++; dataIds.set(o, id); } return id; };
/**
 * A clip by what plays: its keyframes and where they go. A copy of a clip (`{ ...clip }`, as a character's shared
 * clips are put back onto it) is the same clip and bakes nothing new; a re-import's new keyframes bake again.
 */
const idOf = (a: Animation) => `${idOfData(a.samplers ?? a)}.${idOfData(a.channels ?? a)}`;

/**
 * The baked table for `db` on this skeleton and these clips: baked once, shared by every character playing the
 * same database with the same clips (a crowd of the same NPC bakes once). A clip replaced under the same name
 * (a re-import) bakes again, and the tables of clip sets gone are let go (see {@link TABLES_KEPT}).
 */
export function motionTableFor(db: MotionDatabase, clips: readonly Animation[], skin: Skin): MotionTable {
    const byName = new Map<string, Animation>();
    for (const c of clips) if (!byName.has(c.name)) byName.set(c.name, c);
    const used = [...new Set((db.entries ?? []).map(e => e.clip))].map(n => { const c = byName.get(n); return c ? `${n}#${idOf(c)}` : `${n}#-`; }).join(',');
    const dbKey = motionDatabaseKey(db);
    let bySkin = tables.get(skin);
    if (!bySkin) { bySkin = new Map(); tables.set(skin, bySkin); }
    const kept = bySkin.get(dbKey) ?? [];
    bySkin.set(dbKey, kept);
    const at = kept.findIndex(k => k.clips === used);
    if (at >= 0) {
        const hit = kept[at];
        kept.splice(at, 1);
        kept.push(hit);
        return hit.table;
    }
    const table = bakeMotionTable(db, { clips: byName, skin });
    kept.push({ clips: used, table });
    while (kept.length > TABLES_KEPT) kept.shift();
    return table;
}

/** How many tables are kept for `db` on `skin`: for tests of the cache. */
export function motionTablesKept(db: MotionDatabase, skin: Skin): number {
    return tables.get(skin)?.get(motionDatabaseKey(db))?.length ?? 0;
}
