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

export class MotionPlayer {
    /** The stretch playing (an index into `table.ranges`) and the clip time in it. */
    range = 0;
    time = 0;
    readonly query: Float32Array;
    readonly inertia = new Inertializer();
    /** Seconds since the last search. */
    private sinceSearch = Infinity;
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
        const m = this.opts.tagMask;
        return !m || this.table.ranges.some(r => (r.tags & m) !== 0);
    }

    /** The clip of the stretch playing. */
    get clip(): Animation { return this.table.clips[this.table.ranges[this.range].clip]; }

    /** Switches over the last second. */
    get switchesPerSecond(): number { return this.switches.length; }

    /** Start on the frame that best fits `path` from a neutral pose. */
    start(path: PredictedPath | null): void {
        const t = this.table;
        this.query.fill(0);
        if (path) setQueryTrajectory(t, this.query, path.positions, path.directions);
        this.lastPath = path;
        const m = searchMotion(t, this.query, { tagMask: this.opts.tagMask, attributes: this.opts.attributes });
        const f = m.frame >= 0 ? m.frame : this.firstAllowedFrame();
        this.range = t.frameRange[f];
        this.time = frameTime(t, f);
        this.sinceSearch = 0;
        this.inertia.clear();
    }

    private firstAllowedFrame(): number {
        const t = this.table, m = this.opts.tagMask;
        for (let f = 0; f < t.frames; f++) if (!m || (t.frameTags[f] & m)) return f;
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
        const runningOut = this.time + Math.max(dt, 1 / t.settings.sampleRate) >= r.end - 1e-4;
        const allowed = !this.opts.tagMask || (r.tags & this.opts.tagMask) !== 0;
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
        if (p) setQueryTrajectory(t, this.query, p.positions, p.directions);
        const attributes = this.opts.attributes;
        // Carrying on costs what the frame playing costs, its bias and attributes too, with the database's continuing bias.
        const carryOn = runningOut || !allowed ? Infinity
            : frameCost(t, this.query, cur) + frameExtra(t, cur, attributes) + t.settings.continuingBias;
        const near = Math.round(CONTINUATION * t.settings.sampleRate);
        const m = searchMotion(t, this.query, {
            tagMask: this.opts.tagMask, attributes,
            skipFrom: cur - near, skipTo: cur + near,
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
            const any = searchMotion(t, this.query, { tagMask: this.opts.tagMask, attributes });
            if (any.frame < 0) return false;
            return this.jumpTo(any.frame);
        }
        return this.jumpTo(m.frame);
    }

    private jumpTo(f: number): boolean {
        const t = this.table;
        const range = t.frameRange[f], time = frameTime(t, f);
        if (range === this.range && Math.abs(time - this.time) < 1e-6) return false;
        this.range = range;
        this.time = time;
        this.switches.push(this.clock);
        return true;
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
        this.range = range;
        this.time = time;
        this.switches.push(this.clock);
        return true;
    }

    unlock(): void {
        this.locked = false;
        this.sinceSearch = Infinity;
    }

    /** Playing a locked stretch through (see {@link lock}): no search, and the clock stops at its end. */
    locked = false;

    /** Move the clock on, held at the stretch's end (a search moves it on from there). */
    advance(dt: number): void {
        const r = this.table.ranges[this.range];
        this.time = Math.min(r.end, this.time + Math.max(0, dt));
    }
}

// ---- one bake per database, skeleton and clip set ----------------------------------------------------------------

const tables = new WeakMap<Skin, Map<string, MotionTable>>();
const clipIds = new WeakMap<Animation, number>();
let nextClipId = 1;
const idOf = (a: Animation) => { let id = clipIds.get(a); if (!id) { id = nextClipId++; clipIds.set(a, id); } return id; };

/**
 * The baked table for `db` on this skeleton and these clips: baked once, shared by every character playing the
 * same database with the same clips (a crowd of the same NPC bakes once). A clip replaced under the same name
 * (a re-import) bakes again.
 */
export function motionTableFor(db: MotionDatabase, clips: readonly Animation[], skin: Skin): MotionTable {
    const byName = new Map<string, Animation>();
    for (const c of clips) if (!byName.has(c.name)) byName.set(c.name, c);
    const used = [...new Set((db.entries ?? []).map(e => e.clip))].map(n => { const c = byName.get(n); return c ? `${n}#${idOf(c)}` : `${n}#-`; });
    const key = `${motionDatabaseKey(db)}|${used.join(',')}`;
    let bySkin = tables.get(skin);
    if (!bySkin) { bySkin = new Map(); tables.set(skin, bySkin); }
    let table = bySkin.get(key);
    if (!table) {
        table = bakeMotionTable(db, { clips: byName, skin });
        bySkin.set(key, table);
    }
    return table;
}
