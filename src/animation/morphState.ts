/**
 * The weights a model's morphs are drawn at, resolved once a frame by NAME from four sources, each over the one
 * before it:
 *
 *  1. the asset's defaults (AnimatedModel.morphDefaults: its own look),
 *  2. the animation curves its Animator plays (clips, fades, layers; see curveNodes.ts),
 *  3. sticky overrides (a script's `setMorph`, the inspector's per-placement value), held until cleared,
 *  4. this frame's writes (`modelNode.morphs.set`, which is what a Sequencer property track uses), dropped once
 *     resolved, so a sequence that stops hands the morph straight back to what was below it.
 *
 * A name the mesh has no morph for is kept (a clip or a script may name morphs another mesh of the same
 * character has) but has no effect here. Pure data: no GPU.
 */
import type { MorphTargets } from './morphTargets';

export class MorphState {
    private _source: MorphTargets | null = null;
    private _index = new Map<string, number>();
    private _weights = new Float32Array(0);
    /** Sticky per-name overrides (script, inspector). */
    readonly overrides = new Map<string, number>();
    /** This frame's writes, cleared by {@link resolve}. */
    readonly frame = new Map<string, number>();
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
        this._resolvedOnce = false;
    }

    get names(): readonly string[] { return this._source?.names ?? []; }

    /** The resolved weights, parallel to the morphs' names. Live: overwritten by the next resolve. */
    get weights(): Float32Array { return this._weights; }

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

    /**
     * Resolve this frame's weights from `defaults` and `curves` (what the Animator's curves are now; null when
     * none play) under the overrides and this frame's writes, then drop the writes. True when any weight changed.
     */
    resolve(defaults: Readonly<Record<string, number>>, curves: ReadonlyMap<string, number> | null): boolean {
        const names = this.names;
        let changed = !this._resolvedOnce;
        for (let k = 0; k < names.length; k++) {
            const name = names[k];
            let w = defaults[name] ?? 0;
            const c = curves?.get(name);
            if (c !== undefined) w = c;
            const o = this.overrides.get(name);
            if (o !== undefined) w = o;
            const f = this.frame.get(name);
            if (f !== undefined) w = f;
            // Compared as stored (float32): a float64 0.2 never equals its float32 and would read as a change.
            w = Number.isFinite(w) ? Math.fround(w) : 0;
            if (this._weights[k] !== w) { this._weights[k] = w; changed = true; }
        }
        this.frame.clear();
        this._resolvedOnce = true;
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
    constructor(private readonly _state: () => MorphState | null) { super(); }
    override get(name: string): number | undefined {
        const s = this._state();
        return s && s.has(name) ? s.frame.get(name) ?? s.weightOf(name) : undefined;
    }
    override has(name: string): boolean { return !!this._state()?.has(name); }
    override set(name: string, weight: number): this {
        const s = this._state();
        if (s && typeof weight === 'number' && Number.isFinite(weight)) s.frame.set(name, weight);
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
