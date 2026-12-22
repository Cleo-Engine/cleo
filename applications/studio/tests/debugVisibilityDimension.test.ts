import { describe, it, expect } from 'vitest';
import { Scene, CharacterBody2DNode, Body2DNode, TriggerNode } from 'cleo';
import {
    DEBUG_CATEGORIES, debugCategoryApplies, debugCategoryShown, defaultDebugVisibility, effectiveDebugVisibility, switchesFor,
} from '../src/features/DebugVisibilityContext';
import type { DebugCategory, DebugVisibility } from '../src/features/DebugVisibilityContext';
import { overlayDimensionOf } from '../src/utils/sceneDimension';
import { box2DCategory } from '../src/utils/editorHelpers';

// The viewport's eye menu offers the rows that mean something for the scene on screen. A 2D scene drawn by
// the flat 2D frame has no skeletons, animation cards, foliage or wind; everything else (collision, triggers, icons,
// the camera preview, bounds, particles, UI, the grid) is shared. A 3D scene has no tile collision
// or light occluders (its tilemaps are drawn by the 3D pipeline and collide in 3D; it has no 2D shadows).

const THREE_D_ONLY: DebugCategory[] = ['skeleton', 'animation', 'foliageColliders', 'windField'];
const TWO_D_ONLY: DebugCategory[] = ['tileCollision', 'lightOccluders'];
const allOn = (): DebugVisibility => {
    const v = defaultDebugVisibility();
    for (const key of Object.keys(v) as DebugCategory[]) v[key] = { editor: true, runtime: true };
    return v;
};

describe('debug overlay rows by dimension', () => {
    it('leaves exactly the 3D-only rows out of a flat 2D scene, and the 2D-only ones out of 3D', () => {
        const in2D = DEBUG_CATEGORIES.filter(c => debugCategoryApplies(c.key, '2D')).map(c => c.key);
        const in3D = DEBUG_CATEGORIES.filter(c => debugCategoryApplies(c.key, '3D')).map(c => c.key);
        expect(DEBUG_CATEGORIES.map(c => c.key).filter(k => !in3D.includes(k))).toEqual(TWO_D_ONLY);
        expect(DEBUG_CATEGORIES.map(c => c.key).filter(k => !in2D.includes(k)).sort()).toEqual([...THREE_D_ONLY].sort());
        expect(in2D).toEqual(['colliders', 'triggers', 'icons', 'boundingBoxes', 'cameraPreview', 'tileCollision', 'lightOccluders', 'particles', 'ui', 'grid']);
    });

    it('has no navigation mesh or GI probe rows: a selected Nav Mesh or GI Volume shows its own', () => {
        const keys = DEBUG_CATEGORIES.map(c => c.key as string);
        expect(keys).not.toContain('navMesh');
        expect(keys).not.toContain('giProbes');
    });

    it('turns the rows that do not apply off in both channels, without touching the stored switches', () => {
        const stored = allOn();
        const in2D = effectiveDebugVisibility(stored, '2D');
        for (const key of THREE_D_ONLY) expect(in2D[key], key).toEqual({ editor: false, runtime: false });
        for (const key of ['colliders', 'triggers', 'icons', 'grid'] as DebugCategory[]) expect(in2D[key], key).toEqual({ editor: true, runtime: true });
        expect(in2D.tileCollision).toEqual({ editor: true, runtime: true });
        expect(effectiveDebugVisibility(stored, '3D').tileCollision).toEqual({ editor: false, runtime: false });
        expect(stored.windField).toEqual({ editor: true, runtime: true });
        expect(stored.tileCollision).toEqual({ editor: true, runtime: true });
        // When nothing that does not apply is on, the stored object itself.
        const defaults = defaultDebugVisibility();
        expect(defaults.tileCollision).toEqual({ editor: false, runtime: false });
        // The occluders draw nothing in the application: their outlines are on while authoring (off in 3D, where they
        // mean nothing, as the foliage colliders are in 2D).
        expect(defaults.lightOccluders).toEqual({ editor: true, runtime: false });
        expect(effectiveDebugVisibility(defaults, '3D').lightOccluders).toEqual({ editor: false, runtime: false });
        defaults.lightOccluders = { editor: false, runtime: false };
        expect(effectiveDebugVisibility(defaults, '3D')).toBe(defaults);
        // A 3D row on by default (foliage colliders) is off in a flat 2D scene; the camera preview shows a Camera 2D too.
        expect(effectiveDebugVisibility(defaults, '2D').foliageColliders).toEqual({ editor: false, runtime: false });
        expect(effectiveDebugVisibility(defaults, '2D').cameraPreview).toEqual({ editor: true, runtime: false });
        defaults.foliageColliders = { editor: false, runtime: false };
        expect(effectiveDebugVisibility(defaults, '2D')).toBe(defaults);
    });

    it('calls a scene 2D only when it is 2D and drawn by the flat frame', () => {
        expect(overlayDimensionOf({ dimension: '2D' }, { pipeline2D: 'flat' })).toBe('2D');
        expect(overlayDimensionOf({ dimension: '2D' }, null)).toBe('2D');
        // 2.5D: the Full 3D pipeline draws models, skeletons and GI under a 2D scene.
        expect(overlayDimensionOf({ dimension: '2D' }, { pipeline2D: 'full' })).toBe('3D');
        expect(overlayDimensionOf({ dimension: '3D' }, { pipeline2D: 'flat' })).toBe('3D');
        // A staging or template scene is 3D by default; no scene shows every row.
        expect(overlayDimensionOf(new Scene(), null)).toBe('3D');
        expect(overlayDimensionOf(null, null)).toBe('3D');
    });
});

