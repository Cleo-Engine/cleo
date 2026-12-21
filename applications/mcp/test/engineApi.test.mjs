// engine_api: the scripting API indexed from the engine's type declarations, plus the docs by section. A small
// fixture engine pins the behaviour; one test runs against this checkout's real dist when it has been built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EngineApi, slug, tokens } from '../src/engineApi.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REAL_ROOT = path.resolve(HERE, '..', '..', '..');

/** A tiny engine checkout: dist declarations with JSDoc, docs with headings, a source file. */
function fixture() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-engine-api-'));
    const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
    write('dist/cleo.d.ts', [
        "export { Node } from './node';",
        "export { Animator } from './animator';",
        "export type { ActionOptions } from './animator';",
        "export { lerp } from './math';",
        "export { Tween } from './tween';",
    ].join('\n'));
    write('dist/node.d.ts', [
        '/** The base of everything in a scene. */',
        'export declare class Node {',
        '    /** The name shown in the scene tree. */',
        '    name: string;',
        '    private _secret;',
        '    /** Rotates by `value` DEGREES around local Y (yaw). */',
        '    rotateY(value: number): Node;',
        '    /** Sets local-space position. */',
        '    setPosition(pos: [number, number, number]): Node;',
        '}',
    ].join('\n'));
    write('dist/animator.d.ts', [
        "import { Node } from './node';",
        '/** Options for {@link Animator.playAction}. */',
        'export interface ActionOptions {',
        '    /** Slot to play in. */',
        '    slot?: string;',
        '}',
        '/** Skeletal animation playback for a model. */',
        'export declare class Animator extends Node {',
        '    constructor(model: object);',
        '    /**',
        '     * Play a clip as a one-shot action over whatever the controller is doing.',
        '     * @param clipName The clip to play.',
        '     * @returns A handle that resolves when it ends.',
        '     */',
        '    playAction(clipName: string, options?: ActionOptions): Promise<void>;',
        '    /** Whether an action is playing. */',
        '    get isActionPlaying(): boolean;',
        '    /** Every animator alive. */',
        '    static count: number;',
        '}',
    ].join('\n'));
    write('dist/math.d.ts', '/** Linear interpolation between a and b. */\nexport declare function lerp(a: number, b: number, t: number): number;\n');
    write('dist/tween.d.ts', '/** Small eased animations of numbers. */\nexport declare namespace Tween {\n    /** Ease in and out. */\n    function easeInOut(t: number): number;\n}\n');
    write('docs/scripting/animation.md', [
        '# Animation',
        'How scripts drive animation.',
        '## Actions',
        'One-shots play by action NAME: `animator.playAction("Attack")`.',
        '```ts',
        '# not a heading inside a fence',
        '```',
        '## Blending',
        'Cross-fades between states.',
    ].join('\n'));
    write('src/node.ts', 'export class Node {}\n');
    // Example projects: a base class and a kind of it, a module, and what is not an example script.
    write('examples/arena/Assets/Characters/Enemies/Base Enemy/Scripts/Enemy.ts', [
        "import { Node, Animator } from 'cleo'",
        "import { attribute } from 'cleo/decorators'",
        '',
        '// Arena — what every enemy does: chase the player and swing when close.',
        'export default class EnemyNode extends Node {',
        '  @attribute speed = 3',
        '  attack(animator: Animator) { animator.playAction("Swing") }',
        '}',
    ].join('\n'));
    write('examples/arena/Assets/Characters/Enemies/Goblin/Scripts/Goblin.ts', [
        "import { attribute } from 'cleo/decorators'",
        "import EnemyNode from '@/Characters/Enemies/Base Enemy/Scripts/Enemy'",
        '/** Arena — the goblin: a fast, fragile enemy. */',
        'export default class GoblinNode extends EnemyNode {',
        '  @attribute speed = 5',
        '}',
    ].join('\n'));
    write('examples/arena/Assets/Core/Scripts/Score.ts', "// Arena — the score, kept between rounds.\nexport function addScore(n: number) { return n }\n");
    write('examples/arena/.cleo/sdk/cleo/cleo.d.ts', 'export declare class Ignored {}\n');
    write('examples/arena/tests/enemy.test.ts', 'test("x", () => {})\n');
    // The declarations are newer than the source, as after a build.
    const later = new Date(Date.now() + 5000);
    for (const f of ['dist/cleo.d.ts', 'dist/node.d.ts', 'dist/animator.d.ts', 'dist/math.d.ts', 'dist/tween.d.ts']) fs.utimesSync(path.join(root, f), later, later);
    return { root, cacheDir: path.join(root, '.cache') };
}

