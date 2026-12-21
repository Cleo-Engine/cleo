import { describe, it, expect } from 'vitest';
import { Tileset } from '../src/graphics/tilemap/tileset';
import { Sprite } from '../src/graphics/sprite';
import { usageFromSceneJson, createProgramUsage } from '../src/graphics/programUsage';
import { FORWARD_PROGRAMS, programTable } from '../src/graphics/render/programs';
import { frameCode } from '../src/graphics/tilemap/tileMesh';

// Lit sprites (Sprite.lit): the tileset carries the lighting maps -- six-way lightmaps for smoke, or a
// normal and an ORM map for a surface -- and a lit sprite draws with the `spriteLit` program through a
// private material kept in step with the sprite and its tileset. Pinned here: the data round-trips without
// churning old files, the mode follows the maps, and an unlit sprite still draws exactly as before.

const tileset = (maps: Partial<Record<'sixWayPositiveTextureId' | 'sixWayNegativeTextureId' | 'normalTextureId' | 'ormTextureId', string>> = {}) => new Tileset({
    id: 'smoke', textureId: 'smoke.png',
    imageWidth: 1024, imageHeight: 2048, tileWidth: 128, tileHeight: 256,
    columns: 8, rows: 8, ...maps,
});

describe('Tileset lighting maps', () => {
    it('are absent by default, and leave the serialized form untouched', () => {
        const ts = tileset();
        expect(ts.lighting).toBe('flat');
        expect(ts.lightingTextureIds).toEqual([]);
        const json = ts.serialize();
        for (const key of ['sixWayPositiveTextureId', 'sixWayNegativeTextureId', 'normalTextureId', 'ormTextureId'])
            expect(key in json, key).toBe(false);
    });

    it('round-trip through serialize/parse', () => {
        const ts = Tileset.parse(tileset({ sixWayPositiveTextureId: 'p.png', sixWayNegativeTextureId: 'n.png' }).serialize());
        expect(ts.sixWayPositiveTextureId).toBe('p.png');
        expect(ts.sixWayNegativeTextureId).toBe('n.png');
        expect(ts.lightingTextureIds).toEqual(['p.png', 'n.png']);
    });

    it('pick the mode: six-way needs both of its maps, a surface a normal map', () => {
        expect(tileset({ sixWayPositiveTextureId: 'p', sixWayNegativeTextureId: 'n' }).lighting).toBe('sixWay');
        expect(tileset({ sixWayPositiveTextureId: 'p' }).lighting).toBe('flat');
        expect(tileset({ normalTextureId: 'nrm', ormTextureId: 'orm' }).lighting).toBe('surface');
        expect(tileset({ normalTextureId: 'nrm', sixWayPositiveTextureId: 'p', sixWayNegativeTextureId: 'n' }).lighting).toBe('sixWay');
        expect(tileset({ ormTextureId: 'orm' }).lighting).toBe('flat');
    });
});

