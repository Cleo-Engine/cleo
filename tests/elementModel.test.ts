import { beforeAll, describe, expect, it } from 'vitest';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Material } from '../src/graphics/material';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { ElementModelNode, ELEMENT_CHUNK_PREFIX } from '../src/core/scene/nodes/elementModelNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { decodeRanges, elementAtIndex, elementProperty, encodeRanges } from '../src/elements/elementData';
import type { Model } from '../src/graphics/model';

// The Element Model (src/core/scene/nodes/elementModelNode.ts): thousands of parts drawn as a few batches, each part
// coloured, hidden or highlighted on its own by redrawing index ranges, and matched by a Data Binding.

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

/** A batch of `count` elements, one triangle each, side by side along X. */
function batch(count: number, firstElement = 0) {
    const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
    const ranges: number[] = [];
    for (let e = 0; e < count; e++) {
        const v = positions.length / 3;
        positions.push(e, 0, 0, e + 0.9, 0, 0, e, 1, 0);
        normals.push(0, 0, 1, 0, 0, 1, 0, 0, 1);
        uvs.push(0, 0, 1, 0, 0, 1);
        ranges.push(firstElement + e, indices.length, 3);
        indices.push(v, v + 1, v + 2);
    }
    return {
        model: {
            geometry: { positions: new Float32Array(positions), normals: new Float32Array(normals), texCoords: new Float32Array(uvs), indices: new Uint32Array(indices) },
            material: Material.PBR({ baseColor: [0.7, 0.7, 0.7] }).serialize(),
        },
        ranges: encodeRanges(new Uint32Array(ranges)),
    };
}

function building() {
    const a = batch(4, 0), b = batch(2, 4);
    const json = {
        id: 'bim', name: 'Plant', type: 'elementModel', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {},
        elementModel: {
            models: [a.model, b.model], ranges: [a.ranges, b.ranges], origin: [1000.5, 0, -2000.25],
            elements: {
                globalIds: ['W1', 'W2', 'W3', 'D1', 'P1', 'P2'], names: ['Wall 1', 'Wall 2', 'Wall 3', 'Door', 'Pump A', 'Pump B'],
                types: ['IFCWALL', 'IFCWALL', 'IFCWALL', 'IFCDOOR', 'IFCPUMP', 'IFCPUMP'], storey: [0, 0, 1, 0, 1, 1], storeys: ['Ground', 'First'],
                properties: [null, null, null, null, { Pset_Pump: { Tag: 'P-101' } }, { Pset_Pump: { Tag: 'P-102' } }],
            },
        },
    };
    const scene = new Scene();
    ElementModelNode.parse(scene.root, json);
    const node = scene.root.children.find(c => c instanceof ElementModelNode) as ElementModelNode;
    return { scene, node, json };
}

const GHOST_PREFIX = `${ELEMENT_CHUNK_PREFIX}ghost_`;
const chunkNodes = (node: ElementModelNode) => node.children.filter(c => c.name.startsWith(ELEMENT_CHUNK_PREFIX) && !c.name.startsWith(GHOST_PREFIX));
const ghostNodes = (node: ElementModelNode) => node.children.filter(c => c.name.startsWith(GHOST_PREFIX));
const chunkModels = (node: ElementModelNode) => chunkNodes(node).map(c => (c as any).model as Model);
const ghostModels = (node: ElementModelNode) => ghostNodes(node).map(c => (c as any).model as Model);

describe('element data', () => {
    it('round-trips ranges and finds the element at an index', () => {
        const r = new Uint32Array([5, 0, 6, 9, 6, 3, 2, 9, 30]);
        const back = decodeRanges(encodeRanges(r));
        expect(Array.from(back)).toEqual(Array.from(r));
        expect(elementAtIndex(back, 0)).toBe(5);
        expect(elementAtIndex(back, 7)).toBe(9);
        expect(elementAtIndex(back, 38)).toBe(2);
        expect(elementAtIndex(back, 39)).toBe(-1);
    });

    it('reads a property by set and name, or by name alone', () => {
        const props = { Pset_WallCommon: { FireRating: 'EI60', IsExternal: true } };
        expect(elementProperty(props, 'Pset_WallCommon.FireRating')).toBe('EI60');
        expect(elementProperty(props, 'IsExternal')).toBe(true);
        expect(elementProperty(props, 'Nope')).toBeUndefined();
    });
});

