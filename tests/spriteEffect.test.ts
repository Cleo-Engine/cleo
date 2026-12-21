import { describe, it, expect, afterEach } from 'vitest';
import './helpers/features';
import { Scene } from '../src/core/scene/scene';
import { Node } from '../src/core/scene/nodes/node';
import { DecalNode } from '../src/core/scene/nodes/decalNode';
import { SpriteEffectNode, SPRITE_EFFECT_FINISHED } from '../src/core/scene/nodes/spriteEffectNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import { authoring } from '../src/core/eventBus';
import {
    SpriteEffect, defaultSpriteEffect, parseSpriteEffect, serializeSpriteEffect, spriteEffectDuration, spriteEffectTextureIds,
} from '../src/particles/spriteEffect';
import { spriteEffectCentre, spriteEffectExtent, spriteEffectSystem } from '../src/particles/spriteEffectSystem';
import { parseParticleSystem } from '../src/particles/particleSystemAsset';
import { clearAssetTable, registerAssetTable, resolveAsset } from '../src/core/properties/fieldRefs';
import { typeFromAnnotation } from '../src/core/properties/types';
import '../src/core/properties/assetKinds';

// A sprite effect: one baked flipbook played in place (a fire, a plume, a spray), drawn by the particle renderer as a
// single still particle so it takes the scene's light as its bake allows, and, for a liquid, a stain laid under it.

const smoke = () => parseSpriteEffect({
    textureId: 'fx_flipbook', columns: 8, rows: 8, frames: 64, fps: 32, loop: true, size: 2, aspect: 0.5, pivot: [0.5, 0],
    lighting: 'sixWay', sixWayPositiveTextureId: 'fx_pos', sixWayNegativeTextureId: 'fx_neg', color: [0.4, 0.4, 0.42],
    castShadow: true,
});

const blood = () => parseSpriteEffect({
    textureId: 'fx_flipbook', columns: 4, rows: 4, frames: 16, fps: 16, loop: false, size: 1, pivot: [0.5, 0.1],
    lighting: 'surface', albedoTextureId: 'fx_albedo', normalTextureId: 'fx_normal', ormTextureId: 'fx_orm', metallic: 0, roughness: 0.4,
    stain: { colorTextureId: 'fx_decal', normalTextureId: 'fx_decal_normal', ormTextureId: 'fx_decal_orm', columns: 4, rows: 2,
        frames: 8, fps: 8, size: [1.2, 0.8], offset: [0.3, -0.1], albedoOpacity: 0.6, lifetime: 2 },
});

afterEach(() => { authoring.enabled = false; clearAssetTable(); });

describe('the effect', () => {
    it('reads anything, keeping what makes sense', () => {
        const d = parseSpriteEffect({ columns: -3, frames: 999, size: 'big', lighting: 'neon', blend: 'additive', stain: { size: [1, 1] } });
        expect(d.columns).toBe(1);
        expect(d.frames).toBe(1);
        expect(d.size).toBe(defaultSpriteEffect().size);
        expect(d.lighting).toBe('unlit');
        expect(d.blend).toBe('additive');
        expect(d.stain).toBeNull(); // no colour atlas, no stain
    });

    it('round-trips through its JSON', () => {
        const d = blood();
        expect(parseSpriteEffect(JSON.parse(JSON.stringify(serializeSpriteEffect(d))))).toEqual(d);
        expect(spriteEffectDuration(d)).toBe(1);
        expect(spriteEffectTextureIds(d)).toEqual(['fx_flipbook', 'fx_albedo', 'fx_normal', 'fx_orm', 'fx_decal', 'fx_decal_normal', 'fx_decal_orm']);
    });

    it('caps frames at what a multi-view atlas holds per view, and reads an older bake\'s rings as one view', () => {
        const d = parseSpriteEffect({ columns: 8, rows: 8, frames: 64, views: { octahedral: 4 } });
        expect(d.views).toEqual({ octahedral: 4 });
        expect(d.frames).toBe(4);
        const old = parseSpriteEffect({ columns: 8, rows: 8, frames: 7, views: { ring: 8, top: true } });
        expect(old.views).toBeNull();
        expect(old.frames).toBe(7);
    });
});

