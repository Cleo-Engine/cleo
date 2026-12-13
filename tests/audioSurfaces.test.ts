import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { vec3 } from 'gl-matrix';
import {
    impactLevel, parseSoundChoice, parseSurface, resolveSurfaceId, stepLevel, surfaceLibrary, SurfaceLibrary, surfaceSampleIds,
} from '../src/audio/surfaces';
import { OneShots, ONE_SHOTS_PER_SAMPLE } from '../src/audio/oneShots';
import { ImpactGate } from '../src/audio/impacts';
import { playFootstep } from '../src/audio/footsteps';
import { AudioManager } from '../src/audio/audioManager';
import { Node } from '../src/core/scene/nodes/node';
import { ColliderNode } from '../src/core/scene/nodes/colliderNode';
import { FootstepsNode } from '../src/core/scene/nodes/footstepsNode';
import { WaterVolumeNode } from '../src/core/scene/nodes/waterVolumeNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { TerrainMaterial } from '../src/graphics/material';
import { PhysicsSystem } from '../src/physics/physicsSystem';
import { TEST_PHYSICS } from './helpers/testPhysics';

/**
 * Surfaces: the data and its tolerant parse, the library, the resolver's order (water, the collider struck, the
 * landscape, the default), the one-shot voices footsteps and impacts play through, the impact caps, the fields that
 * name a surface, and a real fall: a crate dropped on a floor knocks once.
 */

const WOOD = { id: 'wood', name: 'Wood', footsteps: { sampleId: 'step-wood', slice: '*' }, impacts: { sampleId: 'knock', volume: -3 }, impactMinSpeed: 1.5 };
const GRASS = { id: 'grass', name: 'Grass', footsteps: { sampleId: 'step-grass' } };
const WATER = { id: 'water', name: 'Water', footsteps: { sampleId: 'splash' } };

describe('surface data', () => {
    it('reads a surface from anything, and drops what is not one', () => {
        expect(parseSurface(null)).toBeNull();
        expect(parseSurface({ name: 'No id' })).toBeNull();
        const s = parseSurface({ ...WOOD, color: 'red', impactFullSpeed: 0.2 })!;
        expect(s.name).toBe('Wood');
        expect(s.footsteps).toEqual({ sampleId: 'step-wood', slice: '*', volume: 0, pitchVariation: 0, volumeVariation: 0 });
        expect(s.impacts!.volume).toBe(-3);
        // The full speed is never at or under the minimum.
        expect(s.impactFullSpeed).toBeGreaterThan(s.impactMinSpeed);
        expect(s.color).toBeUndefined();
        expect(parseSoundChoice({ slice: 'x' })).toBeUndefined();
        expect(parseSoundChoice({ sampleId: 's', volume: 99, pitchVariation: -4, volumeVariation: 3 }))
            .toEqual({ sampleId: 's', slice: '', volume: 12, pitchVariation: 0, volumeVariation: 1 });
        expect(surfaceSampleIds(s)).toEqual(['step-wood', 'knock']);
    });

    it('is silent under its minimum speed, full at its full speed, and a step as loud as the pace', () => {
        expect(impactLevel(0.5, 1, 8)).toBe(0);
        expect(impactLevel(8, 1, 8)).toBe(1);
        expect(impactLevel(20, 1, 8)).toBe(1);
        const mid = impactLevel(2.75, 1, 8);
        expect(mid).toBeGreaterThan(0.25);
        expect(mid).toBeLessThan(1);
        expect(stepLevel(0, 0.35, 5)).toBeCloseTo(0.35);
        expect(stepLevel(5, 0.35, 5)).toBe(1);
        expect(stepLevel(2.5, 0.35, 5)).toBeCloseTo(0.675);
    });
});

