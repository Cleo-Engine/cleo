import { describe, expect, it, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Node } from '../src/core/scene/nodes/node';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Model } from '../src/graphics/model';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { selectionDrawableSets, withSceneHighlight, type SelectionDrawables } from '../src/graphics/render/editorOverlays';
import { Scene } from '../src/core/scene/scene';

// A script outlines nodes through Scene.setHighlight, with the outline Studio draws round its selection: in a
// published application (no Studio selection) the script's nodes ARE the selection, in its colour; beside a Studio
// selection they join it in Studio's colour.

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key]
            : objects.has(key) ? () => ({ id: ++n })
            : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const model = (name: string) => new ModelNode(name, new Model(Geometry.Cube(), Material.Basic({ color: [1, 1, 1] })));
const none = (): SelectionDrawables => ({ models: [], sprites: [] });
const nothing = () => ({ primary: none(), others: none(), hover: none() });

function build() {
    const scene = new Scene();
    const pump = new Node('Pump');
    const body = model('body'), motor = model('motor');
    pump.addChild(body);
    pump.addChild(motor);
    const valve = model('Valve');
    const tank = model('Tank');
    for (const n of [pump, valve, tank]) scene.root.addChild(n);
    return { scene, pump, body, motor, valve, tank };
}

describe('Scene.setHighlight', () => {
    it('keeps the nodes, the brightest first, and a hovered one', () => {
        const { scene, pump, valve, tank } = build();
        scene.setHighlight([valve, pump, valve], tank);
        expect(scene.highlighted).toEqual([valve, pump]);
        expect(scene.highlightedHover).toBe(tank);
        scene.setHighlight(tank);
        expect(scene.highlighted).toEqual([tank]);
        expect(scene.highlightedHover).toBeNull();
        scene.clearHighlight();
        expect(scene.highlighted).toEqual([]);
        expect(scene.highlightIds).toEqual({ selected: [], hovered: null });
    });

    it('forgets a node that leaves the scene', () => {
        const { scene, valve, tank } = build();
        scene.setHighlight([valve, tank], valve);
        scene.root.removeChild(valve);
        expect(scene.highlighted).toEqual([tank]);
        expect(scene.highlightedHover).toBeNull();
    });

    it('takes a colour only as three finite numbers', () => {
        const scene = new Scene();
        scene.highlightColor = [0.2, 0.6, 1];
        expect(scene.highlightColor).toEqual([0.2, 0.6, 1]);
        scene.highlightColor = [NaN, 0, 0];
        expect(scene.highlightColor).toBeNull();
        scene.highlightColor = [1, 0, 0];
        scene.highlightColor = null;
        expect(scene.highlightColor).toBeNull();
    });
});

describe('withSceneHighlight', () => {
    it('draws nothing more and keeps the standard colour with no highlight', () => {
        const { scene } = build();
        scene.highlightColor = [0, 1, 0];
        const sets = nothing();
        const out = withSceneHighlight(scene, sets);
        expect(out.primary).toBe(sets.primary);
        expect(out.color).toBeNull();
    });

    it('makes the script the selection when Studio selects nothing, in the scene colour', () => {
        const { scene, pump, body, motor, valve, tank } = build();
        scene.highlightColor = [0.1, 0.7, 1];
        scene.setHighlight([pump, valve], tank);
        const out = withSceneHighlight(scene, nothing());
        // The first node is the primary: the whole template-like group, both its models.
        expect(out.primary.models).toEqual([body, motor]);
        expect(out.others.models).toEqual([valve]);
        expect(out.hover.models).toEqual([tank]);
        expect(out.color).toEqual([0.1, 0.7, 1]);
    });

    it('adds the script to the others beside a Studio selection, in Studio colour', () => {
        const { scene, pump, body, motor, valve, tank } = build();
        scene.highlightColor = [0.1, 0.7, 1];
        const studio = selectionDrawableSets(scene, [valve.id], valve.id);
        scene.setHighlight([pump, valve], tank);
        const out = withSceneHighlight(scene, { ...studio, hover: none() });
        expect(out.primary.models).toEqual([valve]);
        // The valve is already Studio's primary: drawn once.
        expect(out.others.models).toEqual([body, motor]);
        expect(out.hover.models).toEqual([tank]);
        expect(out.color).toBeNull();
        // Studio's own sets are not changed.
        expect(studio.others.models).toEqual([]);
    });

    it('lets Studio hover win over the script hover', () => {
        const { scene, valve, tank } = build();
        scene.setHighlight([], tank);
        const studioHover = { models: [valve as ModelNode], sprites: [] };
        const out = withSceneHighlight(scene, { primary: none(), others: none(), hover: studioHover });
        expect(out.hover).toBe(studioHover);
        expect(out.color).toBeNull();
    });
});