test('words split the way identifiers and prose are read', () => {
    assert.deepEqual(tokens('playAction rotateY'), ['play', 'action', 'rotate', 'y']);
    assert.deepEqual(tokens('Actions and nodes'), ['action', 'and', 'node']);
    assert.equal(slug('Action slots (playAction)'), 'action-slots-playaction');
});

test('a search finds the member that does it, first, with its doc and the matching docs section', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const { text } = await api.answer({ query: 'play action' });
    const lines = text.split('\n');
    assert.match(lines[1], /^Animator\.playAction\(clipName: string, options\?: ActionOptions\): Promise<void> — Play a clip as a one-shot action/);
    assert.match(lines[1], /\[src\/|\[dist\/animator\.d\.ts\]/);
    assert.match(text, /scripting\/animation\.md#actions — Animation › Actions/);
    assert.doesNotMatch(text, /_secret/);
});

test('a class lists its members, says what it extends, and a member gives its whole doc', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const cls = (await api.answer({ symbol: 'Animator' })).text;
    assert.match(cls, /^class Animator extends Node/);
    assert.match(cls, /Skeletal animation playback/);
    assert.match(cls, /Inherited from Node \(3\): name, rotateY\(value\), setPosition\(pos\)/);
    assert.match(cls, /Constructor:\n {2}constructor\(model: object\)/);
    assert.match(cls, /Methods:\n {2}playAction\(/);
    assert.match(cls, /get isActionPlaying\(\): boolean — Whether an action is playing\./);
    assert.match(cls, /Static:\n {2}count: number/);

    const member = (await api.answer({ symbol: 'animator.playaction' })).text;
    assert.match(member, /^method of Animator/);
    assert.match(member, /Animator\.playAction\(clipName: string/);
    assert.match(member, /@param clipName The clip to play\./);
    assert.match(member, /@returns A handle that resolves when it ends\./);

    assert.match((await api.answer({ symbol: 'lerp' })).text, /^function lerp\(a: number, b: number, t: number\): number/);
    assert.match((await api.answer({ symbol: 'Tween.easeInOut' })).text, /Ease in and out\./);
    assert.match((await api.answer({ symbol: 'Animater' })).text, /No API symbol "Animater"\. Closest: .*Animator/);
});

test('docs come back one section at a time, or as a list of a file\'s sections', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const section = (await api.answer({ doc: 'scripting/animation.md#actions' })).text;
    assert.match(section, /^Animation › Actions {2}\[docs\/scripting\/animation\.md\]/);
    assert.match(section, /# not a heading inside a fence/, 'a code fence does not split a section');
    assert.doesNotMatch(section, /Cross-fades/);
    const list = (await api.answer({ doc: 'cleo://docs/scripting/animation.md' })).text;
    assert.match(list, /has 3 sections/);
    assert.match(list, /scripting\/animation\.md#blending — Animation › Blending/);
    await assert.rejects(api.answer({ query: 'x', symbol: 'y' }), /exactly one of/);
});

/** More docs in the fixture: a manual page and a reference page, for the documentation search. */
function withManual() {
    const f = fixture();
    const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(f.root, rel)), { recursive: true }); fs.writeFileSync(path.join(f.root, rel), text); };
    write('docs/studio/physics.md', [
        '# Physics',
        'Bodies, shapes and what touches what.',
        '## Layers',
        'Every Collider sits on one layer.',
        '',
        'Two Colliders collide only when each one\'s **Collides with** holds the other\'s layer: put projectiles on their own layer and leave it out of the player\'s mask.',
        '',
        'A Trigger detects on the same rule.',
        '## Friction',
        'How slippery a surface is.',
    ].join('\n'));
    write('docs/reference/node-types.md', '# Node types\n## Collider\nA rigid body; its layer and mask decide what it hits.\n');
    return f;
}