describe('an Element Model', () => {
    it('builds its batches as children that are never saved, and keeps its data', async () => {
        const { node } = building();
        expect(node.elementCount).toBe(6);
        expect(chunkModels(node)).toHaveLength(2);
        expect(node.element(4)).toEqual({ index: 4, globalId: 'P1', name: 'Pump A', type: 'IFCPUMP', storey: 'First' });
        expect(node.findElement('D1')).toBe(3);
        expect(node.findElement('Pump B')).toBe(5);
        expect(node.elementProperty(5, 'Pset_Pump.Tag')).toBe('P-102');
        expect(node.origin).toEqual([1000.5, 0, -2000.25]);
        const saved = await node.serialize();
        expect(saved.children).toEqual([]);
        expect(saved.elementModel.models).toHaveLength(2);
    });

    it('draws every element in one range until one is given a look', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        expect(a.hasSubmeshes).toBe(false);
        node.setColor(1, [1, 0, 0]);
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 0, count: 3 }, { start: 3, count: 3 }, { start: 6, count: 6 }]);
        expect(a.materials[1].properties.get('baseColor')).toEqual([1, 0, 0]);
        expect(a.materials[0]).toBe(a.materials[2]);
    });

    it('leaves hidden elements out, merges neighbours that look alike, and shares materials by colour', () => {
        const { node } = building();
        const [a, b] = chunkModels(node);
        node.setVisible([0, 3], false);
        node.setColor([1, 2], [0, 0.5, 1]);
        node.highlight(4);
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 3, count: 6 }]);
        expect(b.submeshes).toEqual([{ start: 0, count: 3 }, { start: 3, count: 3 }]);
        expect(b.materials[0].properties.get('emissiveFactor')).toEqual([0.9, 0.55, 0.1]);
        node.isolate([5]);
        node.applyLooks();
        expect(a.submeshes).toEqual([]);
        expect(b.submeshes).toEqual([{ start: 3, count: 3 }]);
        node.clearLooks();
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 0, count: 12 }]);
    });

    it('names the element a hit on a batch landed on', () => {
        const { node } = building();
        const [chunkA, chunkB] = chunkNodes(node);
        expect(node.elementOfHit(chunkA, 2)).toBe(2);
        expect(node.elementOfHit(chunkB, 1)).toBe(5);
        expect(node.elementOfHit(new Node('x'), 0)).toBe(-1);
    });

    it('is coloured by a Data Binding matching its elements by a property', () => {
        setDataSourceConfig([{ id: 'pumps', name: 'Pumps', transport: 'page', key: 'tag' }]);
        const { node } = building();
        const binding = new DataBindingNode('Binding');
        node.addChild(binding);
        Object.assign(binding, {
            source: 'pumps', field: 'running', target: 'match', matchIn: 'elements', matchBy: 'property', matchVariable: 'Pset_Pump.Tag', property: 'color',
            mapping: { kind: 'map', entries: [{ match: 'true', value: [0, 1, 0] }, { match: 'false', value: [1, 0, 0] }] },
        });
        dataHub().push('Pumps', [{ tag: 'P-101', running: true }, { tag: 'P-102', running: false }]);
        binding.applyNow();
        expect(node.elementColor(4)).toEqual([0, 1, 0]);
        expect(node.elementColor(5)).toEqual([1, 0, 0]);
        // By id, hiding what is off.
        Object.assign(binding, { matchBy: 'globalId', field: 'on', property: 'visible', mapping: { kind: 'direct' } });
        setDataSourceConfig([{ id: 'pumps', name: 'Pumps', transport: 'page', key: 'id' }]);
        dataHub().push('Pumps', [{ id: 'W2', on: false }]);
        binding.applyNow();
        expect(node.isElementVisible(1)).toBe(false);
        setDataSourceConfig([]);
    });
});

