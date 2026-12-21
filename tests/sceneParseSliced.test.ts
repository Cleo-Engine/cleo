import { describe, it, expect, beforeAll, vi } from 'vitest';
import './helpers/features';
import { setGLContext } from '../src/graphics/rhi/webgl2/glContext';
import { WebGL2Device } from '../src/graphics/rhi/webgl2/webgl2Device';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { LandscapeNode } from '../src/core/scene/nodes/landscapeNode';
import { Terrain } from '../src/terrain/terrain';
import { deferParseWork, collectParseWork } from '../src/core/scene/parseWork';

// Scene.parseSliced builds a scene a few milliseconds a frame (App.preloadScene's builds run while another scene
// plays), and must build exactly the scene Scene.parse builds: the same nodes in the same order, a landscape's chunks
// filled from its heights, nothing left half done.

beforeAll(() => {
    let n = 0;
    const constants: Record<string, number> = {
        UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405, ARRAY_BUFFER: 0x8892,
        ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4, FLOAT: 0x1406, TRIANGLES: 0x0004,
    };
    const objects = new Set(['createVertexArray', 'createBuffer', 'createTexture', 'createFramebuffer']);
    const gl = new Proxy({}, {
        get: (_t, key: string) => (key in constants ? constants[key] : objects.has(key) ? () => ({ id: ++n }) : () => undefined),
    });
    setGLContext(gl as any);
    setDevice(new WebGL2Device(gl as unknown as WebGL2RenderingContext));
});

const node = (name: string, extra: any = {}, children: any[] = []) =>
    ({ id: name, name, type: 'node', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children, ...extra });

/** A scene of every shape the slicer treats differently: a big plain group (with a nested one), a small group, a collider subtree, a landscape. */
function sceneJson(): any {
    const terrain = new Terrain({ size: 64, resolution: 33, chunkQuads: 8 });
    const h = terrain.heights;
    for (let i = 0; i < h.length; i++) h[i] = Math.sin(i * 0.37) * 3 + (i % 33) * 0.1;
    const props = Array.from({ length: 30 }, (_, i) => node(`Prop ${i}`, { position: [i, 0, -i] }));
    const nested = node('Nested', {}, Array.from({ length: 26 }, (_, i) => node(`Leaf ${i}`)));
    return {
        id: 'root', name: 'root', type: 'node', children: [
            node('Props', {}, [...props, nested]),
            node('Small', {}, [node('A'), node('B')]),
            node('Walls', { type: 'collider', collider: { shapes: [] } }, [node('Wall Piece')]),
            { id: 'land', name: 'Landscape', type: 'landscape', position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], terrain: terrain.serialize() },
            node('After'),
        ],
    };
}

/** The tree as names in visit order, with each node's parent. */
function shape(scene: Scene): string[] {
    const out: string[] = [];
    const walk = (n: Node) => { out.push(`${n.parent?.name ?? '-'}/${n.name}`); for (const c of n.children) walk(c); };
    walk(scene.root);
    return out;
}

