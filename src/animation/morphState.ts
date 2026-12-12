/**
 * The weights a model's morphs are drawn at, resolved once a frame by NAME from four sources, each over the one
 * before it:
 *
 *  1. the asset's defaults (AnimatedModel.morphDefaults: its own look),
 *  2. the animation curves its Animator plays (clips, fades, layers; see curveNodes.ts), and where it plays none of
 *     a name, the curves its character's face SHARES from the other parts' animators (FaceController); curves the
 *     face CONSUMES (they name its controls) are not morph weights here, whatever morph shares their name,
 *  3. sticky overrides (a script's `setMorph`, the inspector's per-placement value), held until cleared; then the
 *     DRIVERS, added on top (a face's expressions, blinks and looks: FaceController), the sum kept within 0..1 unless
 *     what was under it already went past; and over them an editor's preview (Studio's Model tab sliders), never saved,
 *  4. this frame's writes (`modelNode.morphs.set`, which is what a Sequencer property track uses): each holds for
 *     the tick it was written in (stamped with the model's update tick), so a sequence that stops hands the morph
 *     straight back to what was below it, and two renders of one tick (a split viewport) agree.
 *
 * Corrective weights (a skeleton's bone-driven shapes: an elbow's bulge as it bends; Animator.correctiveValues) are
 * added with the drivers.
 *
 * IN-BETWEENS: a morph named `<name>@<percent>` beside a morph `<name>` is one of that morph's in-between shapes,
 * reached when `<name>`'s weight is at that percent. The weight set on `<name>` is spread over its shapes
 * ({@link drawnWeights}): between two of them it moves from one to the next, below the first it grows from
 * nothing, so a lip curls through its in-between on the way to its full shape. An in-between's own weight is not
 * used.
 *
 * A name the mesh has no morph for is kept (a clip or a script may name morphs another mesh of the same
 * character has) but has no effect here. Pure data: no GPU.
 */

/** A morph with its in-between shapes: the final shape's index and each in-between's, at its weight (0..1). */
export interface InBetweenGroup { final: number; points: { k: number; at: number }[] }

const IN_BETWEEN = /^(.+)@(\d+(?:\.\d+)?)$/;

/** The in-between groups of a list of morph names (see {@link MorphState}). */
export function inBetweenGroups(names: readonly string[]): InBetweenGroup[] {
    const index = new Map(names.map((n, k) => [n, k]));
    const byFinal = new Map<number, { k: number; at: number }[]>();
    names.forEach((n, k) => {
        const m = IN_BETWEEN.exec(n);
        if (!m) return;
        const final = index.get(m[1]);
        const at = Number(m[2]) / 100;
        if (final === undefined || !(at > 0 && at < 1)) return;
        let list = byFinal.get(final);
        if (!list) byFinal.set(final, list = []);
        list.push({ k, at });
    });
    return [...byFinal].map(([final, points]) => ({ final, points: points.sort((a, b) => a.at - b.at) }));
}

/** Whether `name` is an in-between shape of another morph in `names` (shown under that morph, not on its own). */
export function isInBetweenName(name: string, names: ReadonlySet<string> | readonly string[]): boolean {
    const m = IN_BETWEEN.exec(name);
    if (!m) return false;
    return Array.isArray(names) ? names.includes(m[1]) : (names as ReadonlySet<string>).has(m[1]);
}

/** Spread `weight` over a group's shapes into `out` (weights by morph index). */
export function spreadInBetweens(group: InBetweenGroup, weight: number, out: Float32Array): void {
    for (const p of group.points) out[p.k] = 0;
    out[group.final] = 0;
    const shapes = [...group.points, { k: group.final, at: 1 }];
    if (weight <= shapes[0].at) { out[shapes[0].k] = weight / shapes[0].at; return; }
    if (weight >= 1) { out[group.final] = weight; return; }
    for (let i = 1; i < shapes.length; i++) {
        if (weight > shapes[i].at) continue;
        const a = shapes[i - 1], b = shapes[i];
        const u = (weight - a.at) / (b.at - a.at);
        out[a.k] = 1 - u;
        out[b.k] = u;
        return;
    }
}
import type { MorphTargets } from './morphTargets';

export class MorphState {
    private _source: MorphTargets | null = null;
    private _index = new Map<string, number>();
    private _weights = new Float32Array(0);
    private _groups: InBetweenGroup[] = [];
    private _drawn: Float32Array | null = null;
    /** Sticky per-name overrides (script, inspector). */
    readonly overrides = new Map<string, number>();
    /** Weights ADDED to what the defaults, curves and overrides give (a face controller's), until changed or deleted. */
    readonly drivers = new Map<string, number>();
    /** Bone-driven corrective weights by name (the character's Animator: `correctiveValues`), added like drivers. */
    correctives: ReadonlyMap<string, number> | null = null;
    /** Curves another part of the character plays, by name (its face shares them): used where this model's own play none. */
    shared: ReadonlyMap<string, number> | null = null;
    /** Curve names that are a face's controls, not morph weights: skipped as curves. */
    consumed: ReadonlySet<string> | null = null;
    /** An editor's preview values (never saved): over the overrides, under this frame's writes. */
    readonly preview = new Map<string, number>();
    /** This frame's writes and the tick each was made in; see {@link resolve}. */
    readonly frame = new Map<string, { weight: number; tick: number }>();
    /** Bumped every time {@link resolve} changes a weight. */
    version = 0;
    private _resolvedOnce = false;