describe('the surface library and resolver', () => {
    const lib = new SurfaceLibrary();
    beforeEach(() => lib.configure([WOOD, GRASS, WATER, { name: 'bad' }], 'grass'));

    it('keeps the surfaces by id and name, and a default only it has', () => {
        expect(lib.size).toBe(3);
        expect(lib.byName('WOOD')!.id).toBe('wood');
        expect(lib.defaultId).toBe('grass');
        expect(lib.anyImpacts).toBe(true);
        lib.setDefault('missing');
        expect(lib.defaultId).toBeNull();
        lib.configure([GRASS]);
        expect(lib.anyImpacts).toBe(false);
    });

    const node = (nodeType: string, surface: string | null, parent: any = null) => ({ nodeType, surface, parent });
    const scene = (water: { soundSurface: string | null; depth: number }[] = [], ground: string | null = null) => ({
        waterVolumes: water.map(w => ({ soundSurface: w.soundSurface, depthAt: () => w.depth })),
        landscapes: [{ surfaceAt: () => ground }],
    });

    it('answers water first, then the collider struck, then the landscape, then the default', () => {
        const crate = node('collider', 'wood');
        const mesh = node('model', null, crate);
        const p = [0, 0, 0];
        // A deep enough wade is water, whatever was stood on.
        expect(resolveSurfaceId(scene([{ soundSurface: 'water', depth: 0.2 }]), p, mesh, lib)).toBe('water');
        // Ankle-high is not.
        expect(resolveSurfaceId(scene([{ soundSurface: 'water', depth: 0.01 }]), p, mesh, lib)).toBe('wood');
        // The nearest collider up from what was struck.
        expect(resolveSurfaceId(scene(), p, mesh, lib)).toBe('wood');
        // The landscape when the hit was it (null), or for a point alone.
        expect(resolveSurfaceId(scene([], 'wood'), p, null, lib)).toBe('wood');
        expect(resolveSurfaceId(scene([], 'wood'), p, undefined, lib)).toBe('wood');
        // Something struck that names no surface is not the ground under it: the default.
        expect(resolveSurfaceId(scene([], 'wood'), p, node('collider', null), lib)).toBe('grass');
        // An id the library lacks is no answer.
        expect(resolveSurfaceId(scene(), p, node('collider', 'gone'), lib)).toBe('grass');
    });
});

/** A sample that keeps its voices in a map, for the one-shots. */
class FakeSample {
    public settings = { volume: 0.8, pan: 0.25 };
    public slices = [{ name: 'a', start: 0, end: 1 }, { name: 'b', start: 1, end: 2 }];
    public voices = new Map<number, { alive: boolean; volume: number; rate: number; position?: number[]; pan?: number; slice?: string; stolen?: boolean }>();
    private _next = 1;
    play(slice?: string) { const id = this._next++; this.voices.set(id, { alive: true, volume: 1, rate: 1, slice }); return id; }
    voiceAlive(id: number) { return !!this.voices.get(id)?.alive; }
    stopVoice(id: number) { const v = this.voices.get(id); if (v) { v.alive = false; v.stolen = true; } }
    setVoiceLoop() {}
    setVoiceVolume(id: number, v: number) { this.voices.get(id)!.volume = v; }
    setVoiceRate(id: number, r: number) { this.voices.get(id)!.rate = r; }
    setVoiceSpatial() {}
    setVoicePosition(id: number, x: number, y: number, z: number) { this.voices.get(id)!.position = [x, y, z]; }
    setVoicePan(id: number, pan: number) { this.voices.get(id)!.pan = pan; }
    fadeSliceEnd() {}
}

describe('one-shots', () => {
    it('play placed or unplaced, at their own level, and steal the oldest past the cap', () => {
        const sample = new FakeSample();
        const shots = new OneShots(id => (id === 's' ? sample as never : undefined));
        expect(shots.play('missing', null)).toBeNull();
        const placed = shots.play('s', [1, 2, 3], { volume: 0.5 })!;
        expect(sample.voices.get(placed)).toMatchObject({ volume: 0.4, position: [1, 2, 3] });
        const flat = shots.play('s', null)!;
        expect(sample.voices.get(flat)!.pan).toBe(0.25);
        for (let i = 0; i < ONE_SHOTS_PER_SAMPLE; i++) shots.play('s', null);
        expect(shots.active('s')).toBe(ONE_SHOTS_PER_SAMPLE);
        expect(sample.voices.get(placed)!.stolen).toBe(true);
        expect(sample.voices.get(flat)!.stolen).toBe(true);
    });

    it('take a random slice, never the one before, and vary pitch and level', () => {
        const sample = new FakeSample();
        const shots = new OneShots(() => sample as never);
        const picks: string[] = [];
        let r = 0;
        const random = () => (r = (r + 0.37) % 1);
        for (let i = 0; i < 6; i++) picks.push(sample.voices.get(shots.play('s', null, { slice: '*', random })!)!.slice!);
        for (let i = 1; i < picks.length; i++) expect(picks[i]).not.toBe(picks[i - 1]);
        const id = shots.play('s', null, { pitchVariation: 12, volumeVariation: 0.5, random: () => 1 })!;
        expect(sample.voices.get(id)!.rate).toBeCloseTo(2);
        expect(sample.voices.get(id)!.volume).toBeCloseTo(0.4);
    });
});

