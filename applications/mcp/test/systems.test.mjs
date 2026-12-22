// The systems map: it only names what exists (node types, asset kinds, docs sections, API), covers every optional
// feature of the engine, and finds the right system from the words a request uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SYSTEMS, SYSTEMS_DIGEST, answerSystems, cardText, matchSystems, systemsHint } from '../src/systems.mjs';
import { ALL_ADD_TYPES, ASSET_KINDS, UNOFFERED_EXAMPLES } from '../src/catalog.mjs';
import { EngineApi, indexDocs } from '../src/engineApi.mjs';
import { toolDefinitions } from '../src/tools.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const ids = (/** @type {string} */ need) => matchSystems(need).map(m => m.card.id);

test('a card names only node types, asset kinds and docs sections that exist', () => {
    const sections = new Set(indexDocs(root).map(s => s.id));
    assert.equal(new Set(SYSTEMS.map(c => c.id)).size, SYSTEMS.length);
    for (const c of SYSTEMS) {
        for (const n of c.nodes ?? []) assert.ok(ALL_ADD_TYPES.includes(n), `${c.id}: node ${n}`);
        for (const a of c.assets ?? []) assert.ok(ASSET_KINDS.includes(a), `${c.id}: asset ${a}`);
        for (const d of c.docs) assert.ok(d.includes('#') ? sections.has(d) : fs.existsSync(path.join(root, 'docs', d)), `${c.id}: docs ${d}`);
        assert.ok(cardText(c).length < 1800, `${c.id}: ${cardText(c).length} characters`);
    }
});

test('every API name on a card is the engine\'s', async () => {
    const api = new EngineApi({ engineRoot: root });
    for (const c of SYSTEMS) for (const name of c.api ?? []) {
        const { text } = await api.answer({ symbol: name });
        assert.match(text, new RegExp(`\\b${name.split('.').pop()}\\b`), `${c.id}: ${name}`);
        assert.doesNotMatch(text, /^No (symbol|member|export)|has no member|is not exported/i, `${c.id}: ${name}: ${text.slice(0, 200)}`);
    }
});

test('every optional feature of the engine has a card', () => {
    const source = fs.readFileSync(path.join(root, 'src/modules/catalog.ts'), 'utf8');
    const features = [...source.slice(source.indexOf('FEATURES: '), source.indexOf('FEATURE_PRESETS')).matchAll(/^\s+id: '(\w+)',/gm)].map(m => m[1]);
    assert.ok(features.length > 25);
    const said = new Set(SYSTEMS.flatMap(c => c.features ?? []));
    const missing = features.filter(f => !said.has(f));
    assert.deepEqual(missing, []);
});

test('a request finds its systems, by the words people use', () => {
    const pong = ids('a 3D pong game against a CPU with spark particles and camera shake when scoring');
    for (const id of ['ai', 'particles', 'camera']) assert.ok(pong.includes(id), `${id} in ${pong}`);
    for (const [need, id] of [
        ['cpu opponent', 'ai'], ['sparks on goal', 'particles'], ['screen shaking', 'camera'], ['chasing enemies', 'ai'], ['a cutscene at the start', 'sequencer'],
        ['footsteps', 'audio'], ['save progress', 'saves'], ['health bar', 'ui'], ['custom glsl shader', 'materials'], ['mqtt sensors', 'data'],
        ['a ball that bounces', 'physics'], ['online co-op', 'multiplayer'], ['racing cars', 'vehicles'], ['heavy rain', 'environment'],
    ]) assert.equal(ids(need)[0], id, `${need}: ${ids(need)}`);
    assert.deepEqual(ids('how long is a tick'), []);
});

test('engine_systems answers a list, one card, or the map', () => {
    const found = answerSystems({ need: ['cpu opponent', 'zebra stripes'] }).text;
    assert.match(found, /cpu opponent: ai/);
    assert.match(found, /zebra stripes: no engine system/);
    assert.match(found, /"controlSource":"ai"/);
    assert.match(answerSystems({ system: 'Particles' }).text, /Not by hand/);
    assert.throws(() => answerSystems({ system: 'zebra' }), /particles/);
    assert.equal(answerSystems({}).text, SYSTEMS_DIGEST);
    assert.ok(SYSTEMS_DIGEST.length < 2200);
});

test('the first editor_status of a session carries the map, engine_api leads with the system', async () => {
    const defs = toolDefinitions({ call: async () => ({ data: { connected: true } }) }, /** @type {any} */ ({ engineApi: { answer: async () => ({ text: 'hits' }) } }));
    assert.equal(defs[0].name, 'engine_systems');
    const tool = (/** @type {string} */ name) => /** @type {any} */ (defs.find(d => d.name === name));
    const said = (/** @type {any} */ r) => r.content.map((/** @type {any} */ c) => c.text).join('\n');
    assert.ok(said(await tool('editor_status').handler({})).includes(SYSTEMS_DIGEST));
    const second = said(await tool('editor_status').handler({}));
    assert.ok(!second.includes(SYSTEMS_DIGEST) && second.includes('engine_systems'));
    assert.match(said(await tool('engine_api').handler({ query: 'camera shake' })), /^Engine system: Camera rigs[\s\S]*hits$/);
    assert.equal(said(await tool('engine_api').handler({ symbol: 'Camera' })), 'hits');
    assert.equal(systemsHint('playAction'), '');
});

test('the example whose scripts do the engine\'s work is not offered', async () => {
    assert.deepEqual(UNOFFERED_EXAMPLES, ['flux']);
    const { text } = await new EngineApi({ engineRoot: root }).answer({ example: 'Bat paddle controller onThink' });
    assert.doesNotMatch(text, /flux/i);
});