test('the documentation alone is searched: each section with the passage holding the words, an area narrows it, a clear winner comes whole', async () => {
    const { root, cacheDir } = withManual();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const found = (await api.answer({ docs: 'projectile layer mask collide' })).text;
    assert.match(found, /^Docs for "projectile layer mask collide": \d+ sections?/);
    assert.match(found, /1\. studio\/physics\.md#layers — Physics › Layers\n {3}Two Colliders collide only when/, 'the paragraph with the words, not the heading\'s first line');
    assert.doesNotMatch(found.split('Best match')[0], /How slippery/);
    assert.match(found, /Best match, whole: Physics › Layers {2}\[docs\/studio\/physics\.md\]\nEvery Collider sits on one layer\./);

    const scoped = (await api.answer({ docs: 'layer mask', area: 'reference' })).text;
    assert.match(scoped, /in reference\//);
    assert.match(scoped, /reference\/node-types\.md#collider/);
    assert.doesNotMatch(scoped, /studio\/physics/);
    assert.match((await api.answer({ docs: 'layer', area: 'nowhere' })).text, /No docs area "nowhere"\. The areas: reference, scripting, studio\./);
    assert.match((await api.answer({ docs: 'zebra quantum' })).text, /^Nothing in the docs matches/);
});

test('several symbols or sections come back in one answer, each under its own heading', async () => {
    const { root, cacheDir } = withManual();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const symbols = (await api.answer({ symbols: ['Animator.playAction', 'lerp', 'lerp'] })).text;
    assert.match(symbols, /^=== Animator\.playAction\nmethod of Animator/);
    assert.match(symbols, /\n\n=== lerp\nfunction lerp\(/);
    assert.equal(symbols.match(/=== lerp/g)?.length, 1, 'a repeated one is answered once');
    const sections = (await api.answer({ sections: ['studio/physics.md#friction', 'scripting/animation.md#actions'] })).text;
    assert.match(sections, /=== studio\/physics\.md#friction\nPhysics › Friction/);
    assert.match(sections, /=== scripting\/animation\.md#actions\nAnimation › Actions/);
    await assert.rejects(api.answer({ symbols: ['a'], docs: 'b' }), /exactly one of/);
});

test('a misremembered member or export is answered with the closest ones, inherited members included', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    await api.load();
    const member = api.memberHint('Animator', 'setPos');
    assert.match(String(member), /^Animator has no "setPos"\. Closest: Node\.setPosition\(pos: \[number, number, number\]\): Node/, 'a prefix wins, up the chain');
    assert.match(String(api.memberHint('Animator', 'playActon')), /Closest: Animator\.playAction\(/);
    assert.equal(api.memberHint('PlayerNode', 'jump'), null, 'not an engine type: no hint');
    assert.match(String(api.exportHint('Animater')), /^'cleo' exports no "Animater"\. Closest: Animator/);
});

test('the API digest names the classes the docs use most, with the members they mention', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    await api.load();
    const digest = api.apiDigest();
    assert.match(digest, /^Most-used engine API/);
    assert.match(digest, /\nAnimator extends Node: playAction\(\)/, 'the docs mention playAction');
    assert.ok(api.apiDigest(120).length <= 120, 'kept within its budget');
});

test('example scripts are found by what they do, read whole by path, and named where the API they use is', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    const found = (await api.answer({ example: 'enemy chase swing' })).text;
    assert.match(found, /^Example scripts for "enemy chase swing"/);
    assert.match(found, /arena\/Assets\/Characters\/Enemies\/Base Enemy\/Scripts\/Enemy\.ts \(8 lines\): class EnemyNode extends Node — Arena — what every enemy does/);
    assert.match(found, /\d+\| .*playAction\("Swing"\)/, 'the matching line, numbered');
    // Matches a few lines apart share one window: no line is printed twice.
    const enemyBlock = found.split(/\n(?=\S)/).find(b => b.includes('Enemy.ts')) ?? '';
    const numbers = [...enemyBlock.matchAll(/^ {2}(\d+)\|/gm)].map(m => Number(m[1]));
    assert.ok(numbers.length > 0);
    assert.deepEqual(numbers, [...new Set(numbers)].sort((a, b) => a - b), `each line once, in order: ${numbers}`);
    assert.doesNotMatch(found, /Ignored|enemy\.test/, 'neither the engine copy nor tests are examples');

    const kind = (await api.answer({ example: 'arena/Assets/Characters/Enemies/Goblin/Scripts/Goblin' })).text;
    assert.match(kind, /^examples\/arena\/Assets\/Characters\/Enemies\/Goblin\/Scripts\/Goblin\.ts \(6 lines\)/);
    assert.match(kind, /export default class GoblinNode extends EnemyNode/);
    assert.match((await api.answer({ example: 'arena/Nope.ts' })).text, /No example script "arena\/Nope\.ts"/);

    // A search names examples too; a symbol says which examples use it.
    assert.match((await api.answer({ query: 'goblin enemy' })).text, /Example scripts .*\n.*Goblin\.ts/);
    assert.match((await api.answer({ symbol: 'Animator' })).text, /Used in examples .*Enemy\.ts/);
    assert.match((await api.answer({ symbol: 'Animator.playAction' })).text, /Used in examples .*Enemy\.ts/);

    // An engine copy without examples (the Companion's) says so.
    fs.rmSync(path.join(root, 'examples'), { recursive: true, force: true });
    const bare = new EngineApi({ engineRoot: root, cacheDir: path.join(root, '.cache2') });
    assert.match((await bare.answer({ example: 'enemy' })).text, /no examples\/ folder/);
});

test('doc sections rank by how rare a word is among the docs, not among the symbols', async () => {
    const { root, cacheDir } = fixture();
    const api = new EngineApi({ engineRoot: root, cacheDir });
    await api.load();
    // "action" names symbols (rare among 15 entries) and only one doc section: the docs' own weights decide.
    assert.ok(api.docWeight('cross') > 0);
    assert.notEqual(api.docWeight('action'), api.weight('action'));
    const hits = api.rankDocs('cross fades');
    assert.equal(hits[0].section.id, 'scripting/animation.md#blending');
});

test('an old cache of another checkout is cleaned up, the current one kept', async () => {
    const { root, cacheDir } = fixture();
    fs.mkdirSync(cacheDir, { recursive: true });
    const old = path.join(cacheDir, 'deadbeef0000.json');
    const fresh = path.join(cacheDir, 'cafe00000000.json');
    fs.writeFileSync(old, '{}');
    fs.writeFileSync(fresh, '{}');
    const longAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    fs.utimesSync(old, longAgo, longAgo);
    const api = new EngineApi({ engineRoot: root, cacheDir });
    await api.load();
    assert.ok(fs.existsSync(api.cacheFile));
    assert.ok(!fs.existsSync(old), 'a month-old cache is gone');
    assert.ok(fs.existsSync(fresh), 'a recent one stays');
});

test('the index is cached, and rebuilt when a declaration changes', async () => {
    const { root, cacheDir } = fixture();
    const first = new EngineApi({ engineRoot: root, cacheDir });
    await first.load();
    assert.equal(first.lastLoad, 'build');
    assert.ok(fs.existsSync(first.cacheFile));

    const second = new EngineApi({ engineRoot: root, cacheDir });
    await second.load();
    assert.equal(second.lastLoad, 'cache');

    const file = path.join(root, 'dist', 'math.d.ts');
    fs.appendFileSync(file, '/** Clamp a value. */\nexport declare function clamp(v: number): number;\n');
    fs.writeFileSync(path.join(root, 'dist', 'cleo.d.ts'), fs.readFileSync(path.join(root, 'dist', 'cleo.d.ts'), 'utf8') + "\nexport { clamp } from './math';\n");
    const later = new Date(Date.now() + 10000);
    fs.utimesSync(file, later, later);
    const third = new EngineApi({ engineRoot: root, cacheDir });
    await third.load();
    assert.equal(third.lastLoad, 'build');
    assert.match((await third.answer({ symbol: 'clamp' })).text, /Clamp a value/);
});

test('answers say when the source is newer than its declarations, and what to do without any', async () => {
    const { root, cacheDir } = fixture();
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(root, 'src', 'node.ts'), later, later);
    const api = new EngineApi({ engineRoot: root, cacheDir });
    assert.match((await api.answer({ symbol: 'Node' })).text, /run "npm run build"/);

    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-engine-api-empty-'));
    await assert.rejects(new EngineApi({ engineRoot: empty, cacheDir: path.join(empty, 'c') }).answer({ query: 'node' }), /Run "npm run build"/);
});

test('the real engine API indexes, and finds what a script needs', { skip: !fs.existsSync(path.join(REAL_ROOT, 'dist', 'cleo.d.ts')) && 'dist not built' }, async () => {
    const api = new EngineApi({ engineRoot: REAL_ROOT, cacheDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cleo-engine-api-real-')) });
    const t0 = Date.now();
    await api.load();
    assert.ok(Date.now() - t0 < 30000, `built in ${Date.now() - t0} ms`);
    assert.ok(/** @type {any} */ (api.data).entries.length > 1000);
    assert.match((await api.answer({ symbol: 'Node' })).text, /setPosition\(/);
    assert.match((await api.answer({ query: 'rotate node' })).text, /Node\.rotateY\(/);
    const search = (await api.answer({ query: 'play animation action' })).text;
    assert.ok(search.length < 4000, `${search.length} characters`);
    // The script decorators are 'cleo/decorators', and the answer says to import them from there.
    if (fs.existsSync(path.join(REAL_ROOT, 'dist', 'decorators.d.ts')))
        assert.match((await api.answer({ symbol: 'onAction' })).text, /import from 'cleo\/decorators'/);
});