describe('drawn as one particle', () => {
    it('faces the camera on a card standing on its foot, sized by its longer side', () => {
        const d = smoke();
        expect(spriteEffectExtent(d)).toEqual([1, 2]);
        // Pivot at the bottom centre: the quad's centre is half its height up.
        expect(spriteEffectCentre(d)).toEqual([0, 1]);
        const sys = parseParticleSystem(spriteEffectSystem(d));
        const e = sys.emitters[0];
        expect(e.capacity).toBe(1);
        // Facing the camera by default, its particle at the foot it leans back from: never under the ground.
        expect(e.render.alignment).toBe('camera');
        expect(e.render.pivot).toEqual([0.5, 0]);
        expect(e.init.find(m => m.type === 'shape')!.params.offset).toEqual([0, 0, 0]);
        // Its bounds hold the card however it leans: from the ground to its height, out as far as its top corner.
        expect(sys.bounds.center).toEqual([0, 1, 0]);
        sys.bounds.extents.forEach((e, i) => expect(e).toBeCloseTo([Math.hypot(0.5, 2), 1, Math.hypot(0.5, 2)][i], 6));
        // Upright on request: turned about the vertical only, still standing on its foot.
        expect(parseParticleSystem(spriteEffectSystem({ ...d, facing: 'upright' })).emitters[0].render.alignment).toBe('vertical');
        expect(e.render.lit).toBe(true);
        expect(e.render.shading).toBe('sixWay');
        expect(e.render.sixWayPositiveTextureId).toBe('fx_pos');
        expect(e.render.flipbook).toMatchObject({ columns: 8, rows: 8, frames: 64, mode: 'fps', fps: 32, randomStart: true });
        expect(e.render.aspect).toBe(0.5);
        expect(e.init.find(m => m.type === 'color')!.params.colorA).toEqual([0.4, 0.4, 0.42, 1]);
    });

    it('plays a one-shot over its particle\'s life, and draws a liquid\'s surface maps', () => {
        const e = parseParticleSystem(spriteEffectSystem(blood())).emitters[0];
        expect(e.render.flipbook.mode).toBe('life');
        expect(e.init.find(m => m.type === 'lifetime')!.params.range).toEqual([1, 1]);
        expect(e.render.textureId).toBe('fx_albedo');
        expect(e.render.normalTextureId).toBe('fx_normal');
        expect(e.render.roughness).toBeCloseTo(0.4);
    });

    it('faces the camera with a multi-view bake, so the views follow it round', () => {
        const d = parseSpriteEffect({ textureId: 't', columns: 8, rows: 8, frames: 4, views: { octahedral: 4 }, facing: 'upright' });
        const e = parseParticleSystem(spriteEffectSystem(d)).emitters[0];
        expect(e.render.alignment).toBe('camera');
        expect(e.render.views).toEqual({ octahedral: 4, randomYaw: 0 });
        // The point the views are lined up on goes with them; out of range, it is held within half a tile.
        const anchored = parseSpriteEffect({ textureId: 't', columns: 8, rows: 8, frames: 4, views: { octahedral: 4, anchor: [0, -0.7, 0.05] } });
        expect(anchored.views).toEqual({ octahedral: 4, anchor: [0, -0.5, 0.05] });
        expect(parseParticleSystem(spriteEffectSystem(anchored)).emitters[0].render.views).toEqual({ octahedral: 4, randomYaw: 0, anchor: [0, -0.5, 0.05] });
    });

    it('draws nothing in the air when it is the stain alone', () => {
        const d = { ...blood(), spray: false };
        expect(spriteEffectSystem(d).emitters[0].enabled).toBe(false);
    });
});

