import { describe, expect, it } from 'vitest';
import { Node } from '../src/cleo';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { LightNode } from '../src/core/scene/nodes/lightNode';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { Camera } from '../src/core/camera';
import { DirectionalLight, LIGHT_UNIT, PointLight } from '../src/graphics/lighting';
import {
    ALL_RENDER_LAYERS, DEFAULT_RENDER_LAYER, RENDER_LAYER_COUNT, normalizeRenderLayerNames, renderLayer, renderLayerBit,
    renderLayerByName, renderLayerLabel, renderLayerLabelsOf, renderLayerMask, setRenderLayerNames,
} from '../src/core/renderLayers';
import { ignoredSuns, lightBakes, lightInView, resolveBakeSun, resolveSkySun, resolveViewSun } from '../src/graphics/render/viewSun';

// Render layers (src/core/renderLayers.ts): a node is ON a set of them, inherited from its parent unless it sets its own;
// a camera RENDERS a set and is LIT BY a set. And the per-view sun (render/viewSun.ts) every reader of "the sun" asks.

const IR = renderLayerBit(1);

const sun = (name: string, castShadows = true) => new LightNode(name, new DirectionalLight({ unit: LIGHT_UNIT }), castShadows);
const lamp = (name: string) => new LightNode(name, new PointLight({ unit: LIGHT_UNIT }));

describe('the render layer table', () => {
    it('has 32 layers, the first fixed as Default, the rest named by the project', () => {
        const names = normalizeRenderLayerNames(['Mine', 'IR', '  Night   vision ', 7, 'x'.repeat(40)]);
        expect(names).toHaveLength(RENDER_LAYER_COUNT);
        expect(names[0]).toBe('Default');
        expect(names[1]).toBe('IR');
        expect(names[2]).toBe('Night vision');
        expect(names[3]).toBe('');
        expect(names[4]).toHaveLength(32);
        expect(renderLayerLabel(names, 3)).toBe('Layer 4');
    });

    it('finds layers by name, or by "Layer N", as bits; layer 32 is the sign bit', () => {
        const names = normalizeRenderLayerNames([, 'IR']);
        expect(renderLayerByName(names, 'ir')).toBe(IR);
        expect(renderLayerByName(names, 'Layer 5')).toBe(16);
        expect(renderLayerByName(names, 'Layer 32')).toBe(1 << 31);
        expect(renderLayerByName(names, 'nothing')).toBe(0);
        expect(renderLayerLabelsOf(names, DEFAULT_RENDER_LAYER | IR)).toEqual(['Default', 'IR']);
    });

    it("looks names up in the project's table for scripts", () => {
        setRenderLayerNames([, 'IR', 'Night vision']);
        try {
            expect(renderLayer('Night vision')).toBe(4);
            expect(renderLayerMask('Default', 'IR')).toBe(DEFAULT_RENDER_LAYER | IR);
        } finally {
            setRenderLayerNames(null);
        }
        expect(renderLayer('IR')).toBe(0);
    });
});

describe('a node on render layers', () => {
    it('is on Default, inherited from nothing, and saves no key for it', async () => {
        const root = new Node('root'), n = new Node('n');
        root.addChild(n);
        expect(n.renderLayers).toBe(DEFAULT_RENDER_LAYER);
        expect(n.renderLayersInherited).toBe(true);
        expect(await n.serialize()).not.toHaveProperty('renderLayers');
    });

    it("follows its parent's layers down the tree unless it sets its own", () => {
        const root = new Node('root'), holder = new Node('holder'), mesh = new Node('mesh'), own = new Node('own');
        root.addChild(holder);
        holder.addChild(mesh);
        holder.addChild(own);
        own.renderLayers = DEFAULT_RENDER_LAYER;
        holder.renderLayers = IR;
        expect(mesh.renderLayers).toBe(IR);
        expect(own.renderLayers).toBe(DEFAULT_RENDER_LAYER);
        holder.inheritRenderLayers();
        expect(holder.renderLayers).toBe(DEFAULT_RENDER_LAYER);
        expect(mesh.renderLayers).toBe(DEFAULT_RENDER_LAYER);
    });

    it('takes its new parent\'s layers when moved, and Default when taken out', () => {
        const root = new Node('root'), ir = new Node('ir'), beam = new Node('beam'), glow = new Node('glow');
        root.addChild(ir);
        ir.renderLayers = IR;
        beam.addChild(glow);
        ir.addChild(beam);
        expect(glow.renderLayers).toBe(IR);
        ir.removeChild(beam);
        expect(beam.renderLayers).toBe(DEFAULT_RENDER_LAYER);
        expect(glow.renderLayers).toBe(DEFAULT_RENDER_LAYER);
    });

    it('survives a save with what it set, its children following it again', async () => {
        const root = new Node('root'), beam = new Node('beam'), glow = new Node('glow');
        root.addChild(beam);
        beam.addChild(glow);
        beam.renderLayers = IR | DEFAULT_RENDER_LAYER;
        const json = await beam.serialize();
        expect(json.renderLayers).toBe(IR | DEFAULT_RENDER_LAYER);
        expect(json.children[0]).not.toHaveProperty('renderLayers');
        const back = new Node('root');
        parseNodeJson(back, json);
        const parsed = back.children[0];
        expect(parsed.renderLayers).toBe(IR | DEFAULT_RENDER_LAYER);
        expect(parsed.renderLayersInherited).toBe(false);
        expect(parsed.children[0].renderLayers).toBe(IR | DEFAULT_RENDER_LAYER);
        expect(parsed.children[0].renderLayersInherited).toBe(true);
    });
});

