import { describe, expect, it } from 'vitest';
import { coerceField, parseColor, parseCsv, parseDataSourceDef, readPath, readRecords, type DataSourceDef } from '../src/data/source';
import { applyMapping, formatText, parseMapping, sameValue, smoothToward } from '../src/data/mapping';
import { MqttReader, encodeConnect, encodePuback, encodeSubscribe, topicMatches } from '../src/data/mqtt';

// Live data's pure parts (src/data): a source's settings, how a message becomes records, how a reading becomes what a
// binding writes, and the MQTT packets a broker link speaks.

const source = (over: Record<string, unknown> = {}): DataSourceDef => parseDataSourceDef({ id: 's1', name: 'Sensors', ...over })!;

describe('a source\'s settings', () => {
    it('needs an id and a name, and defaults the rest', () => {
        expect(parseDataSourceDef({ id: 'x' })).toBeNull();
        expect(parseDataSourceDef(null)).toBeNull();
        const d = source();
        expect(d.transport).toBe('websocket');
        expect(d.format).toBe('json');
        expect(d.auth).toBe('none');
        expect(d.tokenParam).toBe('access_token');
        expect(d.pollSeconds).toBe(5);
        expect(d.fields).toEqual([]);
    });

    it('keeps only readable fields, topics and recorded messages', () => {
        const d = source({
            transport: 'mqtt', topics: ['plant/+/temp', '', 3], pollSeconds: 0.01,
            fields: [{ name: 'temp', type: 'number', unit: '°C' }, { name: '' }, { name: 'state', type: 'weird' }],
            recording: [{ t: 1, payload: '{}' }, { t: 'x' }, { t: -2, payload: 'a', topic: 'a/b' }],
        });
        expect(d.topics).toEqual(['plant/+/temp']);
        expect(d.pollSeconds).toBe(0.25);
        expect(d.fields).toEqual([{ name: 'temp', path: '', type: 'number', unit: '°C' }, { name: 'state', path: '', type: 'number' }]);
        expect(d.recording).toEqual([{ t: 1, payload: '{}' }, { t: 0, payload: 'a', topic: 'a/b' }]);
    });
});

describe('reading messages', () => {
    it('follows dotted paths and indexes', () => {
        const v = { a: { b: [10, { c: 'x' }] } };
        expect(readPath(v, 'a.b[1].c')).toBe('x');
        expect(readPath(v, 'a.b.0')).toBe(10);
        expect(readPath(v, 'a.z.q')).toBeUndefined();
        expect(readPath(v, '')).toBe(v);
    });

    it('reads CSV with quoted cells', () => {
        expect(parseCsv('id,label,temp\r\np1,"Pump, north",61.5\np2,"say ""hi""",48\n')).toEqual([
            { id: 'p1', label: 'Pump, north', temp: '61.5' },
            { id: 'p2', label: 'say "hi"', temp: '48' },
        ]);
        expect(parseCsv('only,a,header')).toEqual([]);
    });

    it('turns a JSON message into records by key, time and fields', () => {
        const d = source({
            records: 'sensors', key: 'id', time: 'at',
            fields: [{ name: 'temp', path: 'readings.temp', type: 'number' }, { name: 'on', type: 'boolean' }],
        });
        const msg = JSON.stringify({ sensors: [
            { id: 'p3', at: '2026-12-16T09:30:00Z', readings: { temp: '61.5' }, on: 'yes' },
            { id: 'p4', at: 1765877400, readings: { temp: 48 }, on: 0 },
            { at: 0, readings: { temp: 1 } },
        ] });
        const records = readRecords(d, msg, { receivedAt: 5 });
        expect(records).toEqual([
            { key: 'p3', time: Date.parse('2026-12-16T09:30:00Z'), values: { temp: 61.5, on: true } },
            { key: 'p4', time: 1765877400 * 1000, values: { temp: 48, on: false } },
        ]);
    });

    it('takes every plain value when no fields are listed, and the arrival time when no time is', () => {
        const d = source({ key: 'id' });
        expect(readRecords(d, { id: 7, temp: 3, label: 'x', nested: { a: 1 }, vec: [1, 2, 3] }, { receivedAt: 99 })).toEqual([
            { key: '7', time: 99, values: { id: 7, temp: 3, label: 'x', vec: [1, 2, 3] } },
        ]);
    });

    it('keys an MQTT record by its topic, and reads a bare value as `value`', () => {
        const d = source({ key: '$topic', fields: [{ name: 'value', type: 'number' }] });
        const bytes = new TextEncoder().encode('21.5');
        expect(readRecords(d, bytes, { topic: 'plant/p3/temp', receivedAt: 1 })).toEqual([{ key: 'plant/p3/temp', time: 1, values: { value: 21.5 } }]);
    });

    it('reads CSV messages, and nothing from what it cannot parse', () => {
        const d = source({ format: 'csv', key: 'id', fields: [{ name: 'temp', type: 'number' }] });
        expect(readRecords(d, 'id,temp\na,1\nb,x', { receivedAt: 1 })).toEqual([{ key: 'a', time: 1, values: { temp: 1 } }, { key: 'b', time: 1, values: {} }]);
        expect(readRecords(source(), '{not json')).toEqual([]);
    });

    it('reads values as their field\'s type', () => {
        expect(coerceField(' 4 ', 'number')).toBe(4);
        expect(coerceField('', 'number')).toBeUndefined();
        expect(coerceField('off', 'boolean')).toBe(false);
        expect(coerceField({ x: 1, y: 2, z: 3 }, 'vec3')).toEqual([1, 2, 3]);
        expect(coerceField({ a: 1 }, 'string')).toBe('{"a":1}');
        expect(parseColor('#ff8000')).toEqual([1, 128 / 255, 0]);
        expect(parseColor('#f80')).toEqual([1, 136 / 255, 0]);
        expect(parseColor([255, 0, 0])).toEqual([1, 0, 0]);
        expect(parseColor([0.5, 0.5, 0.5])).toEqual([0.5, 0.5, 0.5]);
        expect(coerceField('nope', 'color')).toBeUndefined();
    });
});

