/**
 * Mixer snapshots: saved mixes an application moves between ("combat", "underwater", "pause menu"). A snapshot is a
 * sparse map of parameter paths to values (mixerConfig.ts SnapshotConfig); what it does not name keeps the live mix's
 * value.
 *
 * Two kinds of use, blended in order over the live values:
 * - ONE base snapshot at a time, crossfaded: going to another fades the old one out as the new one fades in.
 * - Any number of OVERLAYS, each with an intensity 0..1 that moves over time (a reverb zone's weight, a low-health
 *   filter), stacked by their order in the project's list (later on top).
 *
 * Blending: a level in dB moves linearly in dB, a frequency in log space, anything else linearly, and a mute flips
 * at half way. Pure: the mixer asks for the values each frame and applies them.
 */

import type { SnapshotConfig, SnapshotValue } from './mixerConfig';

interface Layer {
    id: string;
    weight: number;
    target: number;
    /** Weight per second towards `target` (Infinity: at once). */
    rate: number;
}

/** How a path blends: dB levels and plain numbers linearly, frequencies in log space, mutes as a switch. */
export function blendValue(path: string, from: SnapshotValue, to: SnapshotValue, w: number): SnapshotValue {
    if (w <= 0) return from;
    if (w >= 1) return to;
    if (typeof from === 'boolean' || typeof to === 'boolean') return w >= 0.5 ? to : from;
    if (/requency$/.test(path) && from > 0 && to > 0) return Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * w);
    return from + (to - from) * w;
}

/** The weighted mean of `entries` (weights summing to 1): in log space for a frequency, the heaviest for a mute. */
export function weightedValue(path: string, entries: readonly (readonly [SnapshotValue, number])[]): SnapshotValue {
    if (entries.some(([v]) => typeof v === 'boolean')) {
        let best = entries[0];
        for (const e of entries) if (e[1] > best[1]) best = e;
        return best[0];
    }
    const log = /requency$/.test(path) && entries.every(([v]) => (v as number) > 0);
    let sum = 0, weights = 0;
    for (const [v, w] of entries) { sum += (log ? Math.log(v as number) : (v as number)) * w; weights += w; }
    const mean = weights > 0 ? sum / weights : (entries[0]?.[0] as number) ?? 0;
    return log ? Math.exp(mean) : mean;
}

export class SnapshotMixer {
    private _bases: Layer[] = [];
    private readonly _overlays = new Map<string, Layer>();

    /** The base snapshot faded to (or fading in), or null for the live mix. */
    public get base(): string | null {
        const top = this._bases[this._bases.length - 1];
        return top && top.target > 0 ? top.id : null;
    }

    /** Overlays with any intensity, and their intensity now. */
    public overlays(): { id: string; intensity: number }[] {
        return [...this._overlays.values()].filter(o => o.weight > 0 || o.target > 0).map(o => ({ id: o.id, intensity: o.weight }));
    }

    /** Whether anything is applied or moving: the mixer skips the blend while nothing is. */
    public get active(): boolean { return this._bases.length > 0 || this._overlays.size > 0; }

    /** Crossfade to snapshot `id` (null: back to the live mix) over `seconds`. */
    public setBase(id: string | null, seconds: number): void {
        const rate = seconds > 0 ? 1 / seconds : Infinity;
        // Each one going out leaves over the same time, from wherever it had got to.
        for (const layer of this._bases) { layer.target = 0; layer.rate = seconds > 0 ? layer.weight / seconds : Infinity; }
        if (id === null) return;
        const existing = this._bases.find(l => l.id === id);
        if (existing) {
            this._bases = this._bases.filter(l => l !== existing);
            existing.target = 1;
            existing.rate = rate;
            this._bases.push(existing);
        } else this._bases.push({ id, weight: rate === Infinity ? 1 : 0, target: 1, rate });
        if (rate === Infinity) this._bases = this._bases.filter(l => l.id === id);
    }

    /** Move overlay `id` to `intensity` (0..1) over `seconds`; at 0 it is dropped once it gets there. */
    public setOverlay(id: string, intensity: number, seconds: number): void {
        const target = Math.min(1, Math.max(0, Number.isFinite(intensity) ? intensity : 0));
        const layer = this._overlays.get(id) ?? { id, weight: 0, target: 0, rate: Infinity };
        layer.target = target;
        layer.rate = seconds > 0 ? Math.abs(target - layer.weight) / seconds : Infinity;
        if (layer.rate === Infinity) layer.weight = target;
        this._overlays.set(id, layer);
        if (layer.weight === 0 && layer.target === 0) this._overlays.delete(id);
    }

    public reset(): void {
        this._bases = [];
        this._overlays.clear();
    }

    /** Advance every fade by `dt` seconds. */
    public advance(dt: number): void {
        const step = (l: Layer) => {
            const d = l.target - l.weight;
            const move = l.rate === Infinity ? Math.abs(d) : l.rate * Math.max(0, dt);
            l.weight = Math.abs(d) <= move ? l.target : l.weight + Math.sign(d) * move;
        };
        for (const l of this._bases) step(l);
        // A base faded out is gone.
        this._bases = this._bases.filter(l => l.weight > 0 || l.target > 0);
        for (const [id, l] of this._overlays) {
            step(l);
            if (l.weight <= 0 && l.target <= 0) this._overlays.delete(id);
        }
    }

    /**
     * The values over `live` (the live mix, by path) the snapshots make now, for every path any applied snapshot names.
     * `snapshots`: the project's, in their stacking order. A path missing from `live` blends from the snapshot that
     * names it first (so a fade from the live mix needs `live` to have it).
     */
    public values(snapshots: readonly SnapshotConfig[], live: ReadonlyMap<string, SnapshotValue>): Map<string, SnapshotValue> {
        const out = new Map<string, SnapshotValue>();
        const byId = new Map(snapshots.map(s => [s.id, s]));
        const read = (path: string, fallback: SnapshotValue): SnapshotValue => out.get(path) ?? live.get(path) ?? fallback;
        const apply = (snapshot: SnapshotConfig | undefined, weight: number) => {
            if (!snapshot || weight <= 0) return;
            for (const [path, value] of Object.entries(snapshot.values)) out.set(path, blendValue(path, read(path, value), value, weight));
        };
        // The bases as a weighted mix with the live values, so a crossfade from one to another passes through neither
        // the live mix nor a sum of the two: each path is the average of every base's value (the live one where a base
        // does not name it), weighted by the bases' weights and the live mix's share of what is left.
        const bases = this._bases.map(l => ({ snapshot: byId.get(l.id), weight: l.weight })).filter(b => b.snapshot && b.weight > 0);
        if (bases.length) {
            const total = bases.reduce((n, b) => n + b.weight, 0);
            const liveShare = Math.max(0, 1 - total);
            const norm = Math.max(1, total);
            const paths = new Set<string>();
            for (const b of bases) for (const path of Object.keys(b.snapshot!.values)) paths.add(path);
            for (const path of paths) {
                const first = bases.find(b => path in b.snapshot!.values)!.snapshot!.values[path];
                const liveValue = live.get(path) ?? first;
                const entries: [SnapshotValue, number][] = [[liveValue, liveShare / norm],
                    ...bases.map(b => [b.snapshot!.values[path] ?? liveValue, b.weight / norm] as [SnapshotValue, number])];
                out.set(path, weightedValue(path, entries));
            }
        }
        const order = new Map(snapshots.map((s, i) => [s.id, i]));
        const overlays = [...this._overlays.values()].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        for (const layer of overlays) apply(byId.get(layer.id), layer.weight);
        return out;
    }
}