describe('an Element Model\'s shading and ghosts', () => {
    it('draws ghosted elements from a ghost batch over the same geometry, never picked', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const [ghostA, ghostB] = ghostModels(node);
        const [ghostNodeA] = ghostNodes(node);
        expect(ghostNodeA.visible).toBe(false);
        node.setGhosted([1, 2]);
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 0, count: 3 }, { start: 9, count: 3 }]);
        expect(ghostA.submeshes).toEqual([{ start: 3, count: 6 }]);
        expect(ghostNodeA.visible).toBe(true);
        expect(ghostNodes(node)[1].visible).toBe(false);
        expect(ghostA.geometry).toBe(a.geometry);
        expect(ghostA.sharedGeometryKey).toBe(a.sharedGeometryKey);
        const ghost = ghostA.materials[0];
        expect(ghost.config.transparent).toBe(true);
        expect(ghost.config.castShadow).toBe(false);
        expect(ghost.properties.get('opacity')).toBe(0.12);
        expect(ghost.properties.get('baseColor')).toEqual([0.78, 0.84, 0.9]);
        expect((ghostNodeA as any).raycastNode(new Float32Array(3), new Float32Array(3), 100)).toBeNull();
        expect(node.elementOfHit(ghostNodeA, 1)).toBe(-1);
        expect((ghostNodeA as any).elementEdges).toMatchObject({ kind: 'ghost' });
        expect(ghostB.submeshes.length).toBe(0);
        node.setGhosted([1, 2], false);
        node.applyLooks();
        expect(ghostNodeA.visible).toBe(false);
        expect(a.submeshes).toEqual([{ start: 0, count: 12 }]);
    });

    it('ghosts hidden elements only when asked, and a ghost look from a binding or the page', () => {
        const { node } = building();
        const [a] = chunkModels(node), [ghostA] = ghostModels(node);
        node.setVisible(0, false);
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 3, count: 9 }]);
        expect(ghostNodes(node)[0].visible).toBe(false);
        node.ghostHidden = true;
        node.applyLooks();
        expect(ghostA.submeshes).toEqual([{ start: 0, count: 3 }]);
        expect(node.isGhost(0)).toBe(true);
        expect(node.isElementVisible(0)).toBe(false);
        expect(node.setElementLook(3, 'ghost', 1)).toBe(true);
        expect(node.isGhosted(3)).toBe(true);
        node.clearLooks();
        node.applyLooks();
        expect(node.isGhosted(3)).toBe(false);
        expect(ghostNodes(node)[0].visible).toBe(false);
    });

    it('X-ray ghosts every element but the coloured and highlighted ones', () => {
        const { node } = building();
        const [a, b] = chunkModels(node), [ghostA, ghostB] = ghostModels(node);
        node.shading = 'xray';
        node.setColor(1, [1, 0, 0]);
        node.highlight(5);
        node.applyLooks();
        expect(a.submeshes).toEqual([{ start: 3, count: 3 }]);
        expect(ghostA.submeshes).toEqual([{ start: 0, count: 3 }, { start: 6, count: 6 }]);
        expect(b.submeshes).toEqual([{ start: 3, count: 3 }]);
        expect(ghostB.submeshes).toEqual([{ start: 0, count: 3 }]);
    });

    it('draws Flat in one plain colour (an element\'s own still shows), and marks its batches for edges', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const [chunkA] = chunkNodes(node);
        node.shading = 'flat';
        node.setColor(2, [0, 0, 1]);
        node.applyLooks();
        expect(a.materials[0].properties.get('baseColor')).toEqual([0.82, 0.8, 0.76]);
        expect(a.materials[1].properties.get('baseColor')).toEqual([0, 0, 1]);
        expect(a.materials[0].type).toBe(a.materials[1].type);
        expect((chunkA as any).elementEdges).toBeNull();
        node.shading = 'edges';
        node.edgeColor = [0.2, 0.3, 0.4];
        node.applyLooks();
        expect((chunkA as any).elementEdges).toEqual({ kind: 'solid', color: [0.2, 0.3, 0.4, 1] });
        expect(a.materials[0].properties.get('baseColor')).toEqual([0.7, 0.7, 0.7]);
        node.shading = 'shaded';
        node.applyLooks();
        expect((chunkA as any).elementEdges).toBeNull();
    });

    it('saves its look only when it differs from the defaults, never its ghost batches, and reads it back', async () => {
        const { node, json } = building();
        expect((node as any)._serializePayload().elementLook).toBeUndefined();
        node.shading = 'edges';
        node.ghostHidden = true;
        node.ghostOpacity = 0.3;
        node.ghostColor = [2, -1, 0.5] as any;
        const saved = await node.serialize();
        expect(saved.children).toEqual([]);
        expect(saved.elementLook).toEqual({ shading: 'edges', ghostHidden: true, ghostColor: [1, 0, 0.5], ghostOpacity: 0.3 });
        const scene = new Scene();
        ElementModelNode.parse(scene.root, { ...json, elementLook: { ...saved.elementLook, shading: 'nope', flatColor: 'red' } });
        const back = scene.root.children[0] as ElementModelNode;
        expect(back.shading).toBe('shaded');
        expect(back.ghostHidden).toBe(true);
        expect(back.ghostOpacity).toBe(0.3);
        expect(back.flatColor).toEqual([0.82, 0.8, 0.76]);
    });
});

