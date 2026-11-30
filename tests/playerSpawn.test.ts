import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import '../src/cleo';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { CameraNode } from '../src/core/scene/nodes/cameraNode';
import { ControllerNode } from '../src/core/scene/nodes/controllerNode';
import { CharacterNode } from '../src/core/scene/nodes/characterNode';
import { PlayerSpawnNode } from '../src/core/scene/nodes/playerSpawnNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { CleoEngine } from '../src/core/engine';
import { setGameHost, Game } from '../src/core/game';
import { registerTemplates, clearTemplates } from '../src/core/scene/templates';
import { parseRuntimeScene, resetSaveSession, setSaveStore, createMemorySaveStore } from '../src/core/save';
import { isPlayerTemplate, playerControlIn, playerTemplateProblem } from '../src/core/scene/playerTemplate';
import { compileScript } from '../src/core/scripting/scriptRuntime';
import { attachScriptFactory } from '../src/core/scene/nodes/nodeScripting';

// A Player Spawn makes the player when the scene starts: once, where it stands and facing its way, before any
// handler runs (so scripts find the player like a placed node), never while the scene is edited, and not twice
// after a save brought a Saved player back.

const T = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
const CAM = { type: 'perspective', fov: 60, near: 0.1, far: 500 };

/** A player template: a Collider with a capsule, its Character, a player Controller and a Camera. */
const playerTemplate = (extra: any = {}, children: any[] = []): any => ({
    id: 'p-root', name: 'Player', type: 'collider', ...T,
    collider: { mass: 1, layer: 1, mask: -1, shapes: [{ type: 'capsule', radius: 0.3, height: 1.8, offset: [0, 0.9, 0], rotation: [0, 0, 0] }] },
    children: [
        { id: 'p-char', name: 'Character', type: 'character', ...T, children: [] },
        { id: 'p-ctrl', name: 'Player Controller', type: 'controller', ...T, children: [], controlledId: 'p-char', controlSource: 'player' },
        { id: 'p-cam', name: 'Camera', type: 'camera', ...T, children: [], active: true, camera: CAM },
        ...children,
    ],
    ...extra,
});

const spawnJson = (id: string, extra: any = {}): any => ({
    id, name: id, type: 'playerSpawn', ...T, children: [], playerSpawn: { templateId: 'tpl-player' }, ...extra,
});

const root = (children: any[]): any => ({ id: 'root', name: 'root', type: 'node', ...T, children });

let warnings: string[] = [];
let restoreWarn: (() => void) | null = null;

beforeEach(async () => {
    warnings = [];
    const { Logger } = await import('../src/core/logger');
    const warn = Logger.warn;
    Logger.warn = ((m: unknown) => { warnings.push(String(m)); }) as typeof Logger.warn;
    restoreWarn = () => { Logger.warn = warn; };
    registerTemplates([{ id: 'tpl-player', name: 'Player', node: playerTemplate() }]);
});

afterEach(() => {
    restoreWarn?.();
    clearTemplates();
    CleoEngine.authoringMode = false;
});

function sceneOf(children: any[]): Scene {
    const scene = new Scene();
    for (const c of children) parseNodeJson(scene.root, c);
    return scene;
}

const players = (scene: Scene) => scene.root.children.filter(c => c.name === 'Player');

describe('the template a player is made from', () => {
    it('needs a Controller driven by a player, controlling a Character, a 2D body or a Vehicle inside it', () => {
        expect(isPlayerTemplate(playerTemplate())).toBe(true);
        expect(playerControlIn(playerTemplate())).toMatchObject({ controllerName: 'Player Controller', controlledType: 'character' });
        // The old spelling counts too, and an unset source means Player.
        const legacy = playerTemplate();
        delete legacy.children[1].controlledId; delete legacy.children[1].controlSource;
        legacy.children[1].possessedId = 'p-char';
        expect(isPlayerTemplate(legacy)).toBe(true);

        const ai = playerTemplate(); ai.children[1].controlSource = 'ai';
        expect(playerTemplateProblem(ai)).toMatch(/not driven by a player/);
        const none = playerTemplate(); none.children[1].controlledId = null;
        expect(playerTemplateProblem(none)).toMatch(/controls nothing/);
        const outside = playerTemplate(); outside.children[1].controlledId = 'someone-else';
        expect(playerTemplateProblem(outside)).toMatch(/outside the template/);
        const camera = playerTemplate(); camera.children[1].controlledId = 'p-cam';
        expect(playerTemplateProblem(camera)).toMatch(/not a Character/);
        expect(playerTemplateProblem({ id: 'x', name: 'Crate', type: 'node', children: [] })).toMatch(/no Controller/);
        const body2D = { id: 'b', name: 'Bat', type: 'characterBody2D', children: [
            { id: 'c', name: 'C', type: 'controller', children: [], controlledId: 'b', controlSource: 'player' }] };
        expect(playerControlIn(body2D)?.controlledType).toBe('characterBody2D');
    });
});