describe('a camera\'s masks', () => {
    it('render and are lit by every layer, see all the baked and sky light, and save none of it by default', async () => {
        const node = new CameraNode('cam', new Camera());
        expect(node.renderMask).toBe(ALL_RENDER_LAYERS);
        expect(node.lightMask).toBe(ALL_RENDER_LAYERS);
        expect(node.bakedLighting).toBe(1);
        expect(node.skyLighting).toBe(1);
        const json = await node.serialize();
        for (const key of ['renderMask', 'lightMask', 'bakedLighting', 'skyLighting']) expect(json.camera).not.toHaveProperty(key);
    });

    it('survive a save', async () => {
        const root = new Node('root');
        const node = new CameraNode('cam', new Camera());
        root.addChild(node);
        node.renderMask = DEFAULT_RENDER_LAYER | IR;
        node.lightMask = IR;
        node.bakedLighting = 0.1;
        node.skyLighting = 2; // clamped
        const back = new Node('root');
        parseNodeJson(back, await node.serialize());
        const parsed = back.children[0] as CameraNode;
        expect(parsed.renderMask).toBe(DEFAULT_RENDER_LAYER | IR);
        expect(parsed.lightMask).toBe(IR);
        expect(parsed.bakedLighting).toBeCloseTo(0.1);
        expect(parsed.skyLighting).toBe(1);
    });
});

describe('the view sun', () => {
    it('is the first directional light the view is lit by that casts, else the first', () => {
        const fill = sun('fill', false), key = sun('key');
        expect(resolveViewSun([fill, key], ALL_RENDER_LAYERS)).toBe(key);
        expect(resolveViewSun([fill], ALL_RENDER_LAYERS)).toBe(fill);
        expect(resolveViewSun([lamp('lamp')], ALL_RENDER_LAYERS)).toBeNull();
        expect(ignoredSuns([fill, key], ALL_RENDER_LAYERS)).toEqual([fill]);
    });

    it('lights one crate with the moon in the player\'s camera and with an IR flood in the night-vision camera', () => {
        const root = new Node('root');
        const moon = sun('moon'), flood = sun('flood');
        root.addChild(moon);
        root.addChild(flood);
        flood.renderLayers = IR;
        const player = DEFAULT_RENDER_LAYER, nightVision = IR;
        expect(resolveViewSun([moon, flood], player)).toBe(moon);
        expect(resolveViewSun([moon, flood], nightVision)).toBe(flood);
        expect(lightInView(flood, player)).toBe(false);
        expect(ignoredSuns([moon, flood], player)).toEqual([]);
        // A camera lit by both shades with one of them, and Studio says which it leaves out.
        expect(ignoredSuns([moon, flood], ALL_RENDER_LAYERS)).toEqual([flood]);
    });

    it('bakes only lights on the Default layer', () => {
        const root = new Node('root');
        const moon = sun('moon'), flood = sun('flood'), torch = lamp('torch');
        for (const n of [flood, moon, torch]) root.addChild(n);
        flood.renderLayers = IR;
        torch.renderLayers = IR | DEFAULT_RENDER_LAYER;
        expect(resolveBakeSun([flood, moon])).toBe(moon);
        expect(lightBakes(flood)).toBe(false);
        expect(lightBakes(torch)).toBe(true);
        moon.bake = false;
        expect(resolveBakeSun([flood, moon])).toBeNull();
    });

    it('drives the sky from the light flagged for it on the Default layer, else the Default view sun', async () => {
        const root = new Node('root');
        const day = sun('day'), dusk = sun('dusk'), flood = sun('flood');
        for (const n of [day, dusk, flood]) root.addChild(n);
        flood.renderLayers = IR;
        expect(resolveSkySun([flood, day, dusk])).toBe(day);
        dusk.drivesSky = true;
        expect(resolveSkySun([flood, day, dusk])).toBe(dusk);
        // Off the Default layer it cannot: the sky is every view's.
        flood.drivesSky = true;
        dusk.drivesSky = false;
        expect(resolveSkySun([flood, day, dusk])).toBe(day);
        const back = new Node('root');
        parseNodeJson(back, await flood.serialize());
        expect((back.children[0] as LightNode).drivesSky).toBe(true);
        expect(await day.serialize()).not.toHaveProperty('drivesSky');
    });
});