describe('the node', () => {
    it('spawns its one particle again when the renderer freed it (another tab shown a while), its clock running on', () => {
        const fx = new SpriteEffectNode('Smoke', { effect: { textureId: 't', columns: 4, rows: 4, frames: 16, loop: true } });
        fx.restart();
        const at = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]) as any;
        const spawned = () => fx.runtime.drain(0).reduce((sum, step) => sum + step.spawnCount, 0);
        fx.runtime.advance(0.1, at);
        expect(spawned()).toBe(1);
        fx.runtime.advance(0.1, at);
        expect(spawned()).toBe(0);
        const age = fx.age;
        fx.replayLostParticles();
        fx.runtime.advance(0.1, at);
        const steps = fx.runtime.drain(0);
        expect(steps.some(s => s.reset)).toBe(true);
        expect(steps.reduce((sum, step) => sum + step.spawnCount, 0)).toBe(1);
        expect(fx.age).toBe(age);
        // A stopped system stays stopped.
        fx.stop(true);
        fx.runtime.drain(0);
        fx.replayLostParticles();
        fx.runtime.advance(0.1, at);
        expect(spawned()).toBe(0);
    });

    it('is a particle system of the scene, saved as a sprite effect', async () => {
        const scene = new Scene();
        const node = new SpriteEffectNode('Smoke', { effect: smoke(), spriteEffectId: 'fx1', speed: 0.5 });
        scene.root.addChild(node);
        expect([...scene.particleSystems]).toContain(node);
        const json = await node.serialize();
        expect(json.type).toBe('spriteEffect');
        expect(json.spriteEffect.spriteEffectId).toBe('fx1');
        expect(json.spriteEffect.speed).toBe(0.5);
        const parent = new Node('p');
        parseNodeJson(parent, json);
        const back = parent.children[0] as SpriteEffectNode;
        expect(back).toBeInstanceOf(SpriteEffectNode);
        expect(back.effect).toEqual(node.effect);
        expect(back.speed).toBe(0.5);
    });

    it('lays a liquid\'s stain where it lands, fades it after its lifetime, and never saves it', async () => {
        const scene = new Scene();
        const node = new SpriteEffectNode('Blood', { effect: blood() });
        scene.root.addChild(node);
        node.restart();
        const stain = node.children.find(c => c instanceof DecalNode) as DecalNode;
        expect(stain).toBeTruthy();
        const at = Array.from(stain.position);
        expect(at[0]).toBeCloseTo(0.3);
        expect(at[2]).toBeCloseTo(-0.1);
        expect(stain.flipbook).toMatchObject({ columns: 4, rows: 2, frames: 8, fps: 8, loop: false });
        expect((await node.serialize()).children).toEqual([]);
        // Spray 1 s, stain spreads 1 s, stays 2 s, then fades.
        for (let t = 0; t < 4.5; t += 0.5) node.update(0.5, t);
        expect(stain.opacity).toBeLessThan(1);
        for (let t = 0; t < 2; t += 0.5) node.update(0.5, t);
        expect(node.children.some(c => c instanceof DecalNode)).toBe(false);
    });

    it('lays no stain in Studio\'s edit view', () => {
        authoring.enabled = true;
        const scene = new Scene();
        const node = new SpriteEffectNode('Blood', { effect: blood() });
        scene.root.addChild(node);
        node.restart();
        expect(node.children.length).toBe(0);
    });

    it('spawns where something happened, turned to the surface, says when it is done and goes', () => {
        const scene = new Scene();
        const fx = SpriteEffectNode.spawn(new SpriteEffect({ ...serializeSpriteEffect(blood()), stain: null }), scene.root, [1, 2, 3], { normal: [1, 0, 0] });
        expect(Array.from(fx.position)).toEqual([1, 2, 3]);
        // Its up turned to +X.
        fx.updateTransforms();
        const up = [fx.worldTransform[4], fx.worldTransform[5], fx.worldTransform[6]];
        expect(up[0]).toBeCloseTo(1);
        expect(SPRITE_EFFECT_FINISHED).toBe('spriteEffect:finished');
        for (let t = 0; t < 1.5; t += 0.25) fx.update(0.25, t);
        // Removed: unlinked at the scene's next update.
        expect((fx as any)._markForRemoval).toBe(true);
    });
});

describe('as a script field', () => {
    it('is the SpriteEffect type, read from the game\'s asset table', () => {
        expect(typeFromAnnotation('SpriteEffect')).toEqual({ kind: 'asset', asset: 'spriteEffect' });
        registerAssetTable({ spriteEffects: { fx1: serializeSpriteEffect(smoke()) } });
        const got = resolveAsset('spriteEffect', 'fx1') as SpriteEffect;
        expect(got).toBeInstanceOf(SpriteEffect);
        expect(got.def.lighting).toBe('sixWay');
    });
});
