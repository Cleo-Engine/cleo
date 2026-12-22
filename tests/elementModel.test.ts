import { beforeAll, describe, expect, it } from 'vitest';
import { quantizeVertices } from '../src/elements/quantizedVertices';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Material } from '../src/graphics/material';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { Raycaster } from '../src/core/raycaster';
import { vec3 } from 'gl-matrix';
import { ElementModelNode, ELEMENT_CHUNK_PREFIX } from '../src/core/scene/nodes/elementModelNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { decodeRanges, elementAtIndex, elementProperty, encodeRanges, encodeWords } from '../src/elements/elementData';
import type { Model } from '../src/graphics/model';
import { ELEMENT_GHOST, ELEMENT_HIDDEN, ELEMENT_HIGHLIGHT } from '../src/graphics/elementStates';

// The Element Model (src/core/scene/nodes/elementModelNode.ts): thousands of parts drawn as a few batches, each part
// coloured, hidden, highlighted or ghosted on its own through its vertices' element states, and matched by a Data Binding.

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

function building(edit?: (elements: Record<string, any[]>) => void, editModel?: (model: any) => void, editData?: (data: any) => void) {
    const a = batch(4, 0), b = batch(2, 4);
    editModel?.(a.model);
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
    edit?.(json.elementModel.elements as unknown as Record<string, any[]>);
    editData?.(json.elementModel);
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
/** Vertex `v`'s element state in a batch: [r, g, b, flags]. */
const stateOf = (model: Model, v: number) => Array.from(model.elementDraw!.states.bytes.subarray(v * 4, v * 4 + 4));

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
        expect(node.element(4)).toEqual({ index: 4, globalId: 'P1', name: 'Pump A', type: 'IFCPUMP', typeName: '', storey: 'First' });
        expect(node.findElement('D1')).toBe(3);
        expect(node.findElement('Pump B')).toBe(5);
        expect(node.elementProperty(5, 'Pset_Pump.Tag')).toBe('P-102');
        expect(node.origin).toEqual([1000.5, 0, -2000.25]);
        const saved = await node.serialize();
        expect(saved.children).toEqual([]);
        expect(saved.elementModel.models).toHaveLength(2);
    });

    it('draws each batch whole, every vertex carrying its element\'s look', () => {
        const { node } = building();
        const [a, b] = chunkModels(node);
        expect(a.hasSubmeshes).toBe(false);
        expect(a.elementDraw?.pass).toBe('solid');
        // As imported: the batch's own colour (0.7 grey), no flags, on all three vertices of each element.
        expect(stateOf(a, 0)).toEqual([179, 179, 179, 0]);
        node.setColor(1, [1, 0, 0]);
        node.applyLooks();
        expect([3, 4, 5].map(v => stateOf(a, v))).toEqual([[255, 0, 0, 0], [255, 0, 0, 0], [255, 0, 0, 0]]);
        expect(stateOf(a, 2)).toEqual([179, 179, 179, 0]);
        expect(stateOf(a, 6)).toEqual([179, 179, 179, 0]);
        expect(a.hasSubmeshes).toBe(false);
        expect(b.hasSubmeshes).toBe(false);
    });

    it('flags hidden and highlighted elements, and writes only the elements that changed', () => {
        const { node } = building();
        const [a, b] = chunkModels(node);
        const [nodeA, nodeB] = chunkNodes(node);
        const states = a.elementDraw!.states;
        states.buffer();
        const uploaded = states.uploadedBytes;
        node.setVisible([0, 3], false);
        node.highlight(4);
        node.applyLooks();
        expect(stateOf(a, 0)[3]).toBe(ELEMENT_HIDDEN);
        expect(stateOf(a, 9)[3]).toBe(ELEMENT_HIDDEN);
        expect(stateOf(a, 3)[3]).toBe(0);
        expect(stateOf(b, 0)[3]).toBe(ELEMENT_HIGHLIGHT);
        // Elements 0 to 3 changed: their twelve vertices go up, from the first changed to the last.
        states.buffer();
        expect(states.uploadedBytes - uploaded).toBe(12 * 4);
        node.isolate([5]);
        node.applyLooks();
        expect(nodeA.visible).toBe(false);
        expect(nodeB.visible).toBe(true);
        expect(stateOf(b, 0)[3] & ELEMENT_HIDDEN).toBe(ELEMENT_HIDDEN);
        expect(stateOf(b, 3)[3]).toBe(0);
        node.clearLooks();
        node.applyLooks();
        expect(nodeA.visible).toBe(true);
        expect([0, 3, 6, 9].map(v => stateOf(a, v)[3])).toEqual([0, 0, 0, 0]);
    });

    it('passes a pick through a hidden element to what is behind it', () => {
        const { node } = building();
        const [chunkA] = chunkNodes(node);
        node.setVisible(1, false);
        node.applyLooks();
        const keep = (chunkA as any).triangleFilter();
        expect(keep(0)).toBe(true);
        expect(keep(1)).toBe(false);
        node.setVisible(1, true);
        node.applyLooks();
        expect(keep(1)).toBe(true);
    });

    it('names the element a hit on a batch landed on', () => {
        const { node } = building();
        const [chunkA, chunkB] = chunkNodes(node);
        expect(node.elementOfHit(chunkA, 2)).toBe(2);
        expect(node.elementOfHit(chunkB, 1)).toBe(5);
        expect(node.elementOfHit(new Node('x'), 0)).toBe(-1);
    });

    it('is as big as its batches, so a view fits the whole model, and is never hit by its own box', () => {
        const { scene, node } = building();
        scene.root.updateTransforms();
        // Batch A spans x 0..3.9 (four elements), batch B x 0..1.9; both y 0..1 on z = 0.
        const box = node.getBoundingBox();
        expect([...box.min]).toEqual([0, 0, 0]);
        expect([box.max[0], box.max[1], box.max[2]].map(v => Math.round(v * 1000) / 1000)).toEqual([3.9, 1, 0]);
        // Within the half step its positions are quantized to.
        expect(node.getBoundingSphere().radius).toBeCloseTo(Math.hypot(3.9, 1) / 2, 4);
        node.setPosition([10, 0, 0]);
        scene.root.updateTransforms();
        expect(node.getBoundingBox().min[0]).toBeCloseTo(10, 5);
        // A ray at element 0 hits its batch at the surface, not a box of the model's own round its origin.
        const ray = { origin: vec3.fromValues(10.2, 0.2, 5), direction: vec3.fromValues(0, 0, -1) };
        const hits = Raycaster.raycast(ray as any, [node, ...node.children]);
        expect(hits.length).toBeGreaterThan(0);
        expect(hits.every(h => h.node !== node)).toBe(true);
        expect(hits[0].distance).toBeCloseTo(5, 5);
        expect(node.elementOfHit(hits[0].node, hits[0].triangle)).toBe(0);
    });

    it('gives each element its own box, where it is drawn', () => {
        const { scene, node } = building();
        node.setPosition([10, 0, 0]);
        scene.root.updateTransforms();
        // Element 2 is batch A's third triangle (x 2..2.9), element 5 batch B's second (x 1..1.9).
        const round = (v: number[]) => v.map(x => Math.round(x * 1000) / 1000);
        const wall = node.elementBounds(2)!;
        expect(round(wall.min)).toEqual([12, 0, 0]);
        expect(round(wall.max)).toEqual([12.9, 1, 0]);
        expect(round(node.elementBounds(5)!.min)).toEqual([11, 0, 0]);
        expect(node.elementBounds(99)).toBeNull();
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

    it('saves its property sets once each, and reads them back', async () => {
        const { node, json } = building(e => { e.properties[5] = { Pset_Pump: { Tag: 'P-101' } }; });
        const saved = await node.serialize();
        expect(saved.elementModel.elements.properties).toBeUndefined();
        expect(saved.elementModel.elements.propertySets).toEqual({ sets: [['Pset_Pump', { Tag: 'P-101' }]], of: [null, null, null, null, [0], [0]] });
        const scene = new Scene();
        ElementModelNode.parse(scene.root, { ...json, elementModel: JSON.parse(JSON.stringify(saved.elementModel)) });
        const back = scene.root.children[0] as ElementModelNode;
        expect(back.elementProperty(4, 'Pset_Pump.Tag')).toBe('P-101');
        expect(back.elementProperties(5)!.Pset_Pump).toBe(back.elementProperties(4)!.Pset_Pump);
        expect(back.elementProperties(0)).toBeNull();
    });

    it('takes property sets that arrive after its elements as the same elements, and a binding by a property matches them', () => {
        setDataSourceConfig([{ id: 'pumps', name: 'Pumps', transport: 'page', key: 'tag' }]);
        const { node } = building(e => { e.properties = e.properties.map(() => null); });
        const binding = new DataBindingNode('Binding');
        node.addChild(binding);
        Object.assign(binding, {
            source: 'pumps', field: 'running', target: 'match', matchIn: 'elements', matchBy: 'property', matchVariable: 'Pset_Pump.Tag', property: 'color',
            mapping: { kind: 'map', entries: [{ match: 'true', value: [0, 1, 0] }] },
        });
        dataHub().push('Pumps', [{ tag: 'P-101', running: true }]);
        binding.applyNow();
        expect(node.elementColor(4)).toBeNull();
        const elementVersion = node.elementVersion, propertiesVersion = node.propertiesVersion;
        node.setBoundProperties([null, null, null, null, { Pset_Pump: { Tag: 'P-101' } }, { Pset_Pump: { Tag: 'P-102' } }]);
        // The same elements (a selection of them holds), with their sets.
        expect(node.elementVersion).toBe(elementVersion);
        expect(node.propertiesVersion).toBe(propertiesVersion + 1);
        dataHub().push('Pumps', [{ tag: 'P-101', running: true }]);
        binding.applyNow();
        expect(node.elementColor(4)).toEqual([0, 1, 0]);
        setDataSourceConfig([]);
    });

    it('holds no texture coordinates or tangent frame for its batches: its vertex is its position and normal', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const [ghost] = ghostModels(node);
        const g = a.geometry;
        // The saved model had texture coordinates (zeros, as saved before); the batch keeps none, and works out no tangents.
        expect(g.uvs.length).toBe(0);
        expect(g.tangents.length).toBe(0);
        expect(g.bitangents.length).toBe(0);
        // Its buffer is written for the element programs' vertex, which every pass drawing it names (Model.vertexProgram).
        expect(a.vertexProgram).toBe('pbrElement:quantized');
        expect(ghost.vertexProgram).toBe('pbrElement:quantized');
        // One too wide for 16 bits to hold half a millimetre keeps its floats.
        const wide = chunkModels(building(undefined, m => { m.geometry.positions[0] = -80; }).node);
        expect(wide.map(m => m.vertexProgram).sort()).toEqual(['pbrElement', 'pbrElement:quantized', 'pbrElement:quantized']);
        const alone = wide.find(m => !m.geometry.quantizedFrame)!;
        expect(alone.geometry.vertexCount).toBe(3);
        expect(alone.geometry.positions[0]).toBe(-80);
        expect(g.packedFloats(['position', 'normal'])).toBe(6);
        // An element program from an older shader library still declares a uv and a tangent frame: zeros fill their place.
        expect(g.getData(['position', 'normal', 'uv', 'tangent', 'bitangent']).length).toBe(g.vertexCount * 14);
        // A model of no Element Model keeps its material's.
        a.elementDraw = null;
        expect(a.vertexProgram).toBe('pbr');
    });

    it('says what its batches hold on the GPU: their position and normal, indices and element states', () => {
        const { node } = building();
        // Two batches of 12 and 6 vertices, one triangle an element: a quantized position and normal are 12 bytes a vertex,
        // 16-bit indices, 4 bytes of element state a vertex.
        const batchBytes = (vertices: number) => vertices * 12 + vertices * 2 + vertices * 4;
        expect(node.gpuBytes).toBe(batchBytes(12) + batchBytes(6));
    });

    it('carries its quantized vertices where its floats are: the matrix its draws are given undoes them', () => {
        const { scene, node } = building();
        node.setPosition([100, 5, -30]); node.setScale([2, 2, 2]);
        scene.root.updateTransforms();
        const batch = chunkNodes(node)[1] as ModelNode, g = batch.model.geometry;
        const words = new Uint16Array(quantizeVertices(g.positions, g.normals, g.quantizedFrame!).buffer);
        for (let v = 0; v < g.vertexCount; v++) {
            const want = vec3.transformMat4(vec3.create(), g.positions.subarray(v * 3, v * 3 + 3) as any, batch.worldTransform);
            const got = vec3.transformMat4(vec3.create(), [words[v * 6] / 65535, words[v * 6 + 1] / 65535, words[v * 6 + 2] / 65535], batch.vertexTransform);
            expect(vec3.distance(want, got)).toBeLessThan(1e-3);
        }
        // What is on the CPU (a pick, its box) is in the arrays' own space, which this leaves alone.
        expect(batch.vertexTransform).not.toEqual(batch.worldTransform);
        g.quantizedFrame = null;
        expect(batch.vertexTransform).toBe(batch.worldTransform);
    });
});

