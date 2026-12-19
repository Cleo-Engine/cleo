import { describe, expect, it, beforeAll, afterEach, vi } from 'vitest';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Geometry } from '../src/core/geometry';
import { Material } from '../src/graphics/material';
import { Mesh } from '../src/graphics/mesh';
import { Model, parseGeometry, serializeGeometry } from '../src/graphics/model';
import { SharedGeometry, geometryContentKey } from '../src/graphics/sharedGeometry';
import { ShaderManager } from '../src/graphics/systems/shaderManager';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { Node } from '../src/core/scene/nodes/node';
import { adoptResidentMeshes } from '../src/core/scene/meshResidency';

// A scene that places an asset another live scene has (the one being played, one built ahead with
// App.preloadScene), at any transform, takes the same Geometry and the same uploaded mesh: nothing is read or
// uploaded again. Shared by key and counted, so the last model to let go frees it, and never before.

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

afterEach(() => {
    SharedGeometry.clear();
    vi.restoreAllMocks();
});

const cubeArrays = () => serializeGeometry(Geometry.Cube());

/** A static model's JSON drawing the cube, keyed `key`, with or without the arrays beside the key. */
const keyedJson = (key: string, inline = true) => {
    const json = new Model(Geometry.Cube(), Material.Basic({ color: [1, 1, 1] })).serialize();
    json.geometryKey = key;
    if (!inline) delete json.geometry;
    return json;
};

/** What every program in these tests interleaves: position, normal, uv. */
function stubShaders(): void {
    vi.spyOn(ShaderManager.Instance, 'getShader').mockReturnValue({
        attributes: [{ name: 'a_position' }, { name: 'a_normal' }, { name: 'a_texCoord' }],
    } as any);
}

describe('the shared geometry registry', () => {
    it('builds a provided geometry once, for the first model that takes it, and frees it with the last', () => {
        const hold = SharedGeometry.hold(['g1']);
        expect(hold.resident('g1')).toBe(false);
        let builds = 0;
        hold.provide('g1', () => { builds++; return parseGeometry(cubeArrays()); });
        expect(hold.resident('g1')).toBe(true);
        expect(builds).toBe(0);

        const a = SharedGeometry.acquire('g1');
        const b = SharedGeometry.acquire('g1');
        expect(a).not.toBeNull();
        expect(b).toBe(a);
        expect(builds).toBe(1);
        hold.release();

        SharedGeometry.release('g1');
        expect(SharedGeometry.has('g1')).toBe(true);
        SharedGeometry.release('g1');
        expect(SharedGeometry.has('g1')).toBe(false);
        expect(SharedGeometry.stats.geometries).toBe(0);
    });

    it('lets go of what a build provided but no model took (a node its save memory removed)', () => {
        const hold = SharedGeometry.hold(['gone']);
        hold.provide('gone', () => parseGeometry(cubeArrays()));
        hold.release();
        expect(SharedGeometry.has('gone')).toBe(false);
        expect(SharedGeometry.stats.geometries).toBe(0);
    });

    it('keeps a geometry a build counted on while its other users go', () => {
        const live = SharedGeometry.acquire('rock', () => parseGeometry(cubeArrays()))!;
        const hold = SharedGeometry.hold(['rock']);
        expect(hold.resident('rock')).toBe(true);
        // The scene that had it is disposed while the new one is still reading its other chunks.
        SharedGeometry.release('rock');
        expect(SharedGeometry.has('rock')).toBe(true);
        expect(SharedGeometry.acquire('rock')).toBe(live);
        hold.release();
        expect(SharedGeometry.has('rock')).toBe(true);
        SharedGeometry.release('rock');
        expect(SharedGeometry.has('rock')).toBe(false);
    });

    it('uploads one mesh per vertex layout and destroys it with the last model drawing it', () => {
        SharedGeometry.acquire('g', () => parseGeometry(cubeArrays()));
        let made = 0;
        const make = () => { made++; return new Mesh(); };
        const m1 = SharedGeometry.acquireMesh('g', 'position,normal,uv', make);
        const m2 = SharedGeometry.acquireMesh('g', 'position,normal,uv', make);
        const other = SharedGeometry.acquireMesh('g', 'position,uv', make);
        expect(m2).toBe(m1);
        expect(other).not.toBe(m1);
        expect(made).toBe(2);
        const destroyed = vi.spyOn(m1, 'dispose');
        SharedGeometry.releaseMesh('g', 'position,normal,uv');
        expect(destroyed).not.toHaveBeenCalled();
        SharedGeometry.releaseMesh('g', 'position,normal,uv');
        expect(destroyed).toHaveBeenCalledTimes(1);
        expect(SharedGeometry.hasMesh('g', 'position,normal,uv')).toBe(false);
        expect(SharedGeometry.hasMesh('g', 'position,uv')).toBe(true);
    });

    it('clears only what was made after a mark: Stop keeps what Studio\'s own scene still draws', () => {
        // An Element Model in Studio's scene shares each batch with its ghost by key, made before Play.
        SharedGeometry.acquire('element:batch', () => parseGeometry(cubeArrays()));
        const studioMesh = SharedGeometry.acquireMesh('element:batch', 'position,normal,uv', () => new Mesh());
        const kept = vi.spyOn(studioMesh, 'dispose');
        const mark = SharedGeometry.epoch;
        // What the play session made, and a script never let go of.
        SharedGeometry.acquire('play:rock', () => parseGeometry(cubeArrays()));
        const playMesh = SharedGeometry.acquireMesh('play:rock', 'position,normal,uv', () => new Mesh());
        const dropped = vi.spyOn(playMesh, 'dispose');

        SharedGeometry.clear(mark);
        expect(dropped).toHaveBeenCalledTimes(1);
        expect(SharedGeometry.has('play:rock')).toBe(false);
        expect(kept).not.toHaveBeenCalled();
        expect(SharedGeometry.has('element:batch')).toBe(true);
        expect(SharedGeometry.hasMesh('element:batch', 'position,normal,uv')).toBe(true);

        // With no mark, everything goes.
        SharedGeometry.clear();
        expect(kept).toHaveBeenCalledTimes(1);
        expect(SharedGeometry.stats.geometries).toBe(0);
    });

    it('keys equal content equally, whatever arrays carry it, and different content differently', () => {
        const a = cubeArrays();
        const b = cubeArrays();
        expect(geometryContentKey(a)).toBe(geometryContentKey(b));
        const plain = { ...a, positions: Array.from(a.positions) };
        expect(geometryContentKey(plain)).toBe(geometryContentKey(a));
        b.positions[0] += 0.001;
        expect(geometryContentKey(b)).not.toBe(geometryContentKey(a));
    });
});