describe('Sprite.lit', () => {
    it('is off by default and serializes only when on', () => {
        const sprite = new Sprite({ tileset: tileset() });
        expect(sprite.lit).toBe(false);
        expect('lit' in sprite.serialize()).toBe(false);
        sprite.lit = true;
        expect(sprite.serialize().lit).toBe(true);
        expect(Sprite.parse(sprite.serialize()).lit).toBe(true);
    });

    it('an unlit sprite draws with its Basic material, untouched', () => {
        const sprite = new Sprite({ tileset: tileset({ normalTextureId: 'nrm' }) });
        expect(sprite.drawMaterial()).toBe(sprite.material);
        expect(sprite.material.type).toBe('basic');
    });

    it('a six-way sprite binds the lightmaps beside its colour atlas', () => {
        const sprite = new Sprite({ tileset: tileset({ sixWayPositiveTextureId: 'p.png', sixWayNegativeTextureId: 'n.png' }), lit: true, tint: [0.5, 0.5, 0.5], opacity: 0.8 });
        const m = sprite.drawMaterial();
        expect(m.type).toBe('spriteLit');
        expect(m.textures.get('texture')).toBe('smoke.png');
        expect(m.textures.get('mapA')).toBe('p.png');
        expect(m.textures.get('mapB')).toBe('n.png');
        expect(m.properties.get('mode')).toBe(1);
        expect(m.properties.get('color')).toEqual([0.5, 0.5, 0.5]);
        expect(m.properties.get('opacity')).toBe(0.8);
        // Kept in step: a later change of tint reaches the lit material on the next draw.
        sprite.tint = [1, 0, 0];
        expect(sprite.drawMaterial().properties.get('color')).toEqual([1, 0, 0]);
        expect(sprite.drawMaterial()).toBe(m);
    });

    it('a surface sprite binds its normal and ORM maps, and a flat one none', () => {
        const surface = new Sprite({ tileset: tileset({ normalTextureId: 'nrm.png', ormTextureId: 'orm.png' }), lit: true }).drawMaterial();
        expect([surface.textures.get('mapA'), surface.textures.get('mapB'), surface.properties.get('mode'), surface.properties.get('hasOrm')])
            .toEqual(['nrm.png', 'orm.png', 2, true]);
        const flat = new Sprite({ tileset: tileset(), lit: true }).drawMaterial();
        expect(flat.textures.has('mapA')).toBe(false);
        expect(flat.textures.has('mapB')).toBe(false);
        expect(flat.properties.get('mode')).toBe(0);
    });

    it('draws through a registered forward program, which a published application ships when a scene has a lit sprite', () => {
        expect(FORWARD_PROGRAMS.spriteLit).toBeTruthy();
        const names = (FORWARD_PROGRAMS.spriteLit.resources as any[]).map(r => r.glslName);
        for (const n of ['u_material_texture', 'u_material_mapA', 'u_material_mapB', 'u_sceneDepth', 'u_shadowCascades'])
            expect(names, n).toContain(n);
        const use = createProgramUsage();
        usageFromSceneJson({ type: 'animatedSprite', sprite: { lit: true } }, use);
        expect(use.names.has('spriteLit')).toBe(true);
        const unlit = createProgramUsage();
        usageFromSceneJson({ type: 'animatedSprite', sprite: {} }, unlit);
        expect(unlit.names.has('spriteLit')).toBe(false);
    });
});

describe('lit sprite light radius', () => {
    it('is half the placed quad\'s smaller extent: the depth of medium a light inside the smoke lights', async () => {
        const { mat4 } = await import('gl-matrix');
        const { spriteLightRadius } = await import('../src/graphics/render/sprites2d');
        // The Valley's smoke: 1.5 m wide, 3 m tall.
        expect(spriteLightRadius(mat4.fromScaling(mat4.create(), [1.5, 3, 1]))).toBeCloseTo(0.75, 6);
        // Turned and moved, the extent is the same.
        const m = mat4.fromRotationTranslationScale(mat4.create(), [0, 0.38268, 0, 0.92388], [4, 1, -2], [2, 0.8, 1]);
        expect(spriteLightRadius(m)).toBeCloseTo(0.4, 5);
    });

    it('floors only the six-way and flat modes in the shader; a surface keeps the true distance', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync('src/graphics/shaders/wgsl/spriteLit.wgsl', 'utf8');
        // Per instance since sprites batch: the vertex stage takes spriteLightRadius's formula from the
        // instance's own matrix, and the fragment floors the local lights by it.
        expect(src).toContain('0.5 * min(length(model[0].xyz), length(model[1].xyz))');
        expect(src).toContain('spriteLightRadius = in.params.x;');
        expect(src).toContain('select(cl.light.sourceRadius, max(cl.light.sourceRadius, spriteLightRadius), mode != 2)');
    });
});

