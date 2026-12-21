import { describe, expect, it } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { normalizeNodeJson, NODE_REVISION } from '../src/core/scene/normalizeNodeJson';
import { restrictFeatures } from '../src/core/features/registry';

function legacyScene() {
    return {
        scene: {
            id: 'root', name: 'root', type: 'node',
            children: [
                { id: 'start', name: 'Entry', type: 'playerSpawn', playerSpawn: { templateId: 'avatar' }, children: [] },
                {
                    id: 'door', name: 'Door', type: 'node', position: [1, 2, 3],
                    body: { mass: 0, shapes: [] }, trigger: { group: 4, shapes: [] }, children: [],
                },
                {
                    id: 'hall', name: 'Hall', type: 'occluder', occluder: { size: [8, 4, 6], enabled: false },
                    socketAttachment: { target: 'door', socket: 'hinge' }, children: [],
                },
                {
                    id: 'level', name: 'Level', type: 'dataBinding', source: 'Sensors', field: 'height',
                    target: 'node', targetId: 'door', property: 'variables.level.value', children: [],
                },
            ],
        },
        textures: [],
    };
}

describe('scene document compatibility', () => {
    it('normalizes each node once, with optional migrations only for installed features', () => {
        const platformer = { id: 'hero', type: 'characterBody2D', characterBody2D: { settings: {} }, children: [] };
        for (const raw of [...legacyScene().scene.children, platformer]) {
            const normalized = normalizeNodeJson(raw);
            expect(normalizeNodeJson(normalized)).toEqual(normalized);
            expect(normalizeNodeJson(normalized, NODE_REVISION)).toBe(normalized);
        }
        expect(normalizeNodeJson(platformer).children).toMatchObject([
            { type: 'controller', id: 'hero:player-controller', controlledId: 'hero' },
        ]);
        restrictFeatures([]);
        try { expect(normalizeNodeJson(platformer)).toBe(platformer); }
        finally { restrictFeatures(null); }
    });

    it('matches sliced loads and direct subtrees, preserves references and stabilizes on the first save', async () => {
        const source = legacyScene();
        const sync = new Scene(), sliced = new Scene(), direct = new Scene(), reloaded = new Scene();
        try {
            sync.parse(source, true);
            const ok = await sliced.parseSliced(source, true, { budgetMs: 0, nextSlice: async () => {} });
            expect(ok).toBe(true);
            for (const child of source.scene.children) parseNodeJson(direct.root, child);
            const canonical = await sync.serialize(true);
            expect(canonical.scene.children).toMatchObject([
                { id: 'start', type: 'startPoint', startPoint: { templateId: 'avatar' } },
                { id: 'door', type: 'collider', children: [{ id: 'door:trigger', type: 'trigger', sensor: { layer: 4 } }] },
                { id: 'hall', type: 'occlusionVolume', occlusionVolume: { size: [8, 4, 6], enabled: false },
                    socketAttachment: { target: 'door', socket: 'hinge' } },
                { id: 'level', type: 'dataBinding', targetId: 'door', property: 'variables.level.value' },
            ]);
            expect((await direct.serialize(true)).scene.children).toEqual(canonical.scene.children);
            expect(await sliced.serialize(true)).toEqual(canonical);
            reloaded.parse(JSON.parse(JSON.stringify(canonical)), true);
            expect(await reloaded.serialize(true)).toEqual(canonical);
            expect(source).toEqual(legacyScene());
        } finally { sync.dispose(); sliced.dispose(); direct.dispose(); reloaded.dispose(); }
    });

    it('respects feature restrictions when reading an optional binding', () => {
        restrictFeatures([]);
        const scene = new Scene();
        try {
            scene.parse(legacyScene(), true);
            expect(scene.getNodeById('level')?.constructor.name).toBe('Node');
            expect(scene.getNodeById('start')?.nodeType).toBe('startPoint');
        } finally { scene.dispose(); restrictFeatures(null); }
    });
});