describe('the impact caps', () => {
    it('keep a moving body quiet for its cooldown, never a static one, and a frame to its share', () => {
        const gate = new ImpactGate(0.08, 3);
        const crate = {}, ball = {};
        expect(gate.allow([crate], 0)).toBe(true);
        expect(gate.allow([crate], 0.05)).toBe(false);
        // The floor it struck is not tracked: another crate on it sounds at once.
        expect(gate.allow([ball], 0.05)).toBe(true);
        expect(gate.allow([crate], 0.1)).toBe(true);
        const gate2 = new ImpactGate(0.08, 2);
        expect(gate2.allow([{}], 1)).toBe(true);
        expect(gate2.allow([{}], 1.001)).toBe(true);
        expect(gate2.allow([{}], 1.002)).toBe(false);
        expect(gate2.allow([{}], 1.05)).toBe(true);
    });
});

describe('what names a surface', () => {
    it('a collider saves its surface and its impact switch only when set', async () => {
        const plain = new ColliderNode('Plain');
        const saved = (await plain.serialize() as any).collider;
        expect('surface' in saved).toBe(false);
        expect('impactSounds' in saved).toBe(false);
        const crate = new ColliderNode('Crate');
        crate.surface = 'wood';
        crate.impactSounds = false;
        const json = await crate.serialize() as any;
        expect(json.collider).toMatchObject({ surface: 'wood', impactSounds: false });
        const root = new Node('root');
        parseNodeJson(root, json);
        const back = root.children[0] as ColliderNode;
        expect(back.surface).toBe('wood');
        expect(back.impactSounds).toBe(false);
    });

    it('water and a landscape material carry theirs', async () => {
        const pond = new WaterVolumeNode('Pond', { soundSurface: 'water' });
        const json = await pond.serialize() as any;
        expect(json.waterVolume.soundSurface).toBe('water');
        expect(new WaterVolumeNode('Pond', json.waterVolume).soundSurface).toBe('water');

        const tm = TerrainMaterial.Create('pbr', {});
        expect('groundSoundSurface' in tm.serialize()).toBe(false);
        tm.groundSoundSurface = 'grass';
        tm.slots.push({ ...TerrainMaterial.parseSlot({ name: 'Rock' }), soundSurface: 'stone' });
        const back = TerrainMaterial.parse(tm.serialize());
        expect(back.groundSoundSurface).toBe('grass');
        expect(back.slots[0].soundSurface).toBe('stone');
    });

    it('a Footsteps node keeps its settings through a save', async () => {
        const feet = new FootstepsNode('Feet', { event: 'step', fallbackSurface: 'grass', volume: 0.5, fullSpeed: 4, enabled: false });
        const json = await feet.serialize() as any;
        const root = new Node('root');
        parseNodeJson(root, json);
        const back = root.children[0] as FootstepsNode;
        expect(back).toBeInstanceOf(FootstepsNode);
        expect([back.event, back.fallbackSurface, back.volume, back.fullSpeed, back.enabled]).toEqual(['step', 'grass', 0.5, 4, false]);
    });
});