describe('models sharing a geometry', () => {
    it('take one Geometry by key, and a model without a key keeps its own', () => {
        const a = Model.parse(keyedJson('cube'));
        const b = Model.parse(keyedJson('cube', false));
        expect(a.sharedGeometryKey).toBe('cube');
        expect(b.geometry).toBe(a.geometry);
        const own = Model.parse({ ...keyedJson('cube'), geometryKey: undefined });
        expect(own.sharedGeometryKey).toBeNull();
        expect(own.geometry).not.toBe(a.geometry);
        a.dispose();
        expect(SharedGeometry.has('cube')).toBe(true);
        b.dispose();
        b.dispose(); // twice is safe, and must not release a third time
        expect(SharedGeometry.has('cube')).toBe(false);
    });

    it('draws empty, rather than failing the scene, when the key is neither resident nor inline', () => {
        const model = Model.parse(keyedJson('missing', false));
        expect(model.sharedGeometryKey).toBeNull();
        expect(model.geometry.vertexCount).toBe(0);
    });

    it("uploads once: every model node placing it draws the first one's mesh, at its own transform", () => {
        stubShaders();
        const create = vi.spyOn(Mesh.prototype, 'create');
        const here = new ModelNode('Rock', Model.parse(keyedJson('rock')));
        const there = new ModelNode('Rock', Model.parse(keyedJson('rock', false)));
        there.setPosition([10, 0, -4]);
        here.initializeModel();
        there.initializeModel();
        expect(create).toHaveBeenCalledTimes(1);
        expect(there.model.mesh).toBe(here.model.mesh);
        expect(here.initialized && there.initialized).toBe(true);

        here.dispose();
        expect(SharedGeometry.hasMesh('rock', 'position,normal,uv')).toBe(true);
        there.dispose();
        expect(SharedGeometry.stats).toEqual({ geometries: 0, meshes: 0 });
    });

    it('carry over into the scene being entered: adoption binds the uploaded mesh before the old scene goes', () => {
        stubShaders();
        const leaving = new ModelNode('Crate', Model.parse(keyedJson('crate')));
        leaving.initializeModel();
        const create = vi.spyOn(Mesh.prototype, 'create');

        const root = new Node('root');
        const entering = new ModelNode('Crate', Model.parse(keyedJson('crate', false)));
        const fresh = new ModelNode('Barrel', Model.parse(keyedJson('barrel')));
        root.addChild(entering);
        root.addChild(fresh);
        expect(adoptResidentMeshes(root)).toBe(1);
        // The scene left is disposed only now.
        leaving.dispose();
        expect(entering.initialized).toBe(true);
        expect(fresh.initialized).toBe(false); // nobody had it: it uploads on its first frame
        expect(create).not.toHaveBeenCalled();
        expect(SharedGeometry.hasMesh('crate', 'position,normal,uv')).toBe(true);
    });

    it('a model given geometry of its own leaves the share without touching the others', () => {
        stubShaders();
        const a = new ModelNode('A', Model.parse(keyedJson('stone')));
        const b = new ModelNode('B', Model.parse(keyedJson('stone', false)));
        a.initializeModel();
        b.initializeModel();
        const shared = a.model.mesh;
        (b.model as Model).setGeometry(Geometry.Cube());
        expect((b.model as Model).sharedGeometryKey).toBeNull();
        expect(b.model.mesh).not.toBe(shared);
        expect(a.model.mesh).toBe(shared);
        expect(SharedGeometry.hasMesh('stone', 'position,normal,uv')).toBe(true);
    });
});