describe('a Player Spawn', () => {
    it('makes its player once, at the start, where it stands and facing its way', () => {
        const scene = sceneOf([spawnJson('Start', { position: [4, 1, -2], rotation: [0, 90, 0] })]);
        expect(players(scene)).toHaveLength(0);
        scene.start();
        const made = players(scene);
        expect(made).toHaveLength(1);
        const player = made[0];
        expect(Array.from(player.worldPosition).map(v => +v.toFixed(5))).toEqual([4, 1, -2]);
        const spawn = scene.findNode('Start') as PlayerSpawnNode;
        const f = player.worldForward, g = spawn.worldForward;
        expect(f[0]).toBeCloseTo(g[0], 5); expect(f[2]).toBeCloseTo(g[2], 5);
        expect(spawn.player).toBe(player);
        // Its controller drives its own character.
        const controller = player.children.find(c => c instanceof ControllerNode) as ControllerNode;
        expect(controller.controlled).toBe(player.children.find(c => c instanceof CharacterNode));
        expect(warnings).toEqual([]);
    });

    it('stands upright whatever its tilt: only the turn about world up carries over', () => {
        const scene = sceneOf([spawnJson('Start', { rotation: [30, 45, 10] })]);
        scene.start();
        const q = players(scene)[0].worldQuaternion;
        // A yaw-only quaternion has no x or z part.
        expect(Math.abs(q[0])).toBeLessThan(1e-6);
        expect(Math.abs(q[2])).toBeLessThan(1e-6);
    });

    it('is found by placed scripts, whose handlers run once on it like on any node', () => {
        const scene = sceneOf([spawnJson('Start'), { id: 'gm', name: 'Game Manager', type: 'node', ...T, children: [] }]);
        const gm = scene.findNode('Game Manager')!;
        attachScriptFactory(gm, compileScript(`
            import { Node } from 'cleo'
            export default class GM extends Node {
                public seen: string = ''
                onStart() { const p = this.scene.findNode('Player'); this.seen = p ? p.name : 'none' }
            }
        `));
        const cam = playerTemplate();
        registerTemplates([{ id: 'tpl-player', name: 'Player', node: cam }]);
        scene.start();
        expect((gm as any).seen).toBe('Player');
        expect(players(scene)).toHaveLength(1);
    });

    it('keeps a template child that starts dormant asleep', () => {
        registerTemplates([{ id: 'tpl-player', name: 'Player', node: playerTemplate({}, [
            { id: 'p-hat', name: 'Hat', type: 'node', ...T, children: [], spawnOnStart: false }]) }]);
        const scene = sceneOf([spawnJson('Start')]);
        scene.start();
        const hat = players(scene)[0].children.find(c => c.name === 'Hat')!;
        expect(hat.spawned).toBe(false);
    });

    it('waits while dormant, and makes its player when woken', () => {
        const scene = sceneOf([spawnJson('Checkpoint', { spawnOnStart: false })]);
        scene.start();
        expect(players(scene)).toHaveLength(0);
        const spawn = scene.findNode('Checkpoint') as PlayerSpawnNode;
        spawn.spawn();
        expect(players(scene)).toHaveLength(1);
        // Asleep and woken again while its player lives: no second one.
        spawn.despawn({ immediate: true } as any);
        spawn.spawn();
        expect(players(scene)).toHaveLength(1);
    });

    it('makes nothing while the scene is edited', () => {
        const editing = sceneOf([spawnJson('Start')]);
        editing.spawnRulesEnabled = false;
        editing.start();
        expect(players(editing)).toHaveLength(0);

        CleoEngine.authoringMode = true;
        const authoring = sceneOf([spawnJson('Start')]);
        authoring.start();
        expect(players(authoring)).toHaveLength(0);
    });

    it('makes one player per awake spawn, each on its own ids, the same ids on every load', () => {
        const json = [spawnJson('A', { position: [0, 0, 0] }), spawnJson('B', { position: [5, 0, 0] })];
        const first = sceneOf(structuredClone(json));
        first.start();
        const second = sceneOf(structuredClone(json));
        second.start();
        const ids = (s: Scene) => players(s).map(p => [p.id, ...p.children.map(c => c.id)].join(','));
        expect(players(first)).toHaveLength(2);
        expect(ids(first)).toEqual(ids(second));
        expect(new Set(ids(first)).size).toBe(2);
        // spawnPlayer() is a respawn: a third copy, on fresh ids.
        const before = ids(first);
        const again = (first.findNode('A') as PlayerSpawnNode).spawnPlayer()!;
        expect(players(first)).toHaveLength(3);
        expect(before).not.toContain([again.id, ...again.children.map(c => c.id)].join(','));
        expect(again.id).not.toBe(players(first)[0].id);
    });

    it('takes the view through its camera, unless a camera is claimed already', () => {
        const scene = sceneOf([{ id: 'level-cam', name: 'Level Camera', type: 'camera', ...T, children: [], active: true, camera: CAM }, spawnJson('Start')]);
        scene.start();
        expect(scene.activeCamera?.name).toBe('Camera');
        expect(scene.activeCamera?.parent?.name).toBe('Player');

        const pinned = sceneOf([spawnJson('Start')]);
        const editorCamera = new CameraNode('__editor__camera');
        pinned.setActiveCamera(editorCamera);
        pinned.start();
        expect(pinned.pinnedCamera).toBe(editorCamera);
    });

    it('says why, once, when its template is missing or not a player', () => {
        const scene = sceneOf([spawnJson('Start', { playerSpawn: { templateId: 'nope' } })]);
        scene.start();
        expect(players(scene)).toHaveLength(0);
        expect(warnings.some(w => /Player Spawn 'Start'.*"nope" is not in the game/.test(w))).toBe(true);
        const ai = playerTemplate(); ai.children[1].controlSource = 'ai';
        registerTemplates([{ id: 'tpl-player', name: 'Player', node: ai }]);
        const scene2 = sceneOf([spawnJson('Start')]);
        scene2.start();
        expect(players(scene2)).toHaveLength(0);
        expect(warnings.some(w => /not driven by a player/.test(w))).toBe(true);
    });

    it('warns, and spawns anyway, when its player would start inside a wall', () => {
        const wall = { id: 'wall', name: 'Wall', type: 'collider', ...T, position: [0, 1, 0], children: [],
            collider: { mass: 0, shapes: [{ type: 'box', width: 2, height: 2, depth: 0.5, offset: [0, 0, 0], rotation: [0, 0, 0] }] } };
        const scene = sceneOf([wall, spawnJson('Start')]);
        scene.start();
        expect(players(scene)).toHaveLength(1);
        expect(warnings.some(w => /starts inside 'Wall'; spawned anyway/.test(w))).toBe(true);
    });

    it('serializes its template and round-trips', async () => {
        const scene = sceneOf([spawnJson('Start')]);
        const spawn = scene.findNode('Start') as PlayerSpawnNode;
        expect(spawn).toBeInstanceOf(PlayerSpawnNode);
        expect(spawn.templateId).toBe('tpl-player');
        const json = await spawn.serialize();
        expect(json.type).toBe('playerSpawn');
        expect(json.playerSpawn).toEqual({ templateId: 'tpl-player' });
        const back = new Scene();
        parseNodeJson(back.root, json);
        expect((back.findNode('Start') as PlayerSpawnNode).templateId).toBe('tpl-player');
        const empty = new PlayerSpawnNode('Empty');
        expect((await empty.serialize()).playerSpawn).toEqual({ templateId: null });
    });
});