    /** Point at `morphs` (a mesh's morphs, which can be replaced); weights keep by name. */
    sync(morphs: MorphTargets | null): void {
        if (morphs === this._source) return;
        const old = this._index, oldWeights = this._weights;
        this._source = morphs;
        this._index = new Map((morphs?.names ?? []).map((n, k) => [n, k]));
        this._weights = new Float32Array(this._index.size);
        for (const [name, k] of this._index) {
            const was = old.get(name);
            if (was !== undefined) this._weights[k] = oldWeights[was];
        }
        this._groups = inBetweenGroups(morphs?.names ?? []);
        this._drawn = this._groups.length ? new Float32Array(this._index.size) : null;
        this._resolvedOnce = false;
    }

    get names(): readonly string[] { return this._source?.names ?? []; }

    /** The resolved weights, parallel to the morphs' names. Live: overwritten by the next resolve. */
    get weights(): Float32Array { return this._weights; }

    /**
     * The weights each morph is DRAWN at, parallel to the names: {@link weights} with every morph's weight spread over
     * its in-between shapes. The same array as `weights` when the mesh has none. Live.
     */
    get drawnWeights(): Float32Array { return this._drawn ?? this._weights; }

    /** The last resolved weight of `name`, or 0 for a name the mesh lacks. */
    weightOf(name: string): number {
        const k = this._index.get(name);
        return k === undefined ? 0 : this._weights[k];
    }

    has(name: string): boolean { return this._index.has(name); }

    /** True when any resolved weight is non-zero. */
    get active(): boolean {
        for (const w of this._weights) if (w !== 0) return true;
        return false;
    }

    /** Write `name` for the tick `tick` (and until the model's next update after it). */
    writeFrame(name: string, weight: number, tick: number): void {
        this.frame.set(name, { weight, tick });
    }

    /** This frame's write of `name`, if one is still live at `tick`. */
    frameWeight(name: string, tick: number): number | undefined {
        const f = this.frame.get(name);
        return f && f.tick >= tick - 1 ? f.weight : undefined;
    }

    /**
     * Resolve this tick's weights from `defaults` and `curves` (what the Animator's curves are now; null when none
     * play) under the overrides and this frame's writes. `tick` is the model's update count: a write made during
     * tick `t` (before or after the model's own update) is live until the update after it, then dropped. True when
     * any weight changed.
     */
    resolve(defaults: Readonly<Record<string, number>>, curves: ReadonlyMap<string, number> | null, tick = 0): boolean {
        for (const [name, f] of this.frame) if (f.tick < tick - 1) this.frame.delete(name);
        const names = this.names;
        let changed = !this._resolvedOnce;
        for (let k = 0; k < names.length; k++) {
            const name = names[k];
            let w = defaults[name] ?? 0;
            if (!this.consumed?.has(name)) {
                const c = curves?.get(name) ?? this.shared?.get(name);
                if (c !== undefined) w = c;
            }
            const o = this.overrides.get(name);
            if (o !== undefined) w = o;
            const cv = this.correctives?.get(name);
            if (cv !== undefined && cv !== 0) w = Math.max(Math.min(w + cv, Math.max(1, w)), Math.min(0, w));
            const d = this.drivers.get(name);
            if (d !== undefined && d !== 0) {
                // Added, then kept within 0..1, or within what the base itself reached past it.
                const base = w;
                w = Math.max(Math.min(base + d, Math.max(1, base)), Math.min(0, base));
            }
            const p = this.preview.get(name);
            if (p !== undefined) w = p;
            const f = this.frame.get(name);
            if (f !== undefined) w = f.weight;
            // Compared as stored (float32): a float64 0.2 never equals its float32 and would read as a change.
            w = Number.isFinite(w) ? Math.fround(w) : 0;
            if (this._weights[k] !== w) { this._weights[k] = w; changed = true; }
        }
        this._resolvedOnce = true;
        if (changed && this._drawn) {
            this._drawn.set(this._weights);
            for (const g of this._groups) spreadInBetweens(g, this._weights[g.final], this._drawn);
        }
        if (changed) this.version++;
        return changed;
    }
}

/**
 * A model's morph weights as a Map by name, for property paths (`morphs.jawOpen` on a Sequencer track) and
 * scripts: `get` is the weight drawn now, `has` is true for every morph the mesh has, and `set` writes THIS
 * FRAME's value (a per-frame driver; use `setMorph` for a value that stays).
 */
export class MorphWeights extends Map<string, number> {
    constructor(private readonly _state: () => MorphState | null, private readonly _tick: () => number = () => 0) { super(); }
    override get(name: string): number | undefined {
        const s = this._state();
        return s && s.has(name) ? s.frameWeight(name, this._tick()) ?? s.weightOf(name) : undefined;
    }
    override has(name: string): boolean { return !!this._state()?.has(name); }
    override set(name: string, weight: number): this {
        const s = this._state();
        if (s && typeof weight === 'number' && Number.isFinite(weight)) s.writeFrame(name, weight, this._tick());
        return this;
    }
    override get size(): number { return this._state()?.names.length ?? 0; }
    override keys(): MapIterator<string> { return (this._state()?.names ?? [])[Symbol.iterator]() as MapIterator<string>; }
    override *entries(): MapIterator<[string, number]> {
        const s = this._state();
        if (s) for (const n of s.names) yield [n, s.weightOf(n)];
    }
    override [Symbol.iterator](): MapIterator<[string, number]> { return this.entries(); }
    override forEach(cb: (value: number, key: string, map: Map<string, number>) => void): void {
        for (const [k, v] of this.entries()) cb(v, k, this);
    }
}