// 2D lighting in the flat 2D frame: lit sprites and lit tilemap layers take the scene's lights at the frame's fixed
// light exposure, over the 2D ambient, and a normal map turns with a mirrored sprite or a turned tile.
describe('2D lighting', () => {
    it('lights the flat frame at one fixed light exposure (EV100 1), however the scene is exposed', async () => {
        const { FLAT_2D_LIGHT_SCALE, FLAT_2D_LIGHT_EV100, REFERENCE_ILLUMINANCE } = await import('../src/graphics/lighting');
        expect(FLAT_2D_LIGHT_EV100).toBe(1);
        expect(FLAT_2D_LIGHT_SCALE).toBeCloseTo(REFERENCE_ILLUMINANCE / 2.4, 6);
        const { readFileSync } = await import('node:fs');
        // A lit sprite's local lights are multiplied by it (0, a 3D frame's, reads as 1).
        expect(readFileSync('src/graphics/shaders/wgsl/spriteLit.wgsl', 'utf8'))
            .toContain('select(1.0, u_material.lightScale, u_material.lightScale > 0.0)');
    });

    it('turns a mirrored sprite\'s normal map and six-way frame with its picture', async () => {
        const { readFileSync } = await import('node:fs');
        const src = readFileSync('src/graphics/shaders/wgsl/spriteLit.wgsl', 'utf8');
        expect(src).toContain('let nt = (mapA.xyz * 2.0 - 1.0) * vec3<f32>(in.flip, 1.0);');
        expect(src).toContain('dot(d, spriteRight) * spriteFlip.x, dot(d, spriteUp) * spriteFlip.y');
    });

    it('draws a lit layer with its own program, which a published application ships only when a layer is lit', () => {
        const entry = programTable().find(([name]) => name === 'tilemapLit');
        expect(entry).toBeTruthy();
        const names = (entry![1].resources as any[]).map(r => r.name);
        // The atlas and the normal map beside it, the shading block, and the frame's light grid.
        for (const n of ['u_tileset_texture', 'u_normal_texture', 'u_shade', 'u_transform', 'u_cluster', 'u_lightData_texture'])
            expect(names, n).toContain(n);
        // Appended, never inserted (attribute locations): after every program that came before it.
        const order = programTable().map(([name]) => name);
        expect(order.indexOf('tilemapLit')).toBe(order.indexOf('celInstanced') + 1);
        const lit = createProgramUsage();
        usageFromSceneJson({ type: 'tilemap', tilemap: { layers: [{ name: 'Ground' }, { name: 'Walls', lit: true }] } }, lit);
        expect(lit.names.has('tilemap')).toBe(true);
        expect(lit.names.has('tilemapLit')).toBe(true);
        const unlit = createProgramUsage();
        usageFromSceneJson({ type: 'tilemap', tilemap: { layers: [{ name: 'Ground' }] } }, unlit);
        expect(unlit.names.has('tilemapLit')).toBe(false);
    });

    it('reads the occluder edges in both lit programs, per light record and for the sun, weighed by receive', async () => {
        const { readFileSync } = await import('node:fs');
        for (const name of ['tilemapLit', 'spriteLit']) {
            const names = ((programTable().find(([n]) => n === name)![1].resources) as any[]).map(r => r.name);
            for (const n of ['u_shadow2D', 'u_occluders2D_texture']) expect(names, `${name} ${n}`).toContain(n);
            const src = readFileSync(`src/graphics/shaders/wgsl/${name}.wgsl`, 'utf8');
            // The record the light loop decodes is the one the edge headers are indexed by.
            expect(src, name).toContain('let record = cleoClusterLight(first + i);');
            expect(src, name).toMatch(/mix\(1\.0, shadow2DVisible\([^)]*cl\.light\.position\.xy, record\), (in\.)?receive\)/);
            expect(src, name).toMatch(/mix\(1\.0, shadow2DSunVisible\(in\.worldPos\.xy, [^)]*\), in\.receive\)/);
        }
        // A tile's receive rides its vertex (location 4); a sprite's its record (t4.y, stored as 1 minus it).
        expect(readFileSync('src/graphics/shaders/wgsl/tilemapLit.wgsl', 'utf8')).toContain('@location(4) shadow: f32');
        expect(readFileSync('src/graphics/shaders/wgsl/spriteLit.wgsl', 'utf8')).toContain('out.receive = 1.0 - params.y;');
    });

    it('gives each tile vertex its cell\'s turn, so a lit layer\'s normal map turns with the tile', () => {
        expect(frameCode(false, false, false)).toBe(0);
        expect(frameCode(true, false, false)).toBe(1);
        expect(frameCode(false, true, false)).toBe(2);
        expect(frameCode(false, false, true)).toBe(4);
        expect(frameCode(true, true, true)).toBe(7);
    });
});
