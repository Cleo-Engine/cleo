import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { ElementModelNode } from '../src/core/scene/nodes/elementModelNode';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { DataHub, dataHub } from '../src/data/hub';
import { setDataSourceConfig } from '../src/core/data/dataConfig';
import { setDevice } from '../src/graphics/rhi/deviceHandle';
import { anything } from './helpers/glb';
import { syntheticBuilding, syntheticElementData } from './helpers/syntheticBuilding';

// Live element data at scale: the hub remembers which things each version changed, a Data Binding matching many
// elements writes only those whose readings arrived, and a binding can write an element's live properties.

beforeAll(() => setDevice(anything()));
afterEach(() => setDataSourceConfig([]));

function twin(count = 500) {
    const scene = new Scene();
    const node = new ElementModelNode('Twin');
    node.setElementData(syntheticElementData(syntheticBuilding(count, 3)));
    scene.root.addChild(node);
    const binding = new DataBindingNode('Temperatures');
    node.addChild(binding);
    Object.assign(binding, {
        source: 'twin', field: 'temp', target: 'match', matchIn: 'elements', matchBy: 'globalId', property: 'color',
        mapping: { kind: 'linear', inMin: 0, inMax: 1, outMin: [0, 0, 0], outMax: [1, 1, 1], clamp: true },
    });
    setDataSourceConfig([{ id: 'twin', name: 'Twin', transport: 'page', key: 'id' }]);
    return { scene, node, binding, ids: node.elements.globalIds };
}

describe('the hub\'s change log', () => {
    it('says which keys changed since a version, and when it no longer knows', () => {
        const hub = new DataHub();
        hub.configure([{ id: 's', name: 'S', transport: 'page', key: 'id' }]);
        hub.push('S', [{ id: 'a', v: 1 }, { id: 'b', v: 1 }]);
        hub.push('S', [{ id: 'c', v: 1 }]);
        hub.push('S', [{ id: 'a', v: 2 }]);
        expect([...hub.changedKeys('S', 0)!].sort()).toEqual(['a', 'b', 'c']);
        expect([...hub.changedKeys('S', 1)!].sort()).toEqual(['a', 'c']);
        expect([...hub.changedKeys('S', 3)!]).toEqual([]);
        expect(hub.changedKeys('nope', 0)).toBeNull();
        for (let i = 0; i < 300; i++) hub.push('S', [{ id: 'x', v: i }]);
        // Past what it keeps: the reader goes through everything.
        expect(hub.changedKeys('S', 1)).toBeNull();
        expect([...hub.changedKeys('S', hub.state('S')!.version - 2)!]).toEqual(['x']);
        hub.dispose();
    });
});

describe('a Data Binding matching many elements', () => {
    it('writes only the elements whose readings arrived', () => {
        const { node, binding, ids } = twin();
        dataHub().push('Twin', ids.map((id, i) => ({ id, temp: (i % 10) / 10 })));
        const looks = vi.spyOn(node, 'setElementLook');
        binding.applyNow(1 / 60);
        expect(looks).toHaveBeenCalledTimes(ids.length);
        looks.mockClear();
        dataHub().push('Twin', [{ id: ids[7], temp: 0.95 }, { id: ids[300], temp: 0.05 }, { id: 'not an element', temp: 1 }]);
        binding.applyNow(1 / 60);
        expect(looks.mock.calls.map(c => c[0]).sort((a, b) => a - b)).toEqual([7, 300]);
        expect(node.elementColor(7)).toEqual([0.95, 0.95, 0.95]);
        // Nothing new: nothing written.
        looks.mockClear();
        binding.applyNow(1 / 60);
        expect(looks).not.toHaveBeenCalled();
    });

    it('writes everything again after a refresh, or when the hub no longer remembers', () => {
        const { node, binding, ids } = twin(50);
        dataHub().push('Twin', ids.map(id => ({ id, temp: 0.5 })));
        binding.applyNow(0);
        node.clearLooks();
        binding.refresh();
        binding.applyNow(0);
        expect(node.elementColor(10)).toEqual([0.5, 0.5, 0.5]);
        // Three hundred messages unseen: past the log, so every element is looked at (each written only if it changed).
        for (let i = 0; i < 300; i++) dataHub().push('Twin', [{ id: ids[i % 50], temp: 0.25 }]);
        node.clearLooks();
        binding.refresh();
        binding.applyNow(0);
        expect(ids.every((_, i) => node.elementColor(i)?.[0] === 0.25)).toBe(true);
    });

    it('matches again when the model takes new elements, and not every second', () => {
        const { node, binding, ids } = twin(40);
        const keys = vi.spyOn(node, 'elementKey');
        dataHub().push('Twin', [{ id: ids[0], temp: 1 }]);
        binding.applyNow(0);
        expect(keys).toHaveBeenCalledTimes(40);
        for (let i = 0; i < 5; i++) binding.applyNow(1);
        expect(keys).toHaveBeenCalledTimes(40);
        node.setElementData(syntheticElementData(syntheticBuilding(60, 3)));
        binding.applyNow(0);
        expect(keys).toHaveBeenCalledTimes(100);
    });

    it('writes an element\'s live property, read like its own', () => {
        const { node, binding, ids } = twin(30);
        Object.assign(binding, { field: 'status', property: 'properties.Work.Status', mapping: { kind: 'direct' } });
        dataHub().push('Twin', [{ id: ids[4], status: 'open' }]);
        binding.applyNow(0);
        expect(node.elementProperty(4, 'Work.Status')).toBe('open');
        expect(node.elementProperty(4, 'Status')).toBe('open');
        expect(node.elementProperties(4)).toMatchObject({ Work: { Status: 'open' }, Pset_Common: { Tag: expect.any(String) } });
        // Live over its own, never saved.
        node.setElementProperty(4, 'Pset_Common.Zone', 'Z-live');
        expect(node.elementProperty(4, 'Pset_Common.Zone')).toBe('Z-live');
        expect(JSON.stringify(node.serialize())).not.toContain('Z-live');
        node.setElementProperty(4, 'Pset_Common.Zone', null);
        expect(node.elementProperty(4, 'Pset_Common.Zone')).not.toBe('Z-live');
        node.clearLiveProperties();
        expect(node.liveProperties(4)).toBeNull();
        expect(node.setElementProperty(4, 'Bad', [1, 2] as any)).toBe(false);
    });
});

describe('a Data Binding writing its parent', () => {
    it('writes nothing in a frame with no new reading', () => {
        const scene = new Scene();
        const lamp = new Node('Lamp');
        scene.root.addChild(lamp);
        const binding = new DataBindingNode('On');
        lamp.addChild(binding);
        Object.assign(binding, { source: 'twin', field: 'on', property: 'visible' });
        setDataSourceConfig([{ id: 'twin', name: 'Twin', transport: 'page', key: 'id' }]);
        dataHub().push('Twin', [{ id: 'x', on: false }]);
        binding.applyNow(0);
        expect(lamp.visible).toBe(false);
        lamp.visible = true;
        binding.applyNow(0);
        expect(lamp.visible).toBe(true);
        dataHub().push('Twin', [{ id: 'x', on: false }]);
        binding.applyNow(0);
        // The same value as last written: not written again.
        expect(lamp.visible).toBe(true);
    });
});