describe('a Player Spawn and the save game', () => {
    function makeGame(scenes: Record<string, any>) {
        const engine: any = { scene: null, timeSinceStart: 0 };
        (CleoEngine as any)._instance = engine;
        let current = '';
        const names = () => Object.keys(scenes);
        const enter = (id: string): Scene => {
            const scene = new Scene();
            parseRuntimeScene(scene, { scene: structuredClone(scenes[id]), textures: [] }, id, true);
            engine.scene?.dispose();
            engine.scene = scene;
            current = id;
            scene.start();
            return scene;
        };
        setGameHost({
            loadScene: (nameOrId: string) => { enter(names().find(n => n === nameOrId || scenes[n].name === nameOrId)!); },
            currentSceneName: () => scenes[current]?.name ?? current,
            sceneNames: () => names(),
        });
        return { enter, get scene(): Scene { return engine.scene; } };
    }

    beforeEach(() => {
        resetSaveSession();
        setSaveStore(createMemorySaveStore(), { gameVersion: 1 });
    });
    afterEach(() => {
        setGameHost(null);
        setSaveStore(null);
        (CleoEngine as any)._instance = null;
    });

    it('adopts a Saved player a revisit brought back instead of making a second', async () => {
        registerTemplates([{ id: 'tpl-player', name: 'Player', node: playerTemplate({ saved: true }) }]);
        const game = makeGame({ A: root([spawnJson('Start')]), B: root([]) });
        game.enter('A');
        expect(players(game.scene)).toHaveLength(1);
        const id = players(game.scene)[0].id;
        players(game.scene)[0].setPosition([7, 0, 3]);
        await Game.loadScene('B');
        await Game.loadScene('A');
        const back = players(game.scene);
        expect(back).toHaveLength(1);
        expect(back[0].id).toBe(id);
        expect(Array.from(back[0].position)).toEqual([7, 0, 3]);
        expect((game.scene.findNode('Start') as PlayerSpawnNode).player).toBe(back[0]);
        expect(game.scene.activeCamera?.parent).toBe(back[0]);
    });

    it('makes a fresh one when the player is not Saved', async () => {
        const game = makeGame({ A: root([spawnJson('Start')]), B: root([]) });
        game.enter('A');
        players(game.scene)[0].setPosition([7, 0, 3]);
        await Game.loadScene('B');
        await Game.loadScene('A');
        const back = players(game.scene);
        expect(back).toHaveLength(1);
        expect(Array.from(back[0].position)).toEqual([0, 0, 0]);
    });
});

void Node;