describe('an Element Model\'s shading and ghosts', () => {
    it('draws ghosted elements from a ghost batch over the same geometry and states, never picked', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const [ghostA, ghostB] = ghostModels(node);
        const [ghostNodeA, ghostNodeB] = ghostNodes(node);
        expect(ghostNodeA.visible).toBe(false);
        node.setGhosted([1, 2]);
        node.applyLooks();
        expect([0, 3, 6, 9].map(v => stateOf(a, v)[3])).toEqual([0, ELEMENT_GHOST, ELEMENT_GHOST, 0]);
        expect(ghostNodeA.visible).toBe(true);
        expect(ghostNodeB.visible).toBe(false);
        expect(ghostA.geometry).toBe(a.geometry);
        expect(ghostA.sharedGeometryKey).toBe(a.sharedGeometryKey);
        expect(ghostA.elementDraw).toEqual({ states: a.elementDraw!.states, pass: 'ghost' });
        expect(ghostA.hasSubmeshes).toBe(false);
        const ghost = ghostA.materials[0];
        expect(ghost.config.transparent).toBe(true);
        expect(ghost.config.castShadow).toBe(false);
        expect(ghost.properties.get('opacity')).toBe(0.12);
        expect(ghost.properties.get('baseColor')).toEqual([0.78, 0.84, 0.9]);
        expect((ghostNodeA as any).raycastNode(new Float32Array(3), new Float32Array(3), 100)).toBeNull();
        expect(node.elementOfHit(ghostNodeA, 1)).toBe(-1);
        expect((ghostNodeA as any).elementEdges).toMatchObject({ kind: 'ghost' });
        expect((chunkNodes(node)[0] as any).triangleFilter()(1)).toBe(false);
        expect(ghostB).toBeDefined();
        node.setGhosted([1, 2], false);
        node.applyLooks();
        expect(ghostNodeA.visible).toBe(false);
        expect([3, 6].map(v => stateOf(a, v)[3])).toEqual([0, 0]);
    });

    it('ghosts hidden elements only when asked, and a ghost look from a binding or the page', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        node.setVisible(0, false);
        node.applyLooks();
        expect(stateOf(a, 0)[3]).toBe(ELEMENT_HIDDEN);
        expect(ghostNodes(node)[0].visible).toBe(false);
        node.ghostHidden = true;
        node.applyLooks();
        expect(stateOf(a, 0)[3]).toBe(ELEMENT_GHOST);
        expect(ghostNodes(node)[0].visible).toBe(true);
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
        const [a, b] = chunkModels(node);
        node.shading = 'xray';
        node.setColor(1, [1, 0, 0]);
        node.highlight(5);
        node.applyLooks();
        expect([0, 3, 6, 9].map(v => stateOf(a, v)[3])).toEqual([ELEMENT_GHOST, 0, ELEMENT_GHOST, ELEMENT_GHOST]);
        expect([0, 3].map(v => stateOf(b, v)[3])).toEqual([ELEMENT_GHOST, ELEMENT_HIGHLIGHT]);
        expect(ghostNodes(node).map(n => n.visible)).toEqual([true, true]);
        expect(chunkNodes(node).map(n => n.visible)).toEqual([true, true]);
    });

    it('draws Flat and Flat with edges in one plain colour (an element\'s own still shows), and marks Flat with edges\' batches for edges', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const [chunkA] = chunkNodes(node);
        const base = a.material;
        node.shading = 'flat';
        node.setColor(2, [0, 0, 1]);
        node.applyLooks();
        expect(stateOf(a, 0)).toEqual([209, 204, 194, 0]);
        expect(stateOf(a, 6)).toEqual([0, 0, 255, 0]);
        expect(a.material).not.toBe(base);
        expect(a.material.type).toBe(base.type);
        expect((chunkA as any).elementEdges).toBeNull();
        node.shading = 'edges';
        node.edgeColor = [0.2, 0.3, 0.4];
        node.applyLooks();
        expect((chunkA as any).elementEdges).toEqual({ kind: 'solid', color: [0.2, 0.3, 0.4, 1] });
        expect(a.material).not.toBe(base);
        expect(a.material.type).toBe(base.type);
        expect(stateOf(a, 0)).toEqual([209, 204, 194, 0]);
        expect(stateOf(a, 6)).toEqual([0, 0, 255, 0]);
        node.shading = 'shaded';
        node.applyLooks();
        expect((chunkA as any).elementEdges).toBeNull();
        expect(a.material).toBe(base);
        expect(stateOf(a, 0)).toEqual([179, 179, 179, 0]);
    });

    it('starts a new model in Flat with edges and saves that, while a saved one without a shading of its own reads Shaded', async () => {
        const fresh = new ElementModelNode('New');
        expect(fresh.shading).toBe('edges');
        expect((await fresh.serialize()).elementLook).toEqual({ shading: 'edges' });
        const { node } = building();
        expect(node.shading).toBe('shaded');
        node.shading = 'edges';
        expect((node as any)._serializePayload().elementLook).toEqual({ shading: 'edges' });
    });

    it('moves its batches\' cast version only when which elements cast changes', () => {
        const { node } = building();
        const [a] = chunkModels(node);
        const states = a.elementDraw!.states;
        const before = states.castVersion;
        node.setColor(0, [1, 1, 0]);
        node.applyLooks();
        expect(states.castVersion).toBe(before);
        node.setVisible(0, false);
        node.applyLooks();
        expect(states.castVersion).toBe(before + 1);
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


describe('an Element Model\'s materials by element type', () => {
    // Shaded, each element type can be drawn with a material of its own (concrete slabs, wooden doors) instead of the
    // file's colours: a batch draws a range a type, its elements' triangles put together as the model is read.
    const concrete = () => Material.PBR({ baseColor: [0.6, 0.6, 0.55], roughness: 0.9 });
    const wood = () => Material.PBR({ baseColor: [0.5, 0.3, 0.15], roughness: 0.6 });
    const glass = () => Material.PBR({ baseColor: [0.8, 0.9, 1], opacity: 0.3 }, { transparent: true });
    /** Batch A's four elements interleaved: wall, door, wall, door; batch A's ranges each a grey of its own. */
    const greys = new Uint8Array([10, 10, 10, 0, 20, 20, 20, 0, 30, 30, 30, 0, 40, 40, 40, 0]);
    const mixed = () => building(e => { e.types[1] = 'IFCDOOR'; e.types[3] = 'IFCDOOR'; }, undefined,
        d => { d.colors = [encodeWords(new Uint32Array(greys.buffer)), encodeWords(new Uint32Array(2))]; });
    const ranged = (model: Model) => model.submeshes.map(s => [s.start, s.count]);

    it('puts each type\'s triangles together, and still names the element a pick lands on', () => {
        const { scene, node } = mixed();
        const a = chunkModels(node)[0];
        // Walls (elements 0 and 2) first, then doors (1 and 3): their triangles moved, their vertices did not.
        expect(Array.from(a.geometry.indices.subarray(0, 12))).toEqual([0, 1, 2, 6, 7, 8, 3, 4, 5, 9, 10, 11]);
        scene.root.updateTransforms();
        for (const [x, e] of [[0.2, 0], [1.2, 1], [2.2, 2], [3.2, 3]]) {
            const hits = Raycaster.raycast({ origin: vec3.fromValues(x, 0.2, 5), direction: vec3.fromValues(0, 0, -1) } as any, [node, ...node.children]);
            expect(node.elementOfHit(hits[0].node, hits[0].triangle)).toBe(e);
        }
        // Each element still in its own place and colour, its look on its own vertices.
        expect([0, 3, 6, 9].map(v => stateOf(a, v))).toEqual([[10, 10, 10, 0], [20, 20, 20, 0], [30, 30, 30, 0], [40, 40, 40, 0]]);
        node.setColor(1, [1, 0, 0]);
        node.applyLooks();
        expect(stateOf(a, 3)).toEqual([255, 0, 0, 0]);
        expect(stateOf(a, 6)).toEqual([30, 30, 30, 0]);
        expect(node.elementBounds(1)!.min[0]).toBeCloseTo(1, 5);
    });

    it('draws a type with its material while Shaded, a range a material, its elements in the material\'s colour', () => {
        const { node } = mixed();
        const [a, b] = chunkModels(node);
        expect(node.setTypeMaterial('IFCWALL', concrete(), 'mat-concrete')).toBe(true);
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(true);
        expect(ranged(a)).toEqual([[0, 6], [6, 6]]);
        expect(a.materials[0]).toBe(node.typeMaterial('IFCWALL'));
        expect(a.materials[1].properties.get('baseColor')).toEqual([0.7, 0.7, 0.7]);
        expect(stateOf(a, 0)).toEqual([153, 153, 140, 0]);
        expect(stateOf(a, 3)).toEqual([20, 20, 20, 0]);
        // Batch B holds no wall: one draw, as before.
        expect(b.hasSubmeshes).toBe(false);
        // Drawn to suit a batch: both sides, projected in metres, no cutout.
        const drawn = node.typeMaterial('IFCWALL')!;
        expect(drawn.config.side).toBe('double');
        expect(drawn.properties.get('uvProjection')).toBe(1);
        // Two types: a range each.
        node.setTypeMaterial('IFCDOOR', wood());
        node.applyLooks();
        expect(a.materials.map(m => m.properties.get('baseColor'))).toEqual([[0.6, 0.6, 0.55], [0.5, 0.3, 0.15]]);
        // A colour from data still wins.
        node.setColor(0, [0, 1, 0]);
        node.applyLooks();
        expect(stateOf(a, 0)).toEqual([0, 255, 0, 0]);
        node.setColor(0, null);
        // Given back: the batch is one draw in its own colours again.
        node.setTypeMaterial('IFCWALL', null);
        node.setTypeMaterial('IFCDOOR', null);
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(false);
        expect(a.material.properties.get('baseColor')).toEqual([0.7, 0.7, 0.7]);
        expect(stateOf(a, 0)).toEqual([10, 10, 10, 0]);
    });

    it('keeps the materials out of Flat, Flat with edges and X-ray, and in Shaded', () => {
        const { node } = mixed();
        const a = chunkModels(node)[0];
        node.setTypeMaterial('IFCWALL', concrete());
        node.shading = 'flat';
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(false);
        expect(stateOf(a, 0)).toEqual([209, 204, 194, 0]);
        node.shading = 'xray';
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(false);
        node.shading = 'edges';
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(false);
        expect(stateOf(a, 0)).toEqual([209, 204, 194, 0]);
        node.shading = 'shaded';
        node.applyLooks();
        expect(a.hasSubmeshes).toBe(true);
        expect(stateOf(a, 0)).toEqual([153, 153, 140, 0]);
    });

    it('draws a see-through material only where its batch is see-through, and refuses what it cannot draw', () => {
        const { node } = mixed();
        const a = chunkModels(node)[0];
        node.setTypeMaterial('IFCDOOR', glass());
        node.applyLooks();
        // Batch A is opaque: its doors keep their own material and colour.
        expect(a.hasSubmeshes).toBe(false);
        expect(stateOf(a, 3)).toEqual([20, 20, 20, 0]);
        expect(node.setTypeMaterial('IFCWALL', Material.Basic({ color: [1, 0, 0] }))).toBe(false);
        expect(node.typeMaterialTypes).toEqual(['IFCDOOR']);
    });

    it('saves each type\'s material with the project material it came from, and keeps them across new element data', async () => {
        const { node, json } = mixed();
        node.setTypeMaterial('IFCWALL', concrete(), 'mat-concrete');
        const saved = await node.serialize();
        expect(saved.elementLook.typeMaterials.IFCWALL.elementMaterialId).toBe('mat-concrete');
        expect(saved.elementLook.typeMaterials.IFCWALL.material.baseColor).toEqual([0.6, 0.6, 0.55]);
        const scene = new Scene();
        ElementModelNode.parse(scene.root, saved);
        const back = scene.root.children.find(c => c instanceof ElementModelNode) as ElementModelNode;
        expect(back.typeMaterialAssetId('IFCWALL')).toBe('mat-concrete');
        back.applyLooks();
        expect(chunkModels(back)[0].hasSubmeshes).toBe(true);
        // A model with no materials by type saves none.
        expect((await building().node.serialize()).elementLook).toBeUndefined();
        // New data (a binding's model): the walls of that one are concrete too.
        node.showBoundData({ ...json.elementModel, elements: { ...json.elementModel.elements, types: ['IFCWALL', 'IFCWALL', 'IFCDOOR', 'IFCDOOR', 'IFCPUMP', 'IFCPUMP'] } } as any);
        node.applyLooks();
        expect(ranged(chunkModels(node)[0])).toEqual([[0, 6], [6, 6]]);
    });
});

describe('an Element Model drawn from both sides', () => {
    // Seen from above, a ceiling whose file faces both its sides down showed the rooms under it: every batch is drawn
    // from both sides now, and a triangle wound against its normals (a mirrored placement) is turned round to face them.

    it('draws its batches from both sides, its ghosts as one film', () => {
        const { node, json } = building();
        node.setGhosted(0);
        node.applyLooks();
        for (const m of chunkModels(node)) expect(m.material.config.side).toBe('double');
        expect(ghostModels(node)[0].material.config.side).toBe('front');
        node.shading = 'flat';
        node.applyLooks();
        expect(chunkModels(node)[0].material.config.side).toBe('double');
        // The data it saves is as it was given.
        expect(json.elementModel.models[0].material.config.side).toBe('front');
    });

    it('turns a triangle wound against its normals round, on its own copy, and its element is still the one picked', () => {
        // Element 1 (indices 3..5) as a mirrored placement leaves it: wound backwards, its normals still +Z.
        const { scene, node, json } = building(undefined, model => { const i = model.geometry.indices; [i[4], i[5]] = [i[5], i[4]]; });
        const a = chunkModels(node)[0];
        // Every triangle faces +Z, as its normals do.
        const { positions: P, indices: I } = a.geometry;
        for (let t = 0; t < 9; t += 3) {
            const [p, q, r] = [I[t] * 3, I[t + 1] * 3, I[t + 2] * 3];
            expect((P[q] - P[p]) * (P[r + 1] - P[p + 1]) - (P[q + 1] - P[p + 1]) * (P[r] - P[p])).toBeGreaterThan(0);
        }
        // What it saves keeps the file's winding.
        expect(Array.from((json.elementModel.models[0].geometry.indices as Uint32Array).subarray(3, 6))).toEqual([3, 5, 4]);
        scene.root.updateTransforms();
        const ray = { origin: vec3.fromValues(1.2, 0.2, 5), direction: vec3.fromValues(0, 0, -1) };
        const hits = Raycaster.raycast(ray as any, [node, ...node.children]);
        expect(hits.length).toBeGreaterThan(0);
        expect(node.elementOfHit(hits[0].node, hits[0].triangle)).toBe(1);
    });
});

describe('an Element Model with elements that have no geometry', () => {
    // An assembly, a sensor or a part whose geometry failed: in the table, matched and read like any element, never drawn.
    const withBare = () => building(e => {
        e.globalIds.push('S1'); e.names.push('Sensor'); e.types.push('IfcSensor'); e.storey.push(1);
        e.properties.push({ Pset_SensorTypeCommon: { Kind: 'CO2' } });
    });

    it('finds and reads them', () => {
        const { node } = withBare();
        expect(node.elementCount).toBe(7);
        expect(node.findElement('S1')).toBe(6);
        expect(node.element(6)).toMatchObject({ globalId: 'S1', storey: 'First' });
        expect(node.elementProperty(6, 'Kind')).toBe('CO2');
    });

    it('takes looks without drawing anything, and leaves every other element as it was', () => {
        const { node } = withBare();
        const [a] = chunkModels(node);
        node.setColor(6, [1, 0, 0]);
        node.highlight(6);
        node.setGhosted(6, true);
        node.setVisible([6], false);
        node.applyLooks();
        expect(stateOf(a, 0)).toEqual([179, 179, 179, 0]);
        node.isolate([6]);
        node.applyLooks();
        expect(chunkNodes(node).every(c => !c.visible)).toBe(true);
        node.clearLooks();
        node.applyLooks();
        expect(chunkNodes(node).every(c => c.visible)).toBe(true);
    });
});

describe('an Element Model\'s ids, type names and units', () => {
    it('finds by GlobalId before name, and the first of two that share one', () => {
        const { node } = building(e => {
            e.names[1] = 'W3';
            e.globalIds[5] = 'P1';
        });
        expect(node.findElement('W3')).toBe(2);
        expect(node.findElement('P1')).toBe(4);
        expect(node.findElement('Wall 1')).toBe(0);
    });

    it('reads type names and matches elements by them', () => {
        const { node } = building(e => { e.typeNames = ['Basic Wall:300', 'Basic Wall:300', 'Basic Wall:200', '', 'Pump:A', 'Pump:A']; });
        expect(node.element(2)!.typeName).toBe('Basic Wall:200');
        expect(node.element(3)!.typeName).toBe('');
        expect(node.elementKey(4, 'typeName')).toBe('Pump:A');
        expect(node.elementsWhere(i => i.typeName === 'Basic Wall:300')).toEqual([0, 1]);
    });

    it('names a property\'s unit by its set and name, or by its name alone', () => {
        const { node } = building(e => {
            (e as any).units = { 'Pset_Pump.Flow': 'm³/h', bad: 4 };
            e.properties[4] = { Pset_Pump: { Tag: 'P-101', Flow: 12 } };
        });
        expect(node.elements.units).toEqual({ 'Pset_Pump.Flow': 'm³/h' });
        expect(node.elementPropertyUnit(4, 'Pset_Pump.Flow')).toBe('m³/h');
        expect(node.elementPropertyUnit(4, 'Flow')).toBe('m³/h');
        expect(node.elementPropertyUnit(4, 'Tag')).toBe('');
        expect(node.elementPropertyUnit(0, 'Flow')).toBe('');
    });
});

describe('Element Models from separate files', () => {
    /** A second model of the same building, read from a file whose zero stands elsewhere. */
    function second(scene: Scene, json: any, origin: number[], georef?: object) {
        const other = structuredClone(json);
        other.id = 'mep'; other.name = 'Services';
        other.elementModel.origin = origin;
        if (georef) other.elementModel.source = { georef };
        ElementModelNode.parse(scene.root, other);
        return scene.root.children.find(c => c.id === 'mep') as ElementModelNode;
    }

    it('stands where the shared project coordinates put it, whatever the first model\'s placement', () => {
        const { scene, node, json } = building();
        node.setPosition([5, 0, 0] as any);
        node.setRotation([0, 90, 0] as any);
        const services = second(scene, json, [1010.5, 2, -2000.25]);
        const alignment = services.alignTo(node)!;
        expect(alignment).toMatchObject({ offset: [10, 2, 0], yaw: 0, basis: 'project' });
        scene.root.updateTransforms();
        // Its zero is the first's turned a quarter about Y: 10 m along the first's X is 10 m along world -Z.
        expect(Array.from(services.worldPosition).map(v => Math.round(v * 1e4) / 1e4)).toEqual([5, 2, -10]);
        expect(services.alignTo(services)).toBeNull();
    });

    it('stands where the map puts it when both files are on one', () => {
        const { scene, node, json } = building();
        (json as any).elementModel.source = { georef: { crs: 'EPSG:25832', eastings: 500000, northings: 5700000, height: 0, rotation: 0, scale: 1 } };
        scene.root.removeChild(node);
        ElementModelNode.parse(scene.root, json);
        const anchor = scene.root.children.find(c => c.id === 'bim') as ElementModelNode;
        const services = second(scene, json, [1000.5, 0, -2000.25], { crs: 'epsg:25832', eastings: 500100, northings: 5700000, height: 0, rotation: Math.PI / 2, scale: 1 });
        const alignment = services.alignTo(anchor)!;
        expect(alignment.basis).toBe('map');
        expect(alignment.yaw).toBeCloseTo(Math.PI / 2);
        expect(alignment.offset[1]).toBeCloseTo(0);
    });
});

describe('an Element Model\'s systems, materials and classifications', () => {
    const withGroups = () => building(e => {
        const supply = ['Supply air'], both = ['Supply air', 'Chilled water'], none: string[] = [];
        (e as any).systems = [none, none, none, none, both, supply];
        (e as any).materials = [['Brick'], ['Brick'], ['Concrete'], ['Oak'], ['Steel'], ['Steel']];
        (e as any).classifications = [[], [], [], [], ['Uniclass 2015:Pr_65_53_60'], 'bad'];
    });

    it('reads them back, each element\'s list as saved', () => {
        const { node } = withGroups();
        expect(node.elementGroups(4)).toEqual({ materials: ['Steel'], classifications: ['Uniclass 2015:Pr_65_53_60'], systems: ['Supply air', 'Chilled water'] });
        expect(node.elementGroups(5).classifications).toEqual([]);
        expect(node.elementKeys(4, 'system')).toEqual(['Supply air', 'Chilled water']);
        expect(node.elementKeys(4, 'globalId')).toEqual(['P1']);
        expect(node.elementKey(2, 'material')).toBe('Concrete');
    });

    it('is coloured by a Data Binding matching each element by every system it belongs to', () => {
        setDataSourceConfig([{ id: 'systems', name: 'Systems', transport: 'page', key: 'system' }]);
        const { node } = withGroups();
        const binding = new DataBindingNode('Binding');
        node.addChild(binding);
        Object.assign(binding, {
            source: 'systems', field: 'alarm', target: 'match', matchIn: 'elements', matchBy: 'system', property: 'color',
            mapping: { kind: 'map', entries: [{ match: 'true', value: [1, 0, 0] }] },
        });
        dataHub().push('Systems', [{ system: 'Chilled water', alarm: true }]);
        binding.applyNow();
        expect(node.elementColor(4)).toEqual([1, 0, 0]);
        expect(node.elementColor(5)).toBeNull();
        setDataSourceConfig([]);
    });
});

describe('a Data Binding\'s key coverage', () => {
    it('says how many of the source\'s keys reach an element, and which do not', () => {
        setDataSourceConfig([{ id: 'pumps', name: 'Pumps', transport: 'page', key: 'id' }]);
        const { node } = building();
        const binding = new DataBindingNode('Binding');
        node.addChild(binding);
        Object.assign(binding, { source: 'pumps', field: 'on', target: 'match', matchIn: 'elements', matchBy: 'globalId', property: 'visible', mapping: { kind: 'direct' } });
        expect(binding.matchCoverageText).toBe('No readings yet; 6 keys to match');
        dataHub().push('Pumps', [{ id: 'P1', on: true }, { id: 'P9', on: true }, { id: 'W1', on: false }]);
        binding.applyNow();
        expect(binding.matchCoverage()).toEqual({ keys: 3, matched: 2, unmatched: ['P9'], targets: 6, withoutReading: 4 });
        expect(binding.matchCoverageText).toBe("2 of 3 keys match; none for 'P9'");
        Object.assign(binding, { target: 'parent' });
        expect(binding.matchCoverage()).toBeNull();
        setDataSourceConfig([]);
    });
});
