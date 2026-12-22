// The tool catalog's cost and shape. Every tool loads with every Claude Code session (no tool-search turn
// before its first use), so the descriptions and schemas are paid for on every request: kept in budget.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { runLengthSeconds, toToolResult, toolDefinitions, withApiHints } from '../src/tools.mjs';
import { ALL_ADD_TYPES, ASSET_KINDS, TYPES_2D, addTypesText } from '../src/catalog.mjs';

const defs = toolDefinitions({ call: async () => ({}) });
const schema = (/** @type {any} */ d) => z.strictObject(d.config.inputSchema);
const size = (/** @type {any} */ d) => d.config.description.length + JSON.stringify(z.toJSONSchema(schema(d))).length;
const tool = (/** @type {string} */ name) => /** @type {any} */ (defs.find(d => d.name === name));

test('every tool loads up front, and execute_js asks for no per-call approval', () => {
    for (const d of defs) assert.equal(d.config._meta?.['anthropic/alwaysLoad'], true, d.name);
    assert.equal(tool('execute_js').config._meta?.['anthropic/requiresUserInteraction'], undefined);
    assert.equal(tool('execute_js').config.annotations.destructiveHint, true);
});

test('the whole catalog stays within budget', () => {
    const total = defs.reduce((n, d) => n + size(d), 0);
    // Raised with the UI tools: ui (27,000) and the UI presets and nodes in scene_edit's type list (28,000).
    // scene_edit's own raised again (7,700 -> 8,000) with the 23 primitive and complex geometries in its type list.
    // 0.8 (asset_read/asset_write, project, asset_import, world_edit, folders, batches): 37,500, with scene_edit's
    // type list cut to a brief one so that it shrinks.
    // asset_search (the asset-source addons, ~1,000 with asset_import's source fields): 39,500.
    // 0.11 (engine_api docs search and batches, capture camera/compare/pane each/window, editor_status brief): 40,500.
    // 0.14 (volume scans: asset_import's `volume`, the volumeScan type): 41,000.
    // Videos (asset_import's video files and their captions, the video asset kind): 41,200.
    // 0.15 (engine_systems; material_write's custom shaders; presets in scene_edit and asset_write; bone masks, the water
    // bake, six more project sections): 42,900.
    // Listeners, lines, trails, 2D shapes and the wide camera in scene_edit's type list: 43,100.
    // A camera's ready-made screen effects and where a pass runs, in material_write's shader: 43,200.
    assert.ok(total < 43_200, `catalog: ${total} characters`);
    // And again (8,000 -> 8,100) with the point cloud and Gaussian splats nodes in it.
    // 0.15: `preset`.
    // Again (8,400 -> 8,500) with listeners, lines, trails, 2D shapes and the wide camera.
    assert.ok(size(tool('scene_edit')) < 8_500, `scene_edit: ${size(tool('scene_edit'))} characters`);
    // Claude Code cuts up-front descriptions at 4,096 characters.
    for (const d of defs) assert.ok(d.config.description.length < 4096, d.name);
});

test('scene_edit takes every op Studio runs, with create taking the update fields', () => {
    const op = schema(tool('scene_edit')).shape.ops.element;
    assert.deepEqual(op.shape.op.options, ['create', 'update', 'delete', 'move', 'attachScript', 'detachScript', 'select', 'makeTemplate', 'unpack', 'revertOverrides', 'makeVariant']);
    const parsed = schema(tool('scene_edit')).parse({
        ops: [{ op: 'create', type: 'cube', as: '$c', material: { type: 'cel', baseColor: [1, 0, 0], textures: { base: 'Bricks' } }, script: 'Spin', scriptFields: { speed: 2 } }],
        capture: { focus: '$c', views: 'quad' },
    });
    assert.equal(parsed.ops[0].material.baseColor[0], 1);
    assert.ok(schema(tool('scene_edit')).safeParse({ ops: [{ op: 'update', node: '@selected', material: 'Red', assets: { tileset: 'Hero' } }], capture: true }).success);
    assert.ok(schema(tool('scene_edit')).safeParse({ ops: [{ op: 'update', node: 'Map', layers: [{ layer: 'Ground', lit: true }, { add: 'Detail', tileset: 'Ruins' }] }] }).success);
});

test('an op passes unknown fields through, so Studio names them; every other input is strict', () => {
    const edit = schema(tool('scene_edit'));
    // The SDK hands the handler the PARSED arguments: a plain object would drop `body` without a word.
    const parsed = edit.parse({ ops: [{ op: 'create', type: 'cube', body: { mass: 1 } }] });
    assert.deepEqual(parsed.ops[0].body, { mass: 1 });
    assert.equal(edit.safeParse({ ops: [{ op: 'select', node: 'A' }], atomc: false }).success, false);
    assert.equal(schema(tool('scene_tree')).safeParse({ deepth: 2 }).success, false);
    assert.equal(edit.safeParse({ ops: [{ op: 'create', type: 'cube', material: { colour: [1, 0, 0] } }] }).success, false);
    assert.equal(schema(tool('view_capture')).safeParse({ focus: 'A', views: [{ yaw: 0 }, { yaw: 90 }, { yaw: 180 }, { yaw: 270 }, { yaw: 45 }] }).success, false);
});

test('play_control takes input and watch, and its timeout covers the input', () => {
    const play = schema(tool('play_control'));
    const args = { action: 'play', input: [{ at: 0.2, key: 'KeyW', hold: 3 }, { at: 1, action: 'Jump' }, { at: 1, mouse: 'left', move: [40, 0] }, { at: 2, cursor: [640, 360], to: [700, 400], mouse: 'left' }], watch: ['/Player', { node: 'Enemy', props: ['health'] }], stopAfter: true };
    assert.ok(play.safeParse(args).success);
    assert.equal(play.safeParse({ action: 'play', input: [{ at: 0, keys: 'W' }] }).success, false);
    assert.ok(runLengthSeconds(args) >= 3.5);
    assert.equal(runLengthSeconds({ action: 'run' }), 1.5);
});

