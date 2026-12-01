import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { parseInputMap, layoutVirtualControls, resolveFrame, createDeviceSnapshot, createResolveState } from 'cleo';
import type { VirtualReading } from 'cleo';

// Duskwell on a phone: a stick and three buttons drawn over the game on a touch screen (and only there), bound to
// the same actions as the keys and the pad. Read from the input map Studio opens: ProjectSettings/input.json.

const map = parseInputMap(JSON.parse(readFileSync(join(__dirname, '../ProjectSettings/input.json'), 'utf8')));
const gameplay = map.maps.find(m => m.name === 'Gameplay')!;
const virtualBindings = (action: string) =>
    gameplay.actions.find(a => a.name === action)!.bindings.filter(b => b.source.device === 'virtual');
const control = (id: string) => map.virtualControls.find(c => c.id === id);

/** What Move reads with the stick held at `degrees` (0 = right, negative = below), fully pushed. */
function moveAt(degrees: number): [number, number] {
    const rad = degrees * Math.PI / 180;
    const virtual = new Map<string, VirtualReading>([['moveStick', { kind: 'stick', pressed: true, vector: [Math.cos(rad), Math.sin(rad)] }]]);
    const snapshot = { ...createDeviceSnapshot(), virtual };
    return resolveFrame(map.maps, new Set(['Gameplay']), snapshot, createResolveState(), 1 / 60).states.get('Move')!.vector;
}

describe('Duskwell\'s touch controls', () => {
    it('binds every action the game plays with to an on-screen control', () => {
        const move = virtualBindings('Move');
        expect(move.map(b => [b.source, b.part])).toEqual([
            [{ device: 'virtual', control: 'moveStick', axis: 'x' }, 'x'],
            [{ device: 'virtual', control: 'moveStick', axis: 'y' }, 'y'],
        ]);
        expect(control('moveStick')?.kind).toBe('stick');
        // A button per action, labelled with the action's name: the title's touch hint and the dash pickup's prompt
        // name the buttons by their actions.
        for (const action of ['Jump', 'Attack', 'Dash']) {
            const bindings = virtualBindings(action);
            expect(bindings, action).toHaveLength(1);
            const source = bindings[0].source as { control: string };
            expect(control(source.control), action).toMatchObject({ kind: 'button', label: action });
        }
        // Nothing else is drawn: every control is bound to something.
        const bound = new Set(gameplay.actions.flatMap(a => a.bindings).map(b => (b.source as { control?: string }).control));
        for (const c of map.virtualControls) expect(bound.has(c.id), c.id).toBe(true);
    });

    it('lays the controls out apart and on screen, from a 4:3 tablet to a 21:9 phone, clear of the HUD', () => {
        for (const aspect of [4 / 3, 16 / 10, 16 / 9, 19.5 / 9, 21 / 9]) {
            const height = 390, width = height * aspect;
            const layouts = layoutVirtualControls(map.virtualControls, width, height);
            for (const l of layouts) {
                expect(l.cx - l.radius, `${l.id} at ${aspect.toFixed(2)}`).toBeGreaterThanOrEqual(0);
                expect(l.cx + l.radius, `${l.id} at ${aspect.toFixed(2)}`).toBeLessThanOrEqual(width);
                expect(l.cy + l.radius, `${l.id} at ${aspect.toFixed(2)}`).toBeLessThanOrEqual(height);
                // The HUD's health and diamonds take the top-left eighth of the screen.
                expect(l.cy - l.radius, `${l.id} at ${aspect.toFixed(2)}`).toBeGreaterThan(height * 0.13);
            }
            // A thumb's width apart at least, so a press on one is never a press on its neighbour.
            for (let i = 0; i < layouts.length; i++)
                for (let j = i + 1; j < layouts.length; j++) {
                    const [a, b] = [layouts[i], layouts[j]];
                    const gap = Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.radius - b.radius;
                    expect(gap, `${a.id} / ${b.id} at ${aspect.toFixed(2)}`).toBeGreaterThan(height * 0.015);
                }
        }
    });

    it('reads Down from the stick only when it is pulled down on purpose', () => {
        // Down + Jump drops through a platform INSTEAD of jumping (at Move y below -0.5), and a thumb pushing right
        // drifts low: that drift must still jump.
        for (const drift of [0, -20, -35, -45]) {
            const [x, y] = moveAt(drift);
            expect(x, `${drift} degrees`).toBeGreaterThan(0.7);
            expect(y, `${drift} degrees`).toBeGreaterThan(-0.5);
        }
        for (const pull of [-60, -75, -90]) expect(moveAt(pull)[1], `${pull} degrees`).toBeLessThan(-0.5);
        // Up does nothing for a walker, and reads only past the same threshold.
        expect(moveAt(30)[1]).toBe(0);
    });
});
