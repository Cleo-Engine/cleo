import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Node } from '../src/core/scene/nodes/node';
import { Scene } from '../src/core/scene/scene';
import { DataBindingNode } from '../src/core/scene/nodes/dataBindingNode';
import { dataHub } from '../src/data/hub';
import { dataHubAccess, setDataSourceConfig } from '../src/core/data/dataConfig';
import { authoring } from '../src/core/eventBus';

// The Data Binding node (src/core/scene/nodes/dataBindingNode.ts): one field of a live source written into a property
// of its parent, a node it names, or every node matching a record's key, through a mapping.

let n = 0;
/** A source fed by hand (the `page` transport), fresh for each test. */
function freshSource(over: Record<string, unknown> = {}): string {
    const name = `Feed ${++n}`;
    setDataSourceConfig([{ id: `id-${n}`, name, transport: 'page', key: 'id', ...over }]);
    return name;
}

function binding(parent: Node, settings: Partial<DataBindingNode>): DataBindingNode {
    const b = new DataBindingNode('Binding');
    Object.assign(b, settings);
    parent.addChild(b);
    return b;
}

beforeEach(() => { authoring.enabled = false; DataBindingNode.previewInStudio = false; });
afterAll(() => setDataSourceConfig([]));

describe('a Data Binding', () => {
    it('writes a field into its parent through a range, only when a new reading arrives', () => {
        const source = freshSource();
        const scene = new Scene();
        const pump = new Node('Pump');
        pump.setVariable('level', 0, 'number');
        scene.addNode(pump);
        const b = binding(pump, { source, field: 'pct', property: 'variables.level.value', mapping: { kind: 'linear', inMin: 0, inMax: 100, outMin: 0, outMax: 1, clamp: true } });
        b.applyNow();
        expect(pump.getVariable('level')).toBe(0);
        dataHub().push(source, [{ id: 'p', pct: 25 }]);
        b.applyNow();
        expect(pump.getVariable('level')).toBe(0.25);
        // Changed by something else meanwhile: with no new reading, the binding leaves it.
        pump.setVariable('level', 9);
        b.applyNow();
        expect(pump.getVariable('level')).toBe(9);
    });

    it('writes the reading of the thing its key names', () => {
        const source = freshSource();
        const scene = new Scene();
        const lamp = new Node('Lamp');
        scene.addNode(lamp);
        const b = binding(lamp, { source, field: 'on', key: 'L2', property: 'visible', mapping: { kind: 'steps', steps: [{ at: 0, value: false }, { at: 1, value: true }] } });
        dataHub().push(source, [{ id: 'L1', on: 1 }, { id: 'L2', on: 0 }]);
        b.applyNow();
        expect(lamp.visible).toBe(false);
        dataHub().push(source, [{ id: 'L2', on: 1 }]);
        b.applyNow();
        expect(lamp.visible).toBe(true);
    });

    it('writes every matching node from its own record: by name under a node, by variable, in a group', () => {
        const source = freshSource();
        const scene = new Scene();
        const floor = new Node('Floor 2');
        scene.addNode(floor);
        const rooms = ['R201', 'R202', 'R203'].map(name => { const r = new Node(name); r.setVariable('temp', 0, 'number'); floor.addChild(r); return r; });
        binding(floor, { source, field: 'temp', target: 'match', property: 'variables.temp.value' });
        dataHub().push(source, [{ id: 'R201', temp: 19 }, { id: 'R203', temp: 23 }, { id: 'R999', temp: 40 }]);
        (floor.children.find(c => c instanceof DataBindingNode) as DataBindingNode).applyNow();
        expect(rooms.map(r => r.getVariable('temp'))).toEqual([19, 0, 23]);

        const tagged = new Node('Anything');
        tagged.setVariable('assetId', 'R202', 'string');
        tagged.setVariable('temp', 0, 'number');
        tagged.setGroups(['rooms']);
        scene.addNode(tagged);
        const byVar = binding(scene.root, { source, field: 'temp', target: 'match', matchIn: 'group', matchGroup: 'rooms', matchBy: 'variable', matchVariable: 'assetId', property: 'variables.temp.value' });
        dataHub().push(source, [{ id: 'R202', temp: 21 }]);
        byVar.applyNow();
        expect(tagged.getVariable('temp')).toBe(21);
    });

    it('writes a set value for a stale reading, when told to', () => {
        const source = freshSource({ staleAfter: 60 });
        const scene = new Scene();
        const sensor = new Node('S');
        sensor.setVariable('shown', 0, 'number');
        scene.addNode(sensor);
        const b = binding(sensor, { source, field: 'v', property: 'variables.shown.value', staleMode: 'value', staleValue: -1 });
        dataHub().push(source, [{ key: 'S', time: Date.now() - 120_000, values: { v: 5 } }]);
        b.applyNow();
        expect(sensor.getVariable('shown')).toBe(-1);
        dataHub().push(source, [{ key: 'S', time: Date.now(), values: { v: 5 } }]);
        b.applyNow();
        expect(sensor.getVariable('shown')).toBe(5);
    });

    it('eases toward a new value with smoothing', () => {
        const source = freshSource();
        const scene = new Scene();
        const gauge = new Node('Gauge');
        scene.addNode(gauge);
        const b = binding(gauge, { source, field: 'pos', property: 'position', smoothing: 1 });
        dataHub().push(source, [{ id: 'g', pos: [10, 0, 0] }]);
        b.applyNow(Math.LN2);
        expect(gauge.position[0]).toBeCloseTo(5, 4);
        b.applyNow(Math.LN2);
        expect(gauge.position[0]).toBeCloseTo(7.5, 4);
    });

    it('writes nothing while the scene is edited, unless Studio previews it', () => {
        const source = freshSource();
        const scene = new Scene();
        const pump = new Node('Pump');
        pump.setVariable('level', 0, 'number');
        scene.addNode(pump);
        const b = binding(pump, { source, field: 'v', property: 'variables.level.value' });
        dataHub().push(source, [{ id: 'p', v: 3 }]);
        authoring.enabled = true;
        b.update(0.016, 0);
        expect(pump.getVariable('level')).toBe(0);
        DataBindingNode.previewInStudio = true;
        b.update(0.016, 0);
        expect(pump.getVariable('level')).toBe(3);
    });

    it('round-trips its settings', async () => {
        const b = new DataBindingNode('B');
        Object.assign(b, { source: 'Feed', field: 'temp', target: 'match', matchIn: 'group', matchGroup: 'rooms', matchBy: 'variable', matchVariable: 'id', property: 'visible', smoothing: 0.5, staleMode: 'value', staleValue: [0.5, 0.5, 0.5] });
        b.mapping = { kind: 'gradient', inMin: 10, inMax: 30, gradient: { color: [{ t: 0, c: [0, 0, 1] }], alpha: [{ t: 0, a: 1 }] } };
        const json = await b.serialize();
        const copy = new DataBindingNode('C');
        DataBindingNode.readSettings(copy, json);
        for (const key of ['source', 'field', 'target', 'matchIn', 'matchGroup', 'matchBy', 'matchVariable', 'property', 'smoothing', 'staleMode', 'staleValue', 'mapping'] as const)
            expect(copy[key]).toEqual(b[key]);
    });

    it('lends the page the hub once the feature has made it', () => {
        dataHub();
        expect(dataHubAccess()).toBe(dataHub());
    });
});