test('ui reads, presses and navigates, with steps named rather than keys', () => {
    const ui = schema(tool('ui'));
    assert.ok(ui.safeParse({ action: 'tree', root: '/Pause Menu' }).success);
    assert.ok(ui.safeParse({ action: 'press', node: '/Pause Menu/Volume', value: 0.5 }).success);
    assert.ok(ui.safeParse({ action: 'press', node: 'Name', value: 'Ada', submit: true }).success);
    assert.ok(ui.safeParse({ action: 'navigate', steps: ['down', 'down', 'submit'] }).success);
    assert.equal(ui.safeParse({ action: 'navigate', steps: ['ArrowDown'] }).success, false);
    assert.equal(ui.safeParse({ action: 'click', node: 'Play' }).success, false);
});

test('the catalog module lists every add type once, grouped, with the 2D ones among them', () => {
    assert.equal(new Set(ALL_ADD_TYPES).size, ALL_ADD_TYPES.length);
    for (const t of TYPES_2D) assert.ok(ALL_ADD_TYPES.includes(t), t);
    for (const t of ['camera2D', 'room2D', 'parallaxLayer', 'characterBody2D', 'areaLight', 'giVolume', 'sequence']) assert.ok(addTypesText().includes(t), t);
    assert.deepEqual(schema(tool('asset_list')).shape.kind.unwrap().options, ASSET_KINDS);
});

test('engine_api answers in-process, with no editor behind it', async () => {
    const calls = [];
    const local = toolDefinitions({ call: async (m) => { calls.push(m); return {}; } }).find(d => d.name === 'engine_api');
    const res = await local.handler({ query: 'x', symbol: 'y' });
    assert.equal(res.isError, true);
    assert.match(res.content[0].text, /exactly one of/);
    assert.deepEqual(calls, [], 'nothing was relayed to Studio');
});

test('a relayed call carries the request\'s abort signal to the bridge', async () => {
    /** @type {any[]} */
    const seen = [];
    const relayed = toolDefinitions({ call: async (_m, _p, opts) => { seen.push(opts); return { text: 'ok' }; } }).find(d => d.name === 'scene_tree');
    const ac = new AbortController();
    await relayed.handler({}, { mcpReq: { signal: ac.signal } });
    assert.equal(seen[0].signal, ac.signal);
});

test('results are compact JSON', () => {
    assert.equal(toToolResult({ data: { a: 1, b: [1, 2] } }).content[0].text, '{"a":1,"b":[1,2]}');
});

test('type errors about the engine API come back with what was probably meant', async () => {
    const api = {
        load: async () => {},
        memberHint: (type, member) => (type === 'CharacterNode' ? `${type} has no "${member}". Closest: CharacterNode.jump()` : null),
        exportHint: name => `'cleo' exports no "${name}". Closest: ColliderNode.`,
    };
    const text = [
        'Created script "Player".',
        'Type check: 3 error(s), 0 warning(s). Fix them and call script_write again:',
        "  4:10 TS2339 error: Property 'jmp' does not exist on type 'CharacterNode'.",
        "  6:3 TS2339 error: Property 'speed' does not exist on type 'PlayerNode'.",
        `  1:10 TS2305 error: Module '"cleo"' has no exported member 'ColliderNod'.`,
    ].join('\n');
    const out = await withApiHints({ text, isError: false }, /** @type {any} */ (api));
    assert.match(out.text, /API hints \(from the engine's declarations\):\n {2}CharacterNode has no "jmp"\. Closest: CharacterNode\.jump\(\)\n {2}'cleo' exports no "ColliderNod"/);
    assert.doesNotMatch(out.text, /PlayerNode has no/, 'a script\'s own class, with nothing said of what it extends, gets no hint');
    // The class's own type: looked up on the engine class it extends, from the source the call sent.
    const own = await withApiHints({ text: "  6:3 TS2339 error: Property 'jmp' does not exist on type 'PlayerNode'.", isError: false }, /** @type {any} */ (api),
        { source: 'export default class PlayerNode extends CharacterNode {}' });
    assert.match(own.text, /CharacterNode has no "jmp"/);
    const clean = { text: 'Type check: no errors.', isError: false };
    assert.equal(await withApiHints(clean, /** @type {any} */ (api)), clean);
});

test('Studio\'s progress becomes notifications/progress only when the client sent a progressToken', async () => {
    const sent = [];
    const call = async (_m, _p, opts) => {
        opts.onProgress?.({ message: 'Downloading', progress: 5, total: 10 });
        opts.onProgress?.({ message: 'Importing' });
        return { text: 'ok' };
    };
    const tool = toolDefinitions({ call }).find(d => d.name === 'asset_import');
    await tool.handler({ source: { from: 'x', id: 'y' } }, { mcpReq: { signal: new AbortController().signal, _meta: { progressToken: 't1' }, notify: async n => { sent.push(n); } } });
    assert.deepEqual(sent.map(n => n.params.progress), [1, 2], 'progress only grows');
    assert.equal(sent[0].method, 'notifications/progress');
    assert.equal(sent[0].params.progressToken, 't1');
    assert.equal(sent[0].params.message, 'Downloading (50%)');
    assert.equal(sent[1].params.message, 'Importing');

    const quiet = [];
    await tool.handler({ source: { from: 'x', id: 'y' } }, { mcpReq: { signal: new AbortController().signal, notify: async n => { quiet.push(n); } } });
    assert.deepEqual(quiet, [], 'no token: no notifications');
});
