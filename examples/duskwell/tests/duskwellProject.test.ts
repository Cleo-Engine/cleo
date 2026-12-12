import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { dataReady, readThisExample } from '@tools/exampleKit/testKit';
import { layerByName } from '@engine/physics/collisionLayers';
// The whole engine: it registers itself as the scripts' 'cleo' module, so the demo's scripts run headless.
import { Scene, CleoEngine, ControllerNode, AISystem, NavGraph2D, parseNavGraph2D, EDGE_JUMP, setGameHost, SaveGame, setSaveStore, createMemorySaveStore, parseRuntimeScene, resetSaveSession } from 'cleo';
import type { CharacterBody2DNode } from 'cleo';
import { fakeInput } from '@engine-tests/helpers/fakeInput';
import { injectSaveFields } from '@studio/features/publish/buildGameData';
import type { FakeInput } from '@engine-tests/helpers/fakeInput';
import { registerTemplates, clearTemplates } from '@engine/core/scene/templates';
import { setUIStrings, setUILocale, resetUILocale, setUITextScale } from '@engine/core/scene/nodes/ui/uiStrings';
import { UI } from 'cleo';
import type { UIButtonNode, UIListNode, UISliderNode, UITextNode } from 'cleo';

/** A controller JSON's controlled node: `controlledId`, or `possessedId` in files saved before the rename. */
const controlledIdOf = (j: any): string | null => j?.controlledId ?? j?.possessedId ?? null;

// The Duskwell example: a 2D action-platformer slice on the flat 2D frame,
// the 2D physics and the sprite clips. Most of what can go wrong with it does not fail loudly -- a scene
// not marked 2D draws through the 3D frame, a tilemap with its 3D colliders on builds a box per rock
// cell, a script id that resolves to nothing leaves the player standing, a pit a plain jump clears
// gates nothing -- so this suite reads the project Studio opens and plays it headless.

const present = dataReady();

// Read through Studio's own project-folder reader, as Studio opens it.
const duskwell = present ? await readThisExample() : null;
const read = (...parts: string[]) => duskwell!.read(...parts);
/** A collision layer of the project's, by the name its settings give it. */
const layer = (name: string) => layerByName(read('libraries', 'projectSettings.json').collisionLayers, name);
const allNodes = (root: any): any[] => {
    const out: any[] = [];
    const walk = (n: any) => { out.push(n); for (const c of n.children ?? []) walk(c); };
    walk(root);
    return out;
};

let authoring = false;
let input: FakeInput;
beforeEach(() => { authoring = CleoEngine.authoringMode; CleoEngine.authoringMode = false; input = fakeInput(); });
afterEach(() => {
    CleoEngine.authoringMode = authoring;
    input.restore();
    clearTemplates();
    setUIStrings(null);
    resetUILocale();
    setUITextScale(1);
});

