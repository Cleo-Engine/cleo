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

const chunkModels = (node: ElementModelNode) => node.children.filter(c => c.name.startsWith(ELEMENT_CHUNK_PREFIX)).map(c => (c as any).model as Model);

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
        const [chunkA, chunkB] = node.children.filter(c => c.name.startsWith(ELEMENT_CHUNK_PREFIX));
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