// The reconcile that builds the boxes makes GPU line buffers, so it cannot run here; it draws a 2D body's
// box when `show(box2DCategory(node))` holds, and this pins which row that is.
describe('2D physics boxes in the eye menu', () => {
    it('files bodies and colliders under Collision wireframes, triggers under Trigger volumes', () => {
        const body = new CharacterBody2DNode('Hero');
        const wall = new Body2DNode('Ledge', [2, 0.5]);
        const area = new TriggerNode('Pickup');
        expect([box2DCategory(body), box2DCategory(wall), box2DCategory(area)]).toEqual(['colliders', 'colliders', 'triggers']);
    });
});

// Animations play only while the application runs: the Animation cards row has no Studio switch, and its Runtime one
// can be set at any time. Every other row is as it was.
describe('rows of a running game alone', () => {
    const meta = (key: DebugCategory) => DEBUG_CATEGORIES.find(c => c.key === key)!;
    it('offers Animation cards no Studio switch, and its Runtime switch always', () => {
        expect(meta('animation').label).toBe('Animation cards');
        expect(switchesFor(meta('animation'))).toEqual({ editor: false, runtime: true });
    });
    it('leaves the other rows both switches, but Runtime where it means nothing', () => {
        expect(switchesFor(meta('colliders'))).toEqual({ editor: true, runtime: true });
        expect(switchesFor(meta('particles'))).toEqual({ editor: true, runtime: false });
    });
    it('shows the selected camera\'s preview card while editing unless switched off, and in Simulate only when asked', () => {
        expect(meta('cameraPreview').label).toBe('Camera preview');
        expect(switchesFor(meta('cameraPreview'))).toEqual({ editor: true, runtime: true });
        expect(defaultDebugVisibility().cameraPreview).toEqual({ editor: true, runtime: false });
    });
});

// There is no wind field without a Wind node: the menu lists the row only in a scene that has one.
describe('the Wind field row', () => {
    it('is listed only when the scene has a Wind node, and never in a flat 2D scene', () => {
        expect(debugCategoryShown('windField', '3D', { wind: null })).toBe(false);
        expect(debugCategoryShown('windField', '3D', null)).toBe(false);
        expect(debugCategoryShown('windField', '3D', { wind: {} })).toBe(true);
        expect(debugCategoryShown('windField', '2D', { wind: {} })).toBe(false);
        expect(debugCategoryShown('colliders', '3D', { wind: null })).toBe(true);
    });
});
