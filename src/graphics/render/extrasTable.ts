import type { Material } from '../material';
import { EXTRA_BITS, LIGHTING_EXTRAS_MASK, extrasMaskOf } from '../materialExtras';
import { Logger } from '../../core/logger';

/**
 * The frame's table of material LIGHTING extras (graphics/materialExtras.ts) for the deferred lighting pass.
 *
 * The G-buffer has room for a few per-pixel values (render/gBufferLayout.ts `gExtras`) but not for a material's
 * whole Subsurface, Clearcoat, Anisotropy and Iridescence settings. So each material with one gets a SLOT here,
 * the G-buffer stores the slot (r = slot / 255), and deferredLighting.wgsl reads the settings back out of
 * `u_extrasTable` by it. Slot 0 means none.
 *
 * Slots are STABLE: a material keeps its slot for as long as it keeps drawing, and for `KEEP_FRAMES` after. A
 * light probe captures its G-buffer in one frame and relights it in a later one; a slot that moved in between
 * would relight the capture with another material's settings.
 *
 * Record layout, EXTRAS_RECORD_VEC4 vec4s per slot (mirrored by `extrasLitOfTexel` in deferredLighting.wgsl):
 *   0  lighting bits, sss radius, sss transmission, sss distortion
 *   1  sss colour rgb, sss falloff (power)
 *   2  coat tint rgb, coat roughness
 *   3  aniso strength, irid strength, irid IOR, irid thinnest (nm)
 *   4  irid thickest (nm), 0, 0, 0
 * The per-pixel values (subsurface thickness, clearcoat amount, anisotropy direction) ride in `gExtras` itself.
 */
export const EXTRAS_TABLE_SLOTS = 100;
export const EXTRAS_RECORD_VEC4 = 5;
const RECORD_FLOATS = EXTRAS_RECORD_VEC4 * 4;

interface Entry { slot: number; lastFrame: number; key: string }

export class ExtrasTable {
    /** Every slot's record, slot 0 (none) included and left zero: the `u_extrasRecords` uniform array. */
    public readonly data = new Float32Array(EXTRAS_TABLE_SLOTS * RECORD_FLOATS);
    /** Frames a slot is kept after its material last drew. */
    public static readonly KEEP_FRAMES = 600;

    private readonly _entries = new Map<Material, Entry>();
    /** Which material holds each slot, by the record it wrote (so identical materials can share a full table). */
    private readonly _byKey = new Map<string, number>();
    private readonly _free: number[] = [];
    private _next = 1;
    private _warned = false;
    private _lastSweep = 0;
    private readonly _scratch = new Float32Array(RECORD_FLOATS);

    /** How many slots hold a material. */
    public get count(): number { return this._next - 1 - this._free.length; }

    /**
     * The slot of `material` this frame, written into the table if its settings changed: 0 when it has no
     * lighting extra, or when the table is full and no slot holds the same settings.
     */
    public slotOf(material: Material, frame: number): number {
        if ((extrasMaskOf(material) & LIGHTING_EXTRAS_MASK) === 0) return 0;
        this._sweep(frame);
        const record = this._record(material, this._scratch);
        const key = record.join(',');
        let entry = this._entries.get(material);
        if (entry) {
            entry.lastFrame = frame;
            if (entry.key !== key) {
                if (this._byKey.get(entry.key) === entry.slot) this._byKey.delete(entry.key);
                entry.key = key;
                this._byKey.set(key, entry.slot);
                this.data.set(record, entry.slot * RECORD_FLOATS);
            }
            return entry.slot;
        }
        let slot = this._free.pop() ?? (this._next < EXTRAS_TABLE_SLOTS ? this._next++ : 0);
        if (slot === 0) {
            // Full: share the slot of a material with exactly these settings, or go without.
            const shared = this._byKey.get(key);
            if (shared !== undefined) return shared;
            if (!this._warned) {
                this._warned = true;
                Logger.warn(`More than ${EXTRAS_TABLE_SLOTS - 1} materials with lighting extras are on screen at once: ` +
                            'the rest draw without their Subsurface, Clearcoat, Anisotropy and Iridescence in the deferred pass.',
                            'Renderer');
            }
            return 0;
        }
        entry = { slot, lastFrame: frame, key };
        this._entries.set(material, entry);
        this._byKey.set(key, slot);
        this.data.set(record, slot * RECORD_FLOATS);
        return slot;
    }

    /**
     * Whether a material with Subsurface took its slot in frame `frame`: drawn into this frame's G-buffer, by the time
     * the deferred lighting pass asks, which then hands its pixels to the screen-space scattering (render/subsurface.ts).
     */
    public subsurfaceDrawn(frame: number): boolean {
        for (const entry of this._entries.values())
            if (entry.lastFrame === frame && (this.data[entry.slot * RECORD_FLOATS] & EXTRA_BITS.subsurface) !== 0) return true;
        return false;
    }

    /** Free the slots of materials that have not drawn for KEEP_FRAMES. Once a second at most. */
    private _sweep(frame: number): void {
        if (frame - this._lastSweep < 60) return;
        this._lastSweep = frame;
        for (const [material, entry] of this._entries) {
            if (frame - entry.lastFrame <= ExtrasTable.KEEP_FRAMES) continue;
            this._entries.delete(material);
            if (this._byKey.get(entry.key) === entry.slot) this._byKey.delete(entry.key);
            this.data.fill(0, entry.slot * RECORD_FLOATS, (entry.slot + 1) * RECORD_FLOATS);
            this._free.push(entry.slot);
        }
    }

    /** A material's record, in the layout above. */
    private _record(material: Material, out: Float32Array): Float32Array {
        const p = material.properties;
        const num = (k: string, d: number) => { const v = Number(p.get(k)); return Number.isFinite(v) ? v : d; };
        const rgb = (k: string, d: number[]) => { const v = p.get(k); return Array.isArray(v) && v.length >= 3 ? v : d; };
        const sss = rgb('sssColor', [1, 1, 1]), tint = rgb('coatTint', [1, 1, 1]);
        out[0] = extrasMaskOf(material) & LIGHTING_EXTRAS_MASK;
        out[1] = num('sssRadius', 0.5); out[2] = num('sssTransmission', 0); out[3] = num('sssDistortion', 0);
        out[4] = sss[0]; out[5] = sss[1]; out[6] = sss[2]; out[7] = num('sssPower', 4);
        out[8] = tint[0]; out[9] = tint[1]; out[10] = tint[2]; out[11] = num('coatRoughness', 0.05);
        out[12] = num('anisoStrength', 0); out[13] = num('iridStrength', 0); out[14] = num('iridIor', 1.3);
        out[15] = num('iridThicknessMin', 250);
        out[16] = num('iridThicknessMax', 450); out[17] = 0; out[18] = 0; out[19] = 0;
        return out;
    }
}
