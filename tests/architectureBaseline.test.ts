import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error: a plain ES module tool, without typings.
import { BASELINE, measure } from '../tools/architectureBaseline.mjs';

// Import cycles and mutable module state may only shrink. tools/architectureBaseline.mjs says what each counts.
// After a deliberate change, run `npm run arch:baseline` and commit tests/api/architectureBaseline.json with it.
const UPDATE = 'run `npm run arch:baseline` and commit tests/api/architectureBaseline.json';

const baseline: { cycles: string[][]; globals: string[] } = JSON.parse(readFileSync(BASELINE, 'utf8'));
const now: { cycles: string[][]; globals: string[] } = measure();

describe('the architecture baseline', () => {
    it('sees the tree', () => {
        // A walk that found nothing would pass the checks below for the wrong reason.
        expect(now.globals.length).toBeGreaterThan(50);
        expect(now.cycles.length).toBeGreaterThan(0);
    });

    it('lets no module join an import cycle, and no two cycles merge', () => {
        const groupOf = new Map<string, number>();
        baseline.cycles.forEach((g, i) => g.forEach(m => groupOf.set(m, i)));
        const joined: string[] = [], merged: string[] = [];
        for (const group of now.cycles) {
            for (const m of group) if (!groupOf.has(m)) joined.push(m);
            const from = new Set(group.filter(m => groupOf.has(m)).map(m => groupOf.get(m)));
            if (from.size > 1) merged.push(group.join(' ↔ '));
        }
        expect({ joined, merged }, 'Break the cycle (a type-only import, or move the shared part down)').toEqual({ joined: [], merged: [] });
    });

    it('adds no mutable module state', () => {
        const added = now.globals.filter(g => !baseline.globals.includes(g));
        expect(added, `Pass the state through its owner instead; if it must be global, ${UPDATE}`).toEqual([]);
    });

    it('records each improvement, so it cannot quietly come back', () => {
        const left = baseline.globals.filter(g => !now.globals.includes(g));
        const cyclic = new Set(now.cycles.flat());
        const freed = baseline.cycles.flat().filter(m => !cyclic.has(m));
        expect({ left, freed }, UPDATE).toEqual({ left: [], freed: [] });
    });
});