describe('mappings', () => {
    it('passes a reading through, or scales it from a range to another', () => {
        expect(applyMapping(parseMapping(undefined), 5)).toBe(5);
        const range = parseMapping({ kind: 'linear', inMin: 0, inMax: 100, outMin: 0, outMax: 2 });
        expect(applyMapping(range, 50)).toBe(1);
        expect(applyMapping(range, 150)).toBe(2);
        expect(applyMapping({ ...range, clamp: false } as any, 150)).toBe(3);
        expect(applyMapping(range, 'warm')).toBeUndefined();
        const vec = parseMapping({ kind: 'linear', inMin: 0, inMax: 1, outMin: [0, 0, 0], outMax: [2, 4, 6] });
        expect(applyMapping(vec, 0.5)).toEqual([1, 2, 3]);
    });

    it('colours a reading off a gradient', () => {
        const g = parseMapping({ kind: 'gradient', inMin: 0, inMax: 10, gradient: { color: [{ t: 0, c: [0, 0, 1] }, { t: 1, c: [1, 0, 0] }], alpha: [{ t: 0, a: 1 }] } });
        expect(applyMapping(g, 5)).toEqual([0.5, 0, 0.5, 1]);
        expect(applyMapping(g, -3)).toEqual([0, 0, 1, 1]);
        const fallback = parseMapping({ kind: 'gradient' });
        expect((applyMapping(fallback, 1) as number[])[0]).toBeCloseTo(1);
    });

    it('steps by thresholds and looks text up', () => {
        const steps = parseMapping({ kind: 'steps', steps: [{ at: 80, value: 'hot' }, { at: 0, value: 'ok' }, { at: 50, value: 'warm' }] });
        expect(applyMapping(steps, -5)).toBe('ok');
        expect(applyMapping(steps, 60)).toBe('warm');
        expect(applyMapping(steps, 80)).toBe('hot');
        const lookup = parseMapping({ kind: 'map', entries: [{ match: 'running', value: [0, 1, 0] }], otherwise: [0.5, 0.5, 0.5] });
        expect(applyMapping(lookup, 'running')).toEqual([0, 1, 0]);
        expect(applyMapping(lookup, 'idle')).toEqual([0.5, 0.5, 0.5]);
    });

    it('writes text from a template', () => {
        expect(formatText('{value:1} {unit}', 61.456, '°C')).toBe('61.5 °C');
        expect(formatText('{value}', [1, 2.5, 3])).toBe('1, 2.5, 3');
        expect(applyMapping(parseMapping({ kind: 'text', format: 'T={value:0}' }), '7.6')).toBe('T=8');
    });

    it('eases numbers and colours toward a new value, and jumps what cannot ease', () => {
        expect(smoothToward(0, 10, 0, 0.1)).toBe(10);
        const half = smoothToward(0, 10, 1, Math.LN2) as number;
        expect(half).toBeCloseTo(5, 5);
        expect(smoothToward([0, 0, 0], [1, 1, 1], 1, Math.LN2)).toEqual([0.5, 0.5, 0.5].map(x => expect.closeTo(x, 5)));
        expect(smoothToward('a', 'b', 1, 0.1)).toBe('b');
        expect(sameValue([1, 2], new Float32Array([1, 2]))).toBe(true);
        expect(sameValue(1, 1.1)).toBe(false);
    });
});

describe('MQTT packets', () => {
    it('connects with a user name and token, and subscribes', () => {
        const c = encodeConnect({ clientId: 'cleo-1', username: 'u', password: 'p', keepAlive: 30 });
        expect(c[0]).toBe(0x10);
        expect(Array.from(c.subarray(2, 10))).toEqual([0, 4, 77, 81, 84, 84, 4, 0xc2]);
        const s = encodeSubscribe(1, ['a/b']);
        expect(Array.from(s)).toEqual([0x82, 8, 0, 1, 0, 3, 97, 47, 98, 1]);
        expect(Array.from(encodePuback(258))).toEqual([0x40, 2, 1, 2]);
    });

    it('splits a stream into packets, a packet split across messages included', () => {
        const topic = new TextEncoder().encode('t/1');
        const payload = new TextEncoder().encode('{"v":1}');
        const body = [0, topic.length, ...topic, 0, 7, ...payload];
        const publish = new Uint8Array([0x32, body.length, ...body]); // QoS 1
        const connack = new Uint8Array([0x20, 2, 0, 0]);
        const r = new MqttReader();
        const all = new Uint8Array([...connack, ...publish]);
        expect(r.push(all.subarray(0, 6))).toEqual([{ kind: 'connack', returnCode: 0 }]);
        const got = r.push(all.subarray(6));
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ kind: 'publish', topic: 't/1', qos: 1, packetId: 7 });
        expect(new TextDecoder().decode((got[0] as any).payload)).toBe('{"v":1}');
    });

    it('matches topics against subscriptions with wildcards', () => {
        expect(topicMatches('plant/+/temp', 'plant/p3/temp')).toBe(true);
        expect(topicMatches('plant/+/temp', 'plant/p3/level')).toBe(false);
        expect(topicMatches('plant/#', 'plant/p3/temp')).toBe(true);
        expect(topicMatches('plant/p3', 'plant/p3/temp')).toBe(false);
    });
});
