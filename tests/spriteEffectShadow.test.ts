import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { mat4 } from 'gl-matrix';
import './helpers/features';
// @ts-expect-error -- plain .mjs shared with the bundler config; it has no declarations.
import { translateWgsl } from '../tools/wgslTranslate.mjs';
// @ts-expect-error -- same.
import { resolveIncludes, listVariants } from '../tools/shaderIncludes.mjs';
import { parseSpriteEffect } from '../src/particles/spriteEffect';
import { spriteEffectExtent } from '../src/particles/spriteEffectSystem';
import { spriteEffectCoverageTexture, spriteEffectShadowCard, spriteEffectShadowPlane } from '../src/particles/spriteEffectShadow';
import { viewDirection } from '../src/particles/particleViews';
import { makeShadowCard, castsShadowCards } from '../src/graphics/shadowCard';
import { SpriteEffectNode } from '../src/core/scene/nodes/spriteEffectNode';
import { ParticleSystemNode } from '../src/core/scene/nodes/particleSystemNode';
import { PROGRAM_CLASS } from '../src/graphics/programClass';
import { createProgramUsage, usageFromSceneJson } from '../src/graphics/programUsage';

// A sprite effect's sun shadow: its frame on a card turned to the light (particles/spriteEffectShadow.ts), drawn into
// the cascades by shadowMapCard.wgsl; and the lit particles and sprites taking point and spot shadows.

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');

async function compile(file: string, tag: string | null): Promise<{ vertex?: string; fragment?: string }> {
    const path = join(WGSL, file);
    const source = readFileSync(path, 'utf-8');
    const variant = tag === null ? null : (listVariants(source) as { tag: string; defines: object }[]).find(v => v.tag === tag);
    if (tag !== null && !variant) throw new Error(`${file} has no variant ${tag}`);
    const composed = resolveIncludes(source, dirname(path), {
        read: (p: string) => readFileSync(p, 'utf-8'),
        resolve: (dir: string, rel: string) => join(dir, rel),
        defines: variant?.defines ?? {},
    });
    return translateWgsl(composed, path);
}

