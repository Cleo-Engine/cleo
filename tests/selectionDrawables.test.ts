import { describe, expect, it, beforeAll } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Node } from '../src/core/scene/nodes/node';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { SpriteNode } from '../src/core/scene/nodes/spriteNode';
import { Model } from '../src/graphics/model';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { Sprite } from '../src/graphics/sprite';
import { markEditorOnly } from '../src/core/scene/editorNodes';
import { partDrawableSets, selectionDrawables, selectionDrawableSets } from '../src/graphics/render/editorOverlays';
import { Scene } from '../src/core/scene/scene';

// What the selection outline draws for the selected node: its whole subtree, so picking a template instance whose
// root is a plain node over two models outlines both as one shape (before, a root that was not itself a model was
// not outlined at all).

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
const sprite = (name: string) => new SpriteNode(name, Sprite.fromTexture('Null'));

describe('selectionDrawables', () => {
    it('gives every model of a template instance whose root is a plain node', () => {
        const root = new Node('Wicker Basket 02');
        const base = model('base'), lid = model('lid');
        root.addChild(base);
        root.addChild(lid);
        const { models, sprites } = selectionDrawables(root);
        expect(models).toEqual([base, lid]);
        expect(sprites).toEqual([]);
    });

    it('walks the whole subtree: a model root and the sprites and models under it', () => {
        const candle = model('Candle');
        const flame = sprite('Flame');
        const holder = new Node('holder');
        const wick = model('wick');
        holder.addChild(wick);
        candle.addChild(flame);
        candle.addChild(holder);
        const { models, sprites } = selectionDrawables(candle);
        expect(models).toEqual([candle, wick]);
        expect(sprites).toEqual([flame]);
    });

    it('leaves out hidden branches, shadow-only nodes and editor chrome, but keeps a viewport icon', () => {
        const root = new Node('root');
        const shown = model('shown');
        const hidden = new Node('hidden level');
        const underHidden = model('under hidden');
        hidden.addChild(underHidden);
        hidden.visible = false;
        const shadow = model('shadow only');
        shadow.shadowOnly = true;
        const chrome = <T extends Node>(n: T): T => { markEditorOnly(n); return n; };
        const wire = chrome(model('__debug__shape_0'));
        const icon = chrome(sprite('__editor__icon'));
        icon.editorIcon = true;
        const otherChrome = chrome(sprite('__editor__cursor'));
        for (const c of [shown, hidden, shadow, wire, icon, otherChrome]) root.addChild(c);
        const { models, sprites } = selectionDrawables(root);
        expect(models).toEqual([shown]);
        expect(sprites).toEqual([icon]);
    });

    it('splits several selected nodes into the primary and the others, each drawn once', () => {
        const scene = new Scene();
        const crate = model('Crate'), barrel = model('Barrel'), lid = model('Lid');
        barrel.addChild(lid);
        scene.root.addChild(crate);
        scene.root.addChild(barrel);
        // The lid sits under the barrel and is selected too: it is drawn once, on the primary's side.
        const { primary, others } = selectionDrawableSets(scene, [crate.id, lid.id, barrel.id, 'gone'], barrel.id);
        expect(primary.models).toEqual([barrel, lid]);
        expect(others.models).toEqual([crate]);
        expect(selectionDrawableSets(scene, [], null)).toEqual({ primary: { models: [], sprites: [] }, others: { models: [], sprites: [] } });
    });

    it('gives a node with a box of its own to outline (a scan has no mesh), once, on the primary\'s side first', () => {
        const scene = new Scene();
        const boxed = (name: string) => Object.assign(new Node(name), { selectionBox: (out: unknown) => out });
        const site = new Node('Site'), scan = boxed('Scan'), other = boxed('Other'), crate = model('Crate');
        site.addChild(scan);
        site.addChild(crate);
        scene.root.addChild(site);
        scene.root.addChild(other);
        expect(selectionDrawables(site)).toEqual({ models: [crate], sprites: [], boxes: [scan] });
        const { primary, others } = selectionDrawableSets(scene, [site.id, scan.id, other.id], site.id);
        expect(primary.boxes).toEqual([scan]);
        expect(others.boxes).toEqual([other]);
        scan.visible = false;
        expect(selectionDrawables(site).boxes).toBeUndefined();
    });

    it('draws nothing for no selection or a hidden one', () => {
        expect(selectionDrawables(null)).toEqual({ models: [], sprites: [] });
        const gone = model('gone');
        gone.visible = false;
        expect(selectionDrawables(gone).models).toEqual([]);
    });
});

describe('partDrawableSets', () => {
    it('draws a sub-mesh part in its ranges alone, and a whole part with its subtree', () => {
        const scene = new Scene();
        const body = model('Body'), strap = model('Strap'), other = model('Other');
        body.addChild(strap);
        scene.root.addChild(body);
        scene.root.addChild(other);
        const glass = { nodeId: body.id, submeshes: [2] };
        const { primary, others } = partDrawableSets(scene, [glass, { nodeId: body.id, submeshes: [0] }, { nodeId: other.id }], glass);
        expect(primary.models).toEqual([body]);
        expect(primary.ranges?.get(body)).toEqual([2]);
        // Another sub-mesh of the same model is on the others' side, with its own range.
        expect(others.models).toEqual([body, other]);
        expect(others.ranges?.get(body)).toEqual([0]);
        expect(others.ranges?.has(other)).toBe(false);
    });

    it('merges sub-meshes of one model, and a whole part covers its sub-meshes', () => {
        const scene = new Scene();
        const body = model('Body');
        scene.root.addChild(body);
        const a = { nodeId: body.id, submeshes: [1] }, b = { nodeId: body.id, submeshes: [3, 0] };
        const merged = partDrawableSets(scene, [a, b], null);
        expect(merged.others.models).toEqual([body]);
        expect(merged.others.ranges?.get(body)).toEqual([0, 1, 3]);
        const covered = partDrawableSets(scene, [a, { nodeId: body.id }], null);
        expect(covered.others.models).toEqual([body]);
        expect(covered.others.ranges?.has(body)).toBe(false);
        // What the primary draws whole is not drawn again among the others.
        const whole = partDrawableSets(scene, [a, { nodeId: body.id }], { nodeId: body.id });
        expect(whole.primary.models).toEqual([body]);
        expect(whole.others.models).toEqual([]);
    });

    it('leaves out a part the editor hid, but still walks its children', () => {
        const scene = new Scene();
        const body = model('Body'), strap = model('Strap');
        body.addChild(strap);
        scene.root.addChild(body);
        body.editorHidden = true;
        expect(selectionDrawables(body).models).toEqual([strap]);
        expect(partDrawableSets(scene, [{ nodeId: body.id, submeshes: [0] }], null).others.models).toEqual([]);
        expect(partDrawableSets(scene, [], null)).toEqual({ primary: { models: [], sprites: [] }, others: { models: [], sprites: [] } });
    });
});