describe.skipIf(!present)('the Duskwell example project', { timeout: 60_000 }, () => {
    const manifest = () => read('manifest.json');
    const sceneFile = () => read('scenes', `${manifest().mainSceneId}.json`);
    const nodes = () => allNodes(sceneFile().scene);
    const library = (name: string) => read('libraries', `${name}.json`) ?? [];
    const named = (name: string) => nodes().find(n => n.name === name);
    /**
     * A placed copy keeps its template's name (every Bat is "Bat"), so the scene's nodes are told apart by
     * where they come in the tree: `[name, index]`, the index-th node of that name, first to last.
     */
    type Ref = readonly [string, number];
    const BAT_1: Ref = ['Bat', 0], BAT_2: Ref = ['Bat', 1], GUARD: Ref = ['Ruin Guard', 0];
    const LAMP_1: Ref = ['Checkpoint', 0], LAMP_2: Ref = ['Checkpoint', 1];
    const DIAMOND_1: Ref = ['Diamond', 0], DIAMOND_2: Ref = ['Diamond', 1];
    const nth = ([name, index]: Ref) => nodes().filter(n => n.name === name)[index];
    const nthIn = (scene: Scene, [name, index]: Ref): any => {
        const out: any[] = [];
        const walk = (n: any) => { if (n.name === name) out.push(n); for (const c of n.children) walk(c); };
        walk(scene.root);
        return out[index];
    };
    /** Where a checkpoint sets the respawn: its foot (DuskCheckpoint `_reached`), a spot inside its trigger. */
    const lampFoot = (scene: Scene, ref: Ref): [number, number] => {
        const lamp = nthIn(scene, ref);
        return [lamp.worldPosition[0], lamp.worldPosition[1] - lamp.size[1] / 2 + 0.01];
    };

    /**
     * The scene, parsed and started the way the player starts it, scripts and all. The player plays it
     * through its Player Controller from scripted buttons (`input`), as a person would from the keyboard.
     */
    const play = (without: readonly Ref[] = []) => {
        // What the published game loads before its scene: the templates (a List's entries are copies of one) and the
        // project's strings (Options > Project > Text), in English.
        registerTemplates(library('templates').map((t: any) => ({ id: t.id, name: t.name, node: t.nodeJson })));
        setUIStrings(read('libraries', 'projectSettings.json').strings);
        setUILocale('en');
        const scene = new Scene();
        scene.parse(sceneFile(), true);
        // The navigation service the engine hands every scene it runs (CleoEngine owns it).
        scene.ai = new AISystem();
        scene.ai.setScene(scene);
        // Enemies a test does not want in its way.
        // All found first: taking the first Bat out makes the second the first.
        for (const n of without.map(ref => nthIn(scene, ref))) if (n) scene.removeNode(n);
        scene.start();
        const player = scene.findNode('Player') as CharacterBody2DNode & Record<string, any>;
        return { scene, player };
    };
    const FRAME = 1 / 60;
    const run = (scene: Scene, seconds: number, each?: (t: number) => void) => {
        for (let t = 0; t < seconds - 1e-9; t += FRAME) { each?.(t); scene.update(FRAME, 0, false); input.endFrame(); }
    };

    it('drives the player through a Player Controller, its moves in its script', () => {
        const player = named('Player');
        const controller = player.children.find((c: any) => c.type === 'controller');
        expect(controller.controlSource).toBe('player');
        expect(controlledIdOf(controller)).toBe(player.id);
        expect([controller.moveAction, controller.jumpAction]).toEqual(['Move', 'Jump']);
        // The body is generic: no built-in controller, no abilities.
        expect(player.characterBody2D.settings).toBeUndefined();
        expect(player.characterBody2D.abilities).toBeUndefined();
        const { scene, player: live } = play();
        // Control resolves on the controller's first think, in the frame's control pass.
        run(scene, FRAME);
        expect(live.controller).toBeInstanceOf(ControllerNode);
        expect([live.hasDash, live.hasDoubleJump, live.hasWallJump]).toEqual([false, false, false]);
    });

    it('is one 2D scene, drawn by the flat 2D frame', () => {
        const metas = manifest().sceneMetas;
        expect(metas).toHaveLength(1);
        expect(metas[0].dimension).toBe('2D');
        expect(sceneFile().scene.dimension).toBe('2D');
        const render = sceneFile().config.render;
        expect(render.pipeline2D).toBe('flat');
        expect(render.toneMapper).toBe('none');
    });

    it('draws its map side-on, with no 3D colliders, at 16 pixels a unit', () => {
        const maps = nodes().filter(n => n.type === 'tilemap');
        expect(maps).toHaveLength(1);
        const map = maps[0].tilemap;
        expect(map.colliders3D).toBe(false);
        expect(map.entitySort).toBe('none');
        expect(map.layers.every((l: any) => l.collision === false)).toBe(true);
        const ruins = map.tilesets[0];
        expect([ruins.tileWidth, ruins.pixelsPerUnit]).toEqual([16, 16]);
        const metas = Object.values(ruins.tiles) as any[];
        expect(metas.some(m => m.solid)).toBe(true);
        expect(metas.some(m => m.oneWay)).toBe(true);
        // The camera shows 480 x 270 art pixels, pixel-perfect, at the tiles' scale.
        const cam = nodes().find(n => n.type === 'camera2D');
        expect(cam.camera2D.pixelsPerUnit).toBe(16);
        expect(cam.camera2D.referenceResolution).toEqual([480, 270]);
        expect(cam.camera2D.pixelPerfect).toBe(true);
        expect(cam.camera2D.followTarget).toBe('Player');
    });

    it('ships every tileset and texture it draws with', () => {
        const tilesets = new Map(library('tilesets').map((t: any) => [t.id, t]));
        const textures = new Set(read('textures/index.json').map((t: any) => t.id));
        for (const t of tilesets.values() as Iterable<any>) expect(textures.has(t.textureId), t.name).toBe(true);
        const used = new Set<string>();
        for (const n of nodes()) {
            if (n.sprite?.tilesetId) used.add(n.sprite.tilesetId);
            for (const t of n.tilemap?.tilesets ?? []) used.add(t.id);
        }
        for (const id of used) expect(tilesets.has(id), id).toBe(true);
        expect(new Set(manifest().sceneMetas[0].refs.tilesetIds)).toEqual(used);
    });

    it('attaches scripts the library has, to the node types they extend, with fields they declare', () => {
        const scripts = new Map(library('scripts').map((s: any) => [s.id, s]));
        const scripted = nodes().filter(n => n.variables?.__scriptId);
        expect(scripted.length).toBeGreaterThan(10);
        for (const n of scripted) {
            const s: any = scripts.get(n.variables.__scriptId.value);
            expect(s, n.name).toBeTruthy();
            expect(s.baseType, n.name).toBe(n.type);
            expect(n.script, n.name).toBe(s.source);
            const fields = new Set(s.variables.map((v: any) => v.name));
            for (const key of Object.keys(n.scriptVars ?? {})) expect(fields.has(key), `${n.name}.${key}`).toBe(true);
        }
        const by = (name: string) => scripted.filter(n => scripts.get(n.variables.__scriptId.value)?.name === name).map(n => n.name);
        expect(by('DuskPlayer')).toEqual(['Player']);
        expect(by('DuskBat')).toEqual(['Bat', 'Bat']);
        expect(by('DuskHud')).toEqual(['HUD']);
        expect(by('DuskPickup')).toContain('Dash Relic');
    });

    it("starts the player in The Approach, open to the sky, and walks it in through The Gate's door", () => {
        const rooms = nodes().filter(n => n.type === 'room2D');
        const approach = rooms.find(r => r.name === 'The Approach');
        expect(approach.room2D).toMatchObject({ size: [36, 20], zone: 'Outskirts' });
        // Out in the open the camera frames the player closer than it does in the ruins (the room's camera zoom).
        expect(approach.room2D.camera).toMatchObject({ zoomEnabled: true });
        expect(approach.room2D.camera.zoom).toBeGreaterThan(0);
        expect(approach.position).toEqual([-18, 10, 0]);
        const { scene, player } = play();
        run(scene, 0.5);
        expect(player.isGrounded).toBe(true);
        expect(player.position[0]).toBeLessThan(-18);
        expect(player.position[1]).toBeCloseTo(4, 4);
        // The Gate's wall (column 0) is open at the floor: a walk right goes straight through into The Gate.
        input.setMove(1, 0);
        run(scene, 4.5);
        expect(player.position[0]).toBeGreaterThan(2);
        expect(player.position[1]).toBeCloseTo(4, 4);
        scene.stop?.();
    });

    it('backs the ruins with a lit brick wall behind the characters, with windows, and leaves The Approach open', () => {
        const { scene } = play();
        const map = (scene.findNode('Map') as any).tilemap;
        const layerOf = (name: string) => map.layers.findIndex((l: any) => l.cfg.name === name);
        const back = layerOf('Back Wall'), detail = layerOf('Wall Detail'), ground = layerOf('Ground');
        expect(back).toBeGreaterThanOrEqual(0);
        expect(detail).toBeGreaterThanOrEqual(0);
        for (const i of [back, detail]) {
            const cfg = map.layers[i].cfg;
            // Behind the sprites (the entity layer is Ground's band), lit by the torches, never solid.
            expect(cfg.order).toBeLessThan(map.layers[ground].cfg.order);
            expect(cfg.lit).toBe(true);
            expect(cfg.collision).toBe(false);
        }
        const tile = (layer: number, col: number, row: number) => map.getTile(layer, col, row)?.tileIndex ?? -1;
        // Bricks behind The Gate (columns 1-36) and The Long Hall (37-82); window bays in the Long Hall's wall.
        expect(tile(back, 10, 12)).toBeGreaterThanOrEqual(0);
        expect(tile(back, 50, 10)).toBeGreaterThanOrEqual(0);
        const bay = new Set<number>();
        for (let r = 15; r <= 22; r++) for (let c = 68; c <= 76; c++) bay.add(r * 128 + c);
        expect(bay.has(tile(back, 39, 3))).toBe(true);
        // Next to nothing behind The Approach: the backdrop's parallax shows there, and through the door. Only the
        // broken columns (columns -28 and -19) and the door's frame (column 0) have bricks behind them, low down.
        const backed = new Set([-28, -19, 0]);
        for (let col = -35; col <= 0; col++) for (let row = 0; row <= 19; row++)
            if (row < 16 || !backed.has(col)) expect(tile(back, col, row), `${col},${row}`).toBe(-1);
        for (let row = 16; row <= 19; row++) expect(tile(ground, 0, row), `door ${row}`).toBe(-1);
        scene.stop?.();
    });

    it('lands the player on the floor, walks it, and hops it onto the step', () => {
        const { scene, player } = play();
        // From just inside The Gate's door.
        player.teleport(4.5, 4);
        run(scene, 0.5);
        expect(player.isGrounded).toBe(true);
        expect(player.position[1]).toBeCloseTo(4, 4);
        // Walk right and jump onto the two-high step (columns 12-16, top at y = 6).
        input.setMove(1, 0);
        run(scene, 1.4, (t) => {
            if (Math.abs(t - 0.65) < FRAME / 2) input.press('Jump');
            if (t > 0.95) input.release('Jump');
        });
        expect(player.position[0]).toBeGreaterThan(12);
        expect(player.position[0]).toBeLessThan(17);
        expect(player.position[1]).toBeCloseTo(6, 4);
        // On the way it took the diamond over the step.
        expect((player as any).diamonds).toBe(1);
        scene.stop?.();
    });

    it("gates the Long Hall's pit: a running jump falls in, a jump and a dash clears it, as does a double jump", () => {
        const attempt = (move: 'none' | 'dash' | 'doubleJump') => {
            const { scene, player } = play();
            player.hasDash = move === 'dash';
            player.hasDoubleJump = move === 'doubleJump';
            player.teleport(56, 2);
            run(scene, 0.3);
            let jumpedAt = -1, lowest = Infinity;
            input.setMove(1, 0);
            run(scene, 1.6, (t) => {
                if (jumpedAt < 0 && player.position[0] >= 61.2) { input.press('Jump'); jumpedAt = t; }
                const since = t - jumpedAt;
                if (jumpedAt >= 0 && since > 0.32 && since < 0.34) input.release('Jump');
                if (move === 'dash' && jumpedAt >= 0 && Math.abs(since - 0.14) < FRAME / 2) input.tap('Dash');
                if (move === 'doubleJump' && jumpedAt >= 0 && Math.abs(since - 0.4) < FRAME / 2) input.press('Jump');
                if (move === 'doubleJump' && since > 0.7) input.release('Jump');
                lowest = Math.min(lowest, player.position[1]);
            });
            input.release('Jump');
            scene.stop?.();
            return { x: player.position[0], y: player.position[1], lowest, grounded: player.isGrounded };
        };
        const plain = attempt('none');
        expect(plain.lowest).toBeLessThan(0);
        for (const move of ['dash', 'doubleJump'] as const) {
            const cleared = attempt(move);
            expect(cleared.lowest, move).toBeGreaterThan(1.9);
            expect(cleared.grounded, move).toBe(true);
            expect(cleared.x, move).toBeGreaterThan(68.5);
        }
    });

    it('ships two 2D navigations baked from the map, the walker\'s with the staircase of jumps', () => {
        const navs = nodes().filter(n => n.type === 'navMesh');
        expect(navs.map(n => n.name)).toEqual(['Walker Nav', 'Flier Nav']);
        expect(navs.every(n => n.space === '2D' && n.graph2D && n.bakedSource2D)).toBe(true);
        const walker = new NavGraph2D(parseNavGraph2D(navs[0].graph2D));
        const flier = new NavGraph2D(parseNavGraph2D(navs[1].graph2D));
        expect(walker.movement).toBe('walk');
        expect(flier.movement).toBe('fly');
        // The Long Hall's staircase, each +3: floor (2) to plank (5), plank to pillar top (8), pillar to plank (11).
        const jumps = new Set<string>();
        for (let e = 0; e < walker.edgeCount; e++) {
            const { from, to, kind } = walker.edge(e);
            if (kind !== EDGE_JUMP) continue;
            jumps.add(`${Math.round(walker.node(from)[1])}>${Math.round(walker.node(to)[1])}`);
        }
        for (const step of ['2>5', '5>8', '8>11']) expect(jumps, step).toContain(step);
        // The guard's patrol rides on the walker's navigation.
        expect(navs[0].routes.map((r: any) => r.name)).toEqual(['Hall Watch']);
        expect(navs[0].agent2D.jumpHeight).toBe(nth(GUARD).characterBody2D.jumpHeight);
    });

    it('gives every enemy an AI controller running a library brain', () => {
        const brains = new Map(library('aiBrains').map((b: any) => [b.id, b]));
        expect([...brains.values()].map((b: any) => b.name).sort()).toEqual(['Bat Brain', 'Guard Brain']);
        for (const ref of [BAT_1, BAT_2, GUARD]) {
            const enemy = nth(ref);
            const name = ref.join(' ');
            const controller = enemy.children[enemy.children.length - 1];
            expect(controller.type, name).toBe('controller');
            expect(controller.controlSource, name).toBe('ai');
            expect(controlledIdOf(controller), name).toBe(enemy.id);
            // It sees the Player layer: the project's own, named in its settings (one table for 2D and 3D).
            expect(controller.perceptionLayers, name).toBe(layer('Player'));
            expect(enemy.characterBody2D.layer, name).toBe(layer('Enemies'));
            const brain: any = brains.get(controller.brainId);
            expect(brain, name).toBeTruthy();
            expect(controller.behavior.states.map((s: any) => s.name)).toEqual(brain.machine.states.map((s: any) => s.name));
        }
        expect(manifest().sceneMetas[0].refs.aiBrainIds.sort()).toEqual([...brains.keys()].sort());
    });

    it('is made with the editor: its characters, enemies, props and torches are templates, its sprites play animation assets', () => {
        // Placed copies of library templates, never nodes built by hand in the scene.
        const templates = new Map(library('templates').map((t: any) => [t.id, t.name]));
        const templateOf = (ref: Ref) => templates.get(nth(ref)?.variables?.__templateId?.value);
        expect(templateOf(['Player', 0])).toBe('Player');
        expect(templateOf(GUARD)).toBe('Ruin Guard');
        for (const ref of [BAT_1, BAT_2]) expect(templateOf(ref), ref.join(' ')).toBe('Bat');
        for (let i = 0; i < 7; i++) expect(templateOf(['Torch', i]), `Torch ${i}`).toBe('Torch');
        for (const ref of [LAMP_1, LAMP_2]) expect(templateOf(ref), ref.join(' ')).toBe('Checkpoint');
        expect(templateOf(['Dash Relic', 0])).toBe('Dash Relic');
        // Every animated sprite plays a sprite animation asset (made in the Sprite Animation editor) or its tile's own
        // animation (the Tileset editor's): no frame list typed on a node.
        const anims = new Map(library('spriteAnimAssets').map((a: any) => [a.id, a.name]));
        expect([...anims.values()].sort()).toEqual(['Bat', 'Diamond', 'Ruin Guard', 'Warrior']);
        const sprites = nodes().filter(n => n.type === 'animatedSprite');
        expect(sprites.length).toBeGreaterThan(20);
        for (const s of sprites) {
            const viaAsset = !!s.animationSetId && anims.has(s.animationSetId);
            const viaTile = s.animation?.frameSource === 'tile' && !s.animation.frames?.length;
            expect(viaAsset || viaTile, s.name).toBe(true);
        }
        // The pickups' and the bat's bob is in their animations (per-frame pivots), not in a script.
        const pivots = (name: string, clip: string) => library('spriteAnimAssets').find((a: any) => a.name === name)
            .set.clips.find((c: any) => c.name === clip).frames.map((f: any) => f.pivot?.[1]);
        expect(new Set(pivots('Diamond', 'spin')).size).toBeGreaterThan(2);
        expect(new Set(pivots('Bat', 'fly')).size).toBeGreaterThan(2);
        const source = (name: string) => library('scripts').find((s: any) => s.name === name).source as string;
        expect(source('DuskPickup')).not.toMatch(/setPosition/);
        expect(source('DuskBat')).not.toMatch(/setPosition|this\.movement\s*=|this\.oneWayPlatforms\s*=|this\.flipSprites\s*=/);
        // The nodes a script meets are inspector fields (NodeName), not names in its code.
        for (const name of ['DuskBat', 'DuskGuard', 'DuskPlayer', 'DuskPickup', 'DuskCheckpoint']) expect(source(name), name).not.toMatch(/@find\(/);
    });

    it('walks the guard along its route until it sees the player', () => {
        const { scene, player } = play([BAT_1, BAT_2]);
        player.teleport(5, 4);
        const guard = nthIn(scene, GUARD) as CharacterBody2DNode & Record<string, any>;
        const brain = guard.children.find(c => c instanceof ControllerNode) as ControllerNode;
        let minX = Infinity, maxX = -Infinity;
        run(scene, 9, () => { minX = Math.min(minX, guard.position[0]); maxX = Math.max(maxX, guard.position[0]); });
        expect(brain.behaviorState).toBe('Patrol');
        expect(minX).toBeLessThan(41.5);
        expect(maxX).toBeGreaterThan(47.5);
        expect(guard.position[1]).toBeCloseTo(2, 2);
    });

    it('chases the player up the staircase by jumping, and walks home when the player is gone', () => {
        const { scene, player } = play([BAT_1, BAT_2]);
        const guard = nthIn(scene, GUARD) as CharacterBody2DNode & Record<string, any>;
        const brain = guard.children.find(c => c instanceof ControllerNode) as ControllerNode;
        // The player stands on the pillar top (y 8), at its edge: in sight of the floor once the guard turns
        // its way (further in, the pillar's corner hides the player from below).
        player.teleport(50.5, 8);
        let chased = false, jumped = false, top = 0;
        run(scene, 12, () => {
            chased ||= brain.behaviorState === 'Chase';
            jumped ||= brain.path.actions.includes('jump') && guard.justJumped;
            top = Math.max(top, guard.isGrounded ? guard.position[1] : 0);
        });
        expect(chased).toBe(true);
        expect(jumped).toBe(true);
        // Up the plank (5) and onto the pillar (8).
        expect(top).toBeGreaterThan(7.9);
        // Gone: the player is far away in the Gate. The guard searches, then goes home and patrols again.
        player.teleport(5, 4);
        run(scene, 20);
        expect(brain.behaviorState).toBe('Patrol');
        expect(guard.distanceFromHome).toBeLessThan(5);
        expect(guard.position[1]).toBeCloseTo(2, 2);
    });

    it('wakes a bat that flies over the pillar, not through it, after the player', () => {
        const { scene, player } = play([GUARD, BAT_2]);
        const bat = nthIn(scene, BAT_1) as CharacterBody2DNode & Record<string, any>;
        const brain = bat.children.find(c => c instanceof ControllerNode) as ControllerNode;
        // Seen from the plank, then the player drops behind the pillar.
        player.teleport(46, 5);
        run(scene, 2.5);
        expect(bat.isAwake).toBe(true);
        player.teleport(58, 2);
        let inside = false, flew = false, closest = Infinity;
        run(scene, 6, () => {
            const x = bat.position[0], y = bat.position[1];
            inside ||= x > 50.6 && x < 54.4 && y < 7.9;
            flew ||= brain.path.actions.length > 1 && brain.path.actions.every(a => a === 'fly');
            closest = Math.min(closest, Math.hypot(x - player.position[0], y - player.position[1]));
        });
        expect(flew).toBe(true);
        expect(inside).toBe(false);
        expect(closest).toBeLessThan(2.5);
    });

    it("faces a bat the way it flies, its art facing left, and toward the player as it reels from a hit", () => {
        // The Bat art faces left: the template's DuskBat field says so (set in its inspector).
        const tpl = library('templates').find((t: any) => t.name === 'Bat');
        expect(tpl.nodeJson.scriptVars.artFacesLeft).toBe(true);
        const { scene, player } = play([GUARD, BAT_2]);
        const bat = nthIn(scene, BAT_1) as CharacterBody2DNode & Record<string, any>;
        const sprite = bat.children.find(c => c.name === 'Sprite') as any;
        player.teleport(46, 5);
        run(scene, 2.5);
        expect(bat.isAwake).toBe(true);
        const seen = { right: 0, left: 0, wrong: 0, watching: 0, turnedAway: 0 };
        const chase = (seconds: number) => run(scene, seconds, () => {
            const vx = bat.velocity2D[0];
            const toPlayer = player.position[0] - bat.position[0];
            if (bat.isSwooping || bat.isHurt) {
                // Backing off before the lunge, or reeling from a hit: still facing the player (flipped when it is right).
                if (Math.abs(toPlayer) > 0.5) { seen.watching++; if (sprite.flipX !== toPlayer > 0) seen.turnedAway++; }
                return;
            }
            if (Math.abs(vx) < 1) return;
            if (vx > 0) seen.right++; else seen.left++;
            // Left-facing art, so flying right is the mirrored one.
            if (sprite.flipX !== vx > 0) seen.wrong++;
        });
        player.teleport(58, 2);
        chase(4);
        player.teleport(40, 2);
        chase(4);
        expect(seen.right).toBeGreaterThan(10);
        expect(seen.left).toBeGreaterThan(10);
        // A frame at a turn may lag the turn by one update.
        expect(seen.wrong).toBeLessThanOrEqual(2);
        expect(seen.turnedAway).toBeLessThanOrEqual(1);
        // Struck from its right, it is knocked back left but keeps facing the player (mirrored: the player is right).
        player.teleport(bat.position[0] + 1.5, bat.position[1]);
        run(scene, FRAME);
        bat.takeHit(1, player);
        run(scene, 0.1);
        expect(bat.isHurt).toBe(true);
        expect(bat.velocity2D[0]).toBeLessThan(0);
        expect(sprite.flipX).toBe(true);
    });

    it('wakes a bat that swoops through the plank to bite, and that the sword combo kills', () => {
        const { scene, player } = play([GUARD]);
        run(scene, 0.3);
        // Under the plank Bat 1 hangs over: it has to fly through it to reach the player.
        player.teleport(43, 2);
        const p = player as any;
        // Held on to, not looked up again: once it is gone, the other bat is the first one named Bat.
        const bat1 = nthIn(scene, BAT_1);
        const alive = () => !!bat1.scene && !bat1.markForRemoval;
        let bitten = false, swing = 0;
        run(scene, 9, (t) => {
            bitten ||= p.health < p.maxHealth;
            const bat = alive() ? bat1 : null;
            if (!bitten || !bat || t - swing < 0.25) return;
            const dx = bat.worldPosition[0] - player.worldPosition[0];
            if (Math.hypot(dx, bat.worldPosition[1] - player.worldPosition[1] - 1) > 2.6) return;
            player.facing = dx;
            p._attack();
            swing = t;
        });
        expect(bitten).toBe(true);
        expect(alive()).toBe(false);
        expect(p.diamonds).toBe(1);
        expect(p.isDead).toBe(false);
        scene.stop?.();
    });

    it('saves at a lamp: a load puts back the diamonds, the dash and the lamp, without what was taken, at the lamp', async () => {
        // The host a running game has: every visit is built from the authored scene through the save session.
        const store = createMemorySaveStore();
        resetSaveSession();
        setSaveStore(store, { gameVersion: 0 });
        const prevEngine = (CleoEngine as any)._instance;
        const engine: any = { scene: null, timeSinceStart: 0 };
        (CleoEngine as any)._instance = engine;
        const sceneId = manifest().mainSceneId;
        const build = () => {
            const scene = new Scene();
            // What Play and Publish add to the scene file: each script's @save fields (a game ships no schema).
            const json = structuredClone(sceneFile());
            injectSaveFields(json.scene);
            parseRuntimeScene(scene, json, sceneId, true);
            scene.ai = new AISystem();
            scene.ai.setScene(scene);
            for (const n of [GUARD, BAT_1, BAT_2].map(ref => nthIn(scene, ref))) if (n) scene.removeNode(n);
            engine.scene = scene;
            scene.start();
            return scene;
        };
        setGameHost({ loadScene: () => { build(); }, currentSceneName: () => 'Duskwell', sceneNames: () => ['Duskwell'] });
        const settle = () => new Promise(resolve => setTimeout(resolve, 20));
        // A pickup is told by where it stands: one taken is gone, and the next of its name moves up.
        const at = (scene: Scene, ref: Ref) => [...nthIn(scene, ref).worldPosition] as number[];
        const diamondAt = (scene: Scene, x: number, y: number) => {
            for (let i = 0; ; i++) {
                const d = nthIn(scene, ['Diamond', i]);
                if (!d) return null;
                if (Math.hypot(d.worldPosition[0] - x, d.worldPosition[1] - y) < 0.01) return d;
            }
        };
        const take = (scene: Scene, player: any, where: number[]) => {
            player.teleport(where[0], where[1]);
            run(scene, 0.2);
        };
        try {
            let scene = build();
            let player = scene.findNode('Player') as any;
            await settle();   // the title screen looks for a save (there is none: it lets the game start)
            run(scene, 0.3);
            const first = at(scene, DIAMOND_1), second = at(scene, DIAMOND_2);
            take(scene, player, first);
            take(scene, player, at(scene, ['Dash Relic', 0]));
            expect([player.diamonds, player.hasDash]).toEqual([1, true]);
            // The Long Hall's lamp: lit, the respawn point, and a save.
            const lamp = lampFoot(scene, LAMP_2);
            player.teleport(lamp[0], lamp[1]);
            run(scene, 0.3);
            await settle();
            expect((await store.list()).map(s => s.slot)).toEqual(['auto']);
            // After the save: another diamond, which the load takes back.
            take(scene, player, second);
            expect(player.diamonds).toBe(2);

            await SaveGame.load('auto');
            scene = engine.scene;
            player = scene.findNode('Player') as any;
            run(scene, 0.1);
            expect(player.wasRestored).toBe(true);
            expect([player.diamonds, player.hasDash]).toEqual([1, true]);
            expect(diamondAt(scene, first[0], first[1])).toBeFalsy();
            expect(scene.findNode('Dash Relic')).toBeFalsy();
            expect(diamondAt(scene, second[0], second[1])).toBeTruthy();
            expect(player.position[0]).toBeCloseTo(lamp[0], 1);
            // The Long Hall's lamp (the second checkpoint marker) came back lit; the first was never reached.
            expect(nthIn(scene, LAMP_2)._lit).toBe(true);
            expect(nthIn(scene, LAMP_1)._lit).toBe(false);
            // Loaded from a save: the title screen stays away.
            expect((scene.findNode('Title') as any).isOpen).toBe(false);
            scene.stop?.();
        } finally {
            setGameHost(null);
            setSaveStore(null);
            resetSaveSession();
            (CleoEngine as any)._instance = prevEngine;
        }
    });

    it('respawns a player who fell out of the world, whole, at the last checkpoint', () => {
        const { scene, player } = play([GUARD, BAT_1, BAT_2]);
        run(scene, 0.3);
        // Light the Long Hall's lamp, then step off the pit's edge.
        const lamp = lampFoot(scene, LAMP_2);
        player.teleport(lamp[0], lamp[1]);
        run(scene, 0.3);
        player.teleport(64.5, 2);
        run(scene, 4);
        expect((player as any).isDead).toBe(false);
        expect((player as any).health).toBe((player as any).maxHealth);
        // Back at the lamp, on the ground under it or at its foot: not still falling out of the world.
        expect(player.position[0]).toBeCloseTo(lamp[0], 3);
        expect(player.position[1]).toBeLessThanOrEqual(lamp[1] + 0.02);
        expect(player.position[1]).toBeGreaterThan(1.9);
        scene.stop?.();
    });

    it('words a pickup in the player\'s language, its button a key cap the UI draws for what they play with', () => {
        // The player says what it collected (dusk:Collected); the HUD shows the strings' message for it, fading in and
        // out. `<action=Dash>` is drawn by the UI layer as the key, the pad's button or the on-screen button.
        const { scene, player } = play([GUARD, BAT_1, BAT_2]);
        const p = player as any;
        const notice = scene.findNode('Notice') as UITextNode;
        try {
            run(scene, 0.1);
            p.collect('dash');
            expect([notice.textKey, notice.richText, notice.displayText]).toEqual(['notice.dash', true, 'Dash: <action=Dash>']);
            run(scene, 0.5);
            expect(notice.opacity).toBe(1);
            setUILocale('es');
            expect(notice.displayText).toBe('Embestida: <action=Dash>');
            // The message goes after its seconds.
            run(scene, 3);
            expect(notice.opacity).toBe(0);
        } finally {
            scene.stop?.();
        }
    });

    it('shows the player on the HUD from what the player sends: health, diamonds, a lamp lit', () => {
        const { scene, player } = play([GUARD, BAT_1, BAT_2]);
        const p = player as any;
        // Health: a List of Health Pips, lit up to the health left. Diamonds: a keyed count, its plural the language's.
        const pips = () => (scene.findNode('Health') as UIListNode).entries.map(e => e.style);
        const count = () => (scene.findNode('Count') as UITextNode).displayText;
        const full = (lit: number) => Array.from({ length: p.maxHealth }, (_, i) => i < lit ? 'Pip' : 'Pip Empty');
        try {
            run(scene, FRAME);
            expect(pips()).toEqual(full(p.maxHealth));
            expect(count()).toBe('0 diamonds');
            p.collect('diamond', 1);
            expect(count()).toBe('1 diamond');
            p.collect('diamond', 1);
            expect(count()).toBe('2 diamonds');
            setUILocale('es');
            expect(count()).toBe('2 diamantes');
            setUILocale('en');
            p.takeHit(1, null);
            expect(pips()).toEqual(full(p.maxHealth - 1));
            // The Long Hall's lamp.
            const lamp = lampFoot(scene, LAMP_2);
            player.teleport(lamp[0], lamp[1]);
            run(scene, 0.3);
            expect((scene.findNode('Notice') as UITextNode).displayText).toBe('Checkpoint');
            expect(pips()).toEqual(full(p.maxHealth));
        } finally {
            scene.stop?.();
        }
    });

    it('names the title\'s shortcuts as key caps, in the player\'s language', () => {
        const { scene } = play([GUARD, BAT_1, BAT_2]);
        try {
            const title = scene.findNode('Title') as any;
            title.open();
            expect(title.isOpen).toBe(true);
            const hint = scene.findNode('Title')!.find('Hint') as UITextNode;
            expect([hint.richText, hint.displayText]).toEqual([true, '<action=Jump> Continue   ·   <action=Dash> New game']);
            const buttons = ['Continue', 'New Game'].map(n => scene.findNode('Title')!.find(n) as UIButtonNode);
            expect(buttons.map(b => b.displayLabel)).toEqual(['Continue', 'New game']);
            setUILocale('es');
            expect(buttons.map(b => b.displayLabel)).toEqual(['Continuar', 'Partida nueva']);
            title.close();
        } finally {
            scene.stop?.();
        }
    });

    it('pauses on Escape, and its menu picks the language and the text size', () => {
        const { scene } = play([GUARD, BAT_1, BAT_2]);
        const menu = scene.findNode('Pause Menu') as any;
        try {
            run(scene, FRAME);
            // The UI map's Pause (Escape, a pad's Start).
            input.tap('Pause');
            run(scene, FRAME);
            expect(menu.isOpen).toBe(true);
            // A Language Option per language, the one on now Chosen.
            const languages = menu.find('Languages') as UIListNode;
            const options = languages.entries as UIButtonNode[];
            expect(options.map(o => [o.displayLabel, o.style])).toEqual([['English', 'Chosen'], ['Español', 'Small Button']]);
            options[1].press();
            expect(UI.locale).toBe('es');
            expect(options.map(o => o.style)).toEqual(['Small Button', 'Chosen']);
            expect((menu.find('Resume') as UIButtonNode).displayLabel).toBe('Seguir');
            // The text size slider is the player's text size.
            (menu.find('Slider') as UISliderNode).setValueFromFraction(1);
            expect(UI.textScale).toBe(1.5);
            menu.close();
            expect(menu.isOpen).toBe(false);
        } finally {
            if (menu.isOpen) menu.close();
            scene.stop?.();
        }
    });
});
