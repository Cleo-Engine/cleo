import { describe, expect, it } from 'vitest';
import { planTransparentSteps, type PlanItem, type TransparentStep } from '../src/graphics/render/transparentPlan';

// The order of the transparent models, the smoke volumes among them, and the scene-colour copies the
// refracting ones read (render/transparentPlan.ts).

/** A compact spelling of a plan: d0-2 = draw items 0..1, d3b / d3f = item 3's back / front faces, f0,1 = volumes, s / S = copy (S with mips). */
function spell(steps: TransparentStep[]): string {
    return steps.map(s => {
        if (s.kind === 'draw') return `d${s.from}-${s.to}` + (s.faces === 'both' ? '' : s.faces[0]);
        if (s.kind === 'fluids') return `f${s.volumes.join(',')}`;
        return s.mips ? 'S' : 's';
    }).join(' ');
}

const at = (...distances: number[]) => distances.map(distance => ({ distance }));

describe('the transparent plan', () => {
    it('draws a plain queue in one pass, as before', () => {
        expect(spell(planTransparentSteps(at(9, 4, 1), []))).toBe('d0-3');
        expect(spell(planTransparentSteps([], []))).toBe('');
    });

    it('draws smoke volumes among the transparents, back to front, neighbours together', () => {
        // Glass at 9, smoke at 6 and 5, glass at 4 and 1, smoke at 0.5.
        expect(spell(planTransparentSteps(at(9, 4, 1), at(6, 5, 0.5)))).toBe('d0-1 f0,1 d1-3 f2');
        // All the smoke behind all the glass: the old order (volumes first).
        expect(spell(planTransparentSteps(at(4, 1), at(9, 6)))).toBe('f0,1 d0-2');
        // No glass: the volumes alone, in one batch, as before.
        expect(spell(planTransparentSteps([], at(3, 2)))).toBe('f0,1');
    });

    it('copies the scene just before the first draw that reads it', () => {
        const items: PlanItem[] = [{ distance: 9 }, { distance: 5, readsSceneColor: true }, { distance: 1 }];
        // The glass behind the refracting one is in the copy it reads.
        expect(spell(planTransparentSteps(items, []))).toBe('d0-1 s d1-2 d2-3');
    });

    it('copies again only when something was drawn since, and stops at the cap', () => {
        const reader = (distance: number): PlanItem => ({ distance, readsSceneColor: true });
        // Two readers in a row: the second reads a copy taken after the first drew.
        expect(spell(planTransparentSteps([reader(9), reader(5)], []))).toBe('s d0-1 s d1-2');
        // The cap: the third reader reads the second's copy.
        expect(spell(planTransparentSteps([reader(9), reader(5), reader(1)], [], 2))).toBe('s d0-1 s d1-2 d2-3');
        // None at all in a thumbnail (cap 0).
        expect(spell(planTransparentSteps([reader(9)], [], 0))).toBe('d0-1');
        // Smoke drawn since the last copy counts.
        expect(spell(planTransparentSteps([reader(9), reader(1)], at(5)))).toBe('s d0-1 f0 s d1-2');
    });

    it('mips the copy when a reader blurs', () => {
        const items: PlanItem[] = [{ distance: 9, readsSceneColor: true }, { distance: 1, readsSceneColor: true, blurs: true }];
        expect(spell(planTransparentSteps(items, []))).toBe('S d0-1 S d1-2');
    });

    it('draws a refracting back-faces-first model in two halves with a copy between', () => {
        const items: PlanItem[] = [{ distance: 4, readsSceneColor: true, backFacesFirst: true }];
        expect(spell(planTransparentSteps(items, []))).toBe('s d0-1b s d0-1f');
        // A plain back-faces-first model is one draw (the forward pass draws both halves).
        expect(spell(planTransparentSteps([{ distance: 4, backFacesFirst: true }], []))).toBe('d0-1');
    });
});