describe('Scene.parseSliced', () => {
    it('builds the scene parse builds, landscape chunks included, over several slices', async () => {
        const json = sceneJson();
        const whole = new Scene();
        whole.parse({ scene: structuredClone(json), textures: [] }, true);

        const sliced = new Scene();
        let slices = 0;
        const ok = await sliced.parseSliced({ scene: structuredClone(json), textures: [] }, true, {
            budgetMs: 0, nextSlice: async () => { slices++; },
        });
        expect(ok).toBe(true);
        expect(slices).toBeGreaterThan(10);
        expect(shape(sliced)).toEqual(shape(whole));
        expect(JSON.stringify(await sliced.serialize(true))).toBe(JSON.stringify(await whole.serialize(true)));

        const landA = whole.root.children.find(n => n.name === 'Landscape') as LandscapeNode;
        const landB = sliced.root.children.find(n => n.name === 'Landscape') as LandscapeNode;
        expect(landB.terrain.chunks.length).toBe(landA.terrain.chunks.length);
        for (let i = 0; i < landA.terrain.chunks.length; i++) {
            const a = landA.terrain.chunks[i], b = landB.terrain.chunks[i];
            expect(Array.from(b.model.geometry.positions)).toEqual(Array.from(a.model.geometry.positions));
            expect(Array.from(b.model.geometry.normals)).toEqual(Array.from(a.model.geometry.normals));
            expect(b.model.geometry.indices.length).toBeGreaterThan(0);
            expect([b.minY, b.maxY]).toEqual([a.minY, a.maxY]);
        }
        // Built once from the heights: nothing left for the first frames to upload again.
        expect(landB.terrain.chunks.every(c => !c.dirty)).toBe(true);
    });

    it('builds each landscape chunk straight from the heights: positions on the grid, normals from central differences', () => {
        const json = sceneJson();
        const scene = new Scene();
        scene.parse({ scene: json, textures: [] }, true);
        const terrain = (scene.root.children.find(n => n.name === 'Landscape') as LandscapeNode).terrain;
        const R = terrain.resolution, e = terrain.elementSize, half = terrain.size / 2, h = terrain.heights;
        const f = Math.fround;
        for (const chunk of terrain.chunks) {
            const p = chunk.model.geometry.positions, nrm = chunk.model.geometry.normals;
            let v = 0;
            for (let r = chunk.r0; r <= chunk.r1; r++) {
                for (let c = chunk.c0; c <= chunk.c1; c++, v++) {
                    expect([p[v * 3], p[v * 3 + 1], p[v * 3 + 2]]).toEqual([f(-half + c * e), f(h[r * R + c]), f(-half + r * e)]);
                    const cl = Math.max(0, c - 1), cr = Math.min(R - 1, c + 1), rd = Math.max(0, r - 1), ru = Math.min(R - 1, r + 1);
                    const nx = -(h[r * R + cr] - h[r * R + cl]) / ((cr - cl) * e), nz = -(h[ru * R + c] - h[rd * R + c]) / ((ru - rd) * e);
                    const len = Math.hypot(nx, 1, nz);
                    expect([nrm[v * 3], nrm[v * 3 + 1], nrm[v * 3 + 2]]).toEqual([f(nx / len), f(1 / len), f(nz / len)]);
                }
            }
        }
    });

    it('frees the provisional terrain once, even before the next slice resumes', async () => {
        const scene = new Scene(), abort = new AbortController();
        const land = sceneJson().children.find((child: any) => child.type === 'landscape');
        const dispose = vi.spyOn(Terrain.prototype, 'dispose');
        try {
            let slices = 0;
            const ok = await scene.parseSliced({ scene: node('root', {}, [land, node('after')]), textures: [] }, true, {
                budgetMs: 0, signal: abort.signal, nextSlice: async () => {
                    if (++slices === 2) {
                        abort.abort();
                        expect(dispose).toHaveBeenCalledOnce();
                    }
                },
            });
            expect(ok).toBe(false);
            expect(await scene.parseSliced({ scene: node('root'), textures: [] }, true, { signal: abort.signal })).toBe(false);
            scene.dispose();
            expect(dispose).toHaveBeenCalledOnce();
        } finally { dispose.mockRestore(); }
    });

    it('stops when aborted, saying so', async () => {
        const abort = new AbortController();
        const scene = new Scene();
        let slices = 0;
        const ok = await scene.parseSliced({ scene: sceneJson(), textures: [] }, true, {
            budgetMs: 0, signal: abort.signal, nextSlice: async () => { if (++slices === 3) abort.abort(); },
        });
        expect(ok).toBe(false);
        scene.dispose();
    });
});

describe('parse work', () => {
    it('runs at once outside a parse, and waits for the tree inside one', () => {
        const ran: string[] = [];
        deferParseWork(() => ran.push('now'));
        expect(ran).toEqual(['now']);
        const jobs: (() => void)[] = [];
        collectParseWork(jobs, () => deferParseWork(() => ran.push('later')));
        expect(ran).toEqual(['now']);
        // Nested collection belongs to the inner parse only.
        const outer: (() => void)[] = [];
        collectParseWork(outer, () => {
            const inner: (() => void)[] = [];
            collectParseWork(inner, () => deferParseWork(() => ran.push('inner')));
            deferParseWork(() => ran.push('outer'));
            expect(inner.length).toBe(1);
        });
        expect(outer.length).toBe(1);
        for (const job of jobs) job();
        expect(ran).toEqual(['now', 'later']);
    });
});