describe('a footstep', () => {
    let played: { sampleId: string; position: ArrayLike<number> | null; options: any }[];
    beforeEach(() => {
        surfaceLibrary.configure([WOOD, GRASS, WATER], 'grass');
        played = [];
        vi.spyOn(AudioManager.Instance, 'playAt').mockImplementation(((sampleId: string, position: any, options: any) => {
            played.push({ sampleId, position, options }); return 1;
        }) as any);
    });
    afterEach(() => { vi.restoreAllMocks(); surfaceLibrary.configure([]); });

    /** A node in a stub scene whose ground ray strikes `struck` (a node, null for the landscape, undefined for nothing). */
    const walker = (struck: any, ground: string | null = null, soundsEnabled = true) => {
        const feet = new FootstepsNode('Feet', { quietVolume: 0.5, fullSpeed: 4 });
        const scene: any = {
            soundsEnabled, waterVolumes: [], landscapes: [{ surfaceAt: () => ground }],
            physics: { raycast: (from: vec3, to: vec3) => (struck === undefined ? null : { point: vec3.fromValues(from[0], 0, from[2]), node: struck }) },
        };
        (feet as any)._scene = scene;
        return feet;
    };

    it('sounds like the collider stood on, at the point struck, as loud as the pace', () => {
        const deck = new ColliderNode('Deck');
        deck.surface = 'wood';
        const feet = walker(deck);
        expect(feet.step({ speed: 2 })!.id).toBe('wood');
        expect(played[0].sampleId).toBe('step-wood');
        expect([...played[0].position!]).toEqual([0, 0, 0]);
        expect(played[0].options.volume).toBeCloseTo(0.75);
        expect(played[0].options.slice).toBe('*');
    });

    it('takes the landscape where it struck it, the fallback, then the default; and is silent while authoring', () => {
        expect(walker(null, 'wood').step()!.id).toBe('wood');
        const plain = new ColliderNode('Plain');
        const feet = walker(plain);
        feet.fallbackSurface = 'water';
        expect(feet.step()!.id).toBe('water');
        expect(walker(plain).step()!.id).toBe('grass');
        expect(walker(plain, null, false).step()).toBeNull();
        expect(playFootstep(new Node('loose'))).toBeNull();
    });
});

describe('an impact, in a real fall', () => {
    afterEach(() => { vi.restoreAllMocks(); surfaceLibrary.configure([]); });

    it('a crate dropped on a floor knocks once, as loud as it fell', () => {
        surfaceLibrary.configure([WOOD], null);
        const played: any[] = [];
        vi.spyOn(AudioManager.Instance, 'playAt').mockImplementation(((sampleId: string, position: any, options: any) => {
            played.push({ sampleId, options }); return 1;
        }) as any);
        const box = (w: number, h: number, d: number) => ({ type: 'box', width: w, height: h, depth: d, offset: [0, 0, 0], rotation: [0, 0, 0] });
        const root = new Node('root');
        parseNodeJson(root, { type: 'collider', name: 'Floor', id: 'floor', position: [0, -0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], collider: { mass: 0, shapes: [box(20, 1, 20)] } });
        parseNodeJson(root, { type: 'collider', name: 'Crate', id: 'crate', position: [0, 3, 0], rotation: [0, 0, 0], scale: [1, 1, 1], children: [], collider: { mass: 1, shapes: [box(1, 1, 1)], surface: 'wood' } });
        const p = new PhysicsSystem({ gravity: [0, -9.81, 0], backend: TEST_PHYSICS });
        p.initialize();
        const nodes: Node[] = [];
        root.children.forEach(n => nodes.push(n));
        const scene: any = { nodes, landscapes: [], waterVolumes: [], tilemaps: [], activeCamera: null, physics: p, soundsEnabled: true };
        (p as any)._scene = scene;
        for (const n of nodes) { (n as any)._hasStarted = true; (n as any)._scene = scene; }
        let t = 0;
        vi.spyOn(performance, 'now').mockImplementation(() => t * 1000);
        for (; t < 2.5; t += 1 / 60) { p.update(1 / 60); root.updateTransforms(); }
        expect(played.length).toBeGreaterThanOrEqual(1);
        expect(played[0].sampleId).toBe('knock');
        // Fell 2.5 m: about 7 m/s, near the full level, less the choice's -3 dB.
        expect(played[0].options.volume).toBeGreaterThan(0.4);
        expect(played[0].options.volume).toBeLessThanOrEqual(Math.pow(10, -3 / 20) + 1e-9);
    });
});
