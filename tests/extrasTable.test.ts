import { describe, expect, it } from 'vitest';
import { Material, setMaterialExtra } from '../src/graphics/material';
import { applyExtraPreset } from '../src/graphics/materialExtras';
import { EXTRAS_RECORD_VEC4, EXTRAS_TABLE_SLOTS, ExtrasTable } from '../src/graphics/render/extrasTable';

// The deferred pass's table of material lighting extras (render/extrasTable.ts): each material with Subsurface,
// Clearcoat, Anisotropy or Iridescence gets a slot the G-buffer stores, and the lighting pass reads it back.

const withExtra = (id: 'subsurface' | 'clearcoat' | 'anisotropy' | 'iridescence' | 'wetness', preset?: string) => {
    const m = Material.PBR({});
    setMaterialExtra(m, id, true);
    if (preset) applyExtraPreset(m, id, preset);
    return m;
};

describe('the extras table', () => {
    it('gives a material with a lighting extra a slot, and one without none', () => {
        const table = new ExtrasTable();
        expect(table.slotOf(Material.PBR({}), 1)).toBe(0);
        expect(table.slotOf(withExtra('wetness'), 1)).toBe(0);   // a SURFACE extra needs no slot
        const skin = withExtra('subsurface', 'skin');
        const slot = table.slotOf(skin, 1);
        expect(slot).toBe(1);
        // Its record, in the layout deferredLighting.wgsl `extrasLitOfTexel` reads.
        const r = table.data.subarray(slot * EXTRAS_RECORD_VEC4 * 4, (slot + 1) * EXTRAS_RECORD_VEC4 * 4);
        expect(r[0]).toBe(1);                                    // the subsurface bit
        expect(r[1]).toBeCloseTo(0.55);                          // radius
        expect([...r.subarray(4, 7)].map(v => +v.toFixed(2))).toEqual([0.95, 0.35, 0.22]);
    });

    it('keeps a material on its slot from frame to frame, and rewrites the record when its settings change', () => {
        const table = new ExtrasTable();
        const a = withExtra('clearcoat'), b = withExtra('anisotropy');
        const sa = table.slotOf(a, 1), sb = table.slotOf(b, 1);
        expect(sa).not.toBe(sb);
        expect(table.slotOf(a, 2)).toBe(sa);
        a.properties.set('coatRoughness', 0.3);
        expect(table.slotOf(a, 3)).toBe(sa);
        expect(table.data[sa * EXTRAS_RECORD_VEC4 * 4 + 11]).toBeCloseTo(0.3);
    });

    it('frees the slot of a material that stopped drawing, after a while', () => {
        const table = new ExtrasTable();
        const gone = withExtra('iridescence');
        const slot = table.slotOf(gone, 1);
        expect(table.count).toBe(1);
        // Still held a moment later: a probe captured in one frame relights in a later one.
        table.slotOf(withExtra('subsurface'), 100);
        expect(table.count).toBe(2);
        // Long after: `gone` is swept and its slot goes to the next material that needs one.
        const next = withExtra('clearcoat');
        expect(table.slotOf(next, 1 + ExtrasTable.KEEP_FRAMES + 61)).toBe(slot);
        expect(table.count).toBe(2);
        expect(table.data[slot * EXTRAS_RECORD_VEC4 * 4]).toBe(2);   // the clearcoat bit, not iridescence's
    });

    it('shares a slot between identical materials once it is full, and goes without past that', () => {
        const table = new ExtrasTable();
        const first = withExtra('clearcoat');
        const s = table.slotOf(first, 1);
        for (let i = 0; i < EXTRAS_TABLE_SLOTS; i++) {
            const m = withExtra('clearcoat');
            m.properties.set('coatRoughness', 0.5 + 0.001 * i);
            table.slotOf(m, 1);
        }
        expect(table.count).toBe(EXTRAS_TABLE_SLOTS - 1);
        // Identical to `first`: its slot.
        expect(table.slotOf(withExtra('clearcoat'), 1)).toBe(s);
        const odd = withExtra('clearcoat');
        odd.properties.set('coatRoughness', 0.777);
        expect(table.slotOf(odd, 1)).toBe(0);
    });
});