const smoke = (over: object = {}) => parseSpriteEffect({
    textureId: 'fx_flipbook', columns: 8, rows: 8, frames: 64, fps: 32, loop: true, randomStart: false, size: 2, aspect: 0.5,
    pivot: [0.5, 0], lighting: 'sixWay', sixWayPositiveTextureId: 'fx_pos', sixWayNegativeTextureId: 'fx_neg', castShadow: true,
    ...over,
});
const at = (x = 0, y = 0, z = 0) => mat4.fromTranslation(mat4.create(), [x, y, z]);
const dir = (x: number, y: number, z: number) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
const len = (v: ArrayLike<number>) => Math.hypot(v[0], v[1], v[2]);
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('the card a sprite effect casts', () => {
    it('faces the sun, at the effect\'s centre, the frame its age is at', () => {
        const card = makeShadowCard();
        const sun = dir(1, 1, 0);
        expect(spriteEffectShadowCard(smoke(), at(3, 0, 4), sun, 0.5, 0, 1, card)).toBe(true);
        // Its plane is square to the sun.
        expect(dot(card.right, sun)).toBeCloseTo(0, 5);
        expect(dot(card.up, sun)).toBeCloseTo(0, 5);
        // The right stays level; the image's up leans away from the sun.
        expect(card.right[1]).toBeCloseTo(0, 5);
        expect(card.up[1]).toBeGreaterThan(0);
        // A 1 x 2 m plume standing on its foot: its centre 1 m up.
        expect([...card.centre].map(v => +v.toFixed(4))).toEqual([3, 1, 4]);
        // 0.5 s at 32 fps: frame 16.
        expect([card.cellA, card.cellB]).toEqual([16, 17]);
        expect([card.columns, card.rows, card.textureId]).toEqual([8, 8, 'fx_pos']);
    });

    it('is a column seen from the sun when the bake is seen only from the side: the image at sunset, a blob at noon', () => {
        const card = makeShadowCard();
        const [w, h] = spriteEffectExtent(smoke());
        spriteEffectShadowCard(smoke(), at(), dir(1, 0, 0), 0, 0, 1, card);
        expect([len(card.right), len(card.up)].map(v => +v.toFixed(4))).toEqual([w / 2, h / 2]);
        // At 45 degrees: h cos e + w sin e tall, as a cylinder's outline.
        spriteEffectShadowCard(smoke(), at(), dir(1, 1, 0), 0, 0, 1, card);
        expect(len(card.up)).toBeCloseTo((h / 2) * Math.SQRT1_2 + (w / 2) * Math.SQRT1_2, 5);
        // Straight overhead: as tall as it is wide, on a level card that still has a right.
        spriteEffectShadowCard(smoke(), at(), [0, 1, 0], 0, 0, 1, card);
        expect(len(card.up)).toBeCloseTo(w / 2, 5);
        expect(len(card.right)).toBeCloseTo(w / 2, 5);
        expect(card.right[1]).toBeCloseTo(0, 5);
        // However its card faces the camera: the bake is still seen from the side alone.
        spriteEffectShadowCard(smoke({ facing: 'upright' }), at(), dir(1, 1, 0), 0, 0, 1, card);
        expect(len(card.up)).toBeCloseTo((h / 2) * Math.SQRT1_2 + (w / 2) * Math.SQRT1_2, 5);
        // A bake with views from every angle casts the view nearest the sun as it is: never stretched.
        spriteEffectShadowCard(smoke({ views: { octahedral: 4 }, frames: 4 }),
                               at(), dir(1, 1, 0), 0, 0, 1, card);
        expect(len(card.up)).toBeCloseTo(1, 5);
    });

    it('casts the views nearest the sun of a bake from every angle', () => {
        const card = makeShadowCard();
        const v = { octahedral: 4 };
        const fx = smoke({ views: v, frames: 4, columns: 8, rows: 8 });
        const pitchOf = (cell: number) => viewDirection({ ...v, randomYaw: 0 }, Math.floor(cell / 4)).pitch;
        // The sun overhead: views from high above, at its frame 3 of 4.
        spriteEffectShadowCard(fx, at(), [0, 1, 0], 3 / 32, 0, 1, card);
        expect(card.cellA % 4).toBe(3);
        expect(pitchOf(card.cellA)).toBeGreaterThan(30);
        // From the side: eye-level views.
        spriteEffectShadowCard(fx, at(), dir(1, 0, 0.0001), 0, 0, 1, card);
        expect(card.cellA % 4).toBe(0);
        expect(pitchOf(card.cellA)).toBeCloseTo(0, 6);
        // The effect turned: the views turn with it (the sun's direction is taken into its own frame).
        const turned = mat4.fromYRotation(mat4.create(), Math.PI / 2);
        const before = card.cellA;
        spriteEffectShadowCard(fx, turned, dir(1, 0, 0.0001), 0, 0, 1, card);
        expect(card.cellA).not.toBe(before);
    });

    it('plays a one-shot\'s frames by its age, and casts nothing before it starts or once it has played', () => {
        const card = makeShadowCard();
        const once = smoke({ loop: false, frames: 16, fps: 16 });
        expect(spriteEffectShadowCard(once, at(), [0, 1, 0], -1, 0, 1, card)).toBe(false);
        expect(spriteEffectShadowCard(once, at(), [0, 1, 0], 0.5, 0, 1, card)).toBe(true);
        expect(card.cellA).toBe(8);
        expect(spriteEffectShadowCard(once, at(), [0, 1, 0], 1, 0, 1, card)).toBe(false);
        // A loop starts on its own frame, the same every time it is asked.
        const loop = smoke({ randomStart: true });
        spriteEffectShadowCard(loop, at(), [0, 1, 0], 0, 0.5, 1, card);
        expect(card.cellA).toBe(32);
        // Nothing drawn, nothing cast; and its opacity is the card's coverage.
        expect(spriteEffectShadowCard(smoke({ spray: false }), at(), [0, 1, 0], 0, 0, 1, card)).toBe(false);
        spriteEffectShadowCard(smoke({ opacity: 0.5 }), at(), [0, 1, 0], 0, 0, 0.5, card);
        expect(card.coverage).toBeCloseTo(0.25, 6);
    });

    it('reads coverage from what draws it, and grows with the node', () => {
        expect(spriteEffectCoverageTexture(smoke())).toBe('fx_pos');
        expect(spriteEffectCoverageTexture(smoke({ lighting: 'surface', albedoTextureId: 'fx_albedo' }))).toBe('fx_albedo');
        expect(spriteEffectCoverageTexture(smoke({ lighting: 'unlit' }))).toBe('fx_flipbook');
        const [, h] = spriteEffectExtent(smoke());
        const big = mat4.fromScaling(mat4.create(), [2, 2, 2]);
        const card = makeShadowCard();
        spriteEffectShadowCard(smoke(), big, [1, 0, 0], 0, 0, 1, card);
        expect(len(card.up)).toBeCloseTo(h, 5);
        // Its own card's plane: square to the sun through the card's centre, wherever the node stands.
        const toSun = [0.6, 0.64, -0.48];
        const moved = mat4.fromTranslation(mat4.create(), [3, 1, -2]);
        spriteEffectShadowCard(smoke(), moved, toSun, 0, 0, 1, card);
        const c = card.centre;
        expect(spriteEffectShadowPlane(smoke(), moved, toSun)).toBeCloseTo(c[0] * toSun[0] + c[1] * toSun[1] + c[2] * toSun[2], 6);
    });
});

