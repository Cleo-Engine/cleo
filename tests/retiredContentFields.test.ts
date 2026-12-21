import { afterEach, describe, expect, it, vi } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { ModelNode } from '../src/core/scene/nodes/modelNode';
import { PointCloudNode } from '../src/core/scene/nodes/pointCloudNode';
import { SplatNode } from '../src/core/scene/nodes/splatNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { Model } from '../src/graphics/model';
import { Material } from '../src/graphics/material';
import { Geometry } from '../src/core/geometry';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from './helpers/glb';

// The node URL fields milestone 5 retired (docs/design/engine-architecture-plan.md): a scene saved with them still
// opens, but the fields are ignored, never saved again, fetch nothing and make no Data Binding in their place.

const RETIRED = { contentSource: 'url', contentUrl: 'https://old.test/thing.glb', contentAuth: 'cookies', showWhileStreaming: true, contentUp: 'z', contentCentre: false };
const FIELDS = Object.keys(RETIRED);

afterEach(() => vi.unstubAllGlobals());

function opened() {
    setDevice(anything());
    const fetch = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const scene = new Scene();
    const base = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], variables: {} };
    const model = (new ModelNode('M', new Model(new Geometry(), Material.Default())) as any)._serializePayload().model;
    ModelNode.parse(scene.root, { ...base, id: 'm', name: 'Model', type: 'model', model, ...RETIRED });
    PointCloudNode.parse(scene.root, { ...base, id: 'p', name: 'Cloud', type: 'pointCloud', pointCloudId: 'site', ...RETIRED });
    SplatNode.parse(scene.root, { ...base, id: 's', name: 'Splats', type: 'splats', splatsId: 'room', ...RETIRED });
    const [m, p, s] = scene.root.children as [ModelNode, PointCloudNode, SplatNode];
    return { scene, fetch, m, p, s };
}

describe('the retired URL fields', () => {
    it('are ignored: each node shows its own asset, and nothing is fetched', async () => {
        const { fetch, m, p, s } = opened();
        expect(p.contentKey).toBe('site');
        expect(s.contentKey).toBe('room');
        expect(p.contentShown).toBe(false);
        for (const node of [m, p, s]) for (const field of FIELDS) expect(node).not.toHaveProperty(field);
        expect(m.boundParts).toHaveLength(0);
        await new Promise(r => setTimeout(r, 20));
        expect(fetch).not.toHaveBeenCalled();
    });

    it('are left out when the scene is saved again', () => {
        const { m, p, s } = opened();
        for (const node of [m, p, s]) {
            const json = JSON.stringify((node as any)._serializePayload());
            for (const field of FIELDS) expect(json).not.toContain(`"${field}"`);
            expect(json).not.toContain('old.test');
        }
    });

    it('make no Data Binding in their place', () => {
        const { scene } = opened();
        const bindings: DataBindingNode[] = [];
        const visit = (n: { children: readonly any[] }) => { for (const c of n.children) { if (c instanceof DataBindingNode) bindings.push(c); visit(c); } };
        visit(scene.root);
        expect(bindings).toHaveLength(0);
    });
});