describe('the sprite effect node', () => {
    it('casts its card while it plays, and takes the sun\'s shadow no further back than it', () => {
        const fx = new SpriteEffectNode('Smoke', { effect: smoke(), autoplay: false });
        const card = makeShadowCard();
        expect(castsShadowCards(fx)).toBe(true);
        expect(castsShadowCards(new ParticleSystemNode('Sparks'))).toBe(false);
        expect(fx.shadowCard([0, 1, 0], card)).toBe(false);
        fx.restart();
        expect(fx.shadowCard([0, 1, 0], card)).toBe(true);
        expect(fx.sunShadowPlane([0, 1, 0])).toBeCloseTo(card.centre[1], 6);
        // A glowing flame casts none, and takes the sun's shadow where it is.
        fx.setEffect(smoke({ castShadow: false }));
        fx.restart();
        expect(fx.shadowCard([0, 1, 0], card)).toBe(false);
        expect(fx.sunShadowPlane([0, 1, 0])).toBeNull();
        expect(new ParticleSystemNode('Sparks').sunShadowPlane([0, 1, 0])).toBeNull();
    });

    it('ships the card program with an effect that casts, where the game casts shadows at all', () => {
        expect(PROGRAM_CLASS.shadowMapCard).toBe('feature');
        const node = (castShadow: boolean) => ({ type: 'spriteEffect', spriteEffect: { effect: smoke({ castShadow }) } });
        const casting = createProgramUsage();
        usageFromSceneJson(node(true), casting, true);
        expect(casting.names.has('shadowMapCard')).toBe(true);
        const glowing = createProgramUsage();
        usageFromSceneJson(node(false), glowing, true);
        expect(glowing.names.has('shadowMapCard')).toBe(false);
        const unlitScene = createProgramUsage();
        usageFromSceneJson(node(true), unlitScene, false);
        expect(unlitScene.names.has('shadowMapCard')).toBe(false);
    });
});

describe('the shaders', () => {
    it('cast the card: depth only, its body whole and never its haze, with no dither to show as dots', async () => {
        const out = await compile('shadowMapCard.wgsl', null);
        expect(out.vertex).toBeTruthy();
        expect(out.fragment).toBeTruthy();
        expect(out.fragment).not.toMatch(/layout\(location = \d+\) out vec4/);
        const src = read('shadowMapCard.wgsl');
        expect(src).toMatch(/if \(coverage < CARD_CAST\) \{ discard; \}/);
        expect(src).toContain('const CARD_CAST: f32 = 0.5;');
        expect(src).not.toMatch(/Dither\w*\(/);
        // The atlas read as the particle renderer reads it, so the shadow is the frame that is drawn.
        expect(src).toContain('(rows - row - 1.0 + inside.y) / rows');
        expect(read('chunks/particleDraw.wgsl')).toContain('(rows - row - 1.0 + uv.y) / rows');
    });

    it('lift a casting particle onto its own card\'s plane along the sun, and no further: a model nearer still shades it', () => {
        const src = read('chunks/particleDraw.wgsl');
        expect(src).toContain('let lift = select(0.0, max(0.0, u_frag.u_lightParams.y - dot(p, toSun) + 0.05), casts);');
        expect(src).toContain('sum += shadowVisibility(p + toSun * lift, viewDepth);');
        // Through the particle's body, not at its card: eight taps over a ball as wide as it (one for a mesh).
        expect(src).toContain('let taps = select(1, 8, ball > 1e-3);');
        expect(src).toContain('particleSunVisibility(in.worldPos, in.viewDepth, in.position.xy, in.axisU.w)');
    });

    it('take each point and spot light through its shadow map, in lit particles and lit sprites', async () => {
        expect(read('chunks/particleDraw.wgsl'))
            .toMatch(/let seen = cleoPunctualVisibility\(cl\.spotShadowLayer, cl\.pointShadowSlot, worldPos, L, cl\.light\.position\);\n.*\* cone \* k \* seen\);/);
        expect(read('spriteLit.wgsl'))
            .toMatch(/\* cleoPunctualVisibility\(cl\.spotShadowLayer, cl\.pointShadowSlot, p, L, cl\.light\.position\);/);
        // Both still translate, and now read the spot and point shadow maps.
        for (const [file, tag] of [['particleBillboard.wgsl', 'lit'], ['spriteLit.wgsl', null]] as const) {
            const out = await compile(file, tag);
            expect(out.fragment, file).toMatch(/u_spotShadows/);
            expect(out.fragment, file).toMatch(/u_pointShadows/);
        }
    });
});
