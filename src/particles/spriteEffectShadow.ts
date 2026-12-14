// The card a sprite effect casts into the sun's shadow (graphics/shadowCard.ts, drawn by render/shadows.ts through
// shadowMapCard.wgsl): its flipbook frame, turned to face the light.
//
// The card is the effect's volume as the light sees it. A bake seen only from the side (one view) is a column: from the
// sun its outline is the image, foreshortened by the sun's height, plus the column's width over its top --
// h cos(e) + w sin(e) tall at elevation e, as a cylinder's -- so the card is the image stretched to that height (the
// full image at sunset, a blob as wide as the plume at noon). A bake from every angle picks the views nearest the
// light instead, as the particle renderer does for the camera (particleViews.ts `viewWeights`).
//
// Which frame: a one-shot's by its age, exactly; a loop's by its age from its own first frame. The drawn particle
// starts a loop on a random frame on the GPU, which a shadow as soft as smoke's never shows.

import { mat4 } from 'gl-matrix';
import { viewWeights } from './particleViews';
import { spriteEffectDuration, spriteEffectViewCount, type SpriteEffectDef } from './spriteEffect';
import { spriteEffectCentre, spriteEffectExtent } from './spriteEffectSystem';
import type { ShadowCard } from '../graphics/shadowCard';

/** The texture whose alpha is the effect's coverage: the six-way positive map's, the surface base colour's, the atlas's. */
export function spriteEffectCoverageTexture(def: SpriteEffectDef): string | null {
    if (def.lighting === 'sixWay' && def.sixWayPositiveTextureId && def.sixWayNegativeTextureId) return def.sixWayPositiveTextureId;
    if (def.lighting === 'surface' && def.albedoTextureId) return def.albedoTextureId;
    return def.textureId;
}

/** The node's uniform scale, as the particle renderer sizes a local-space emitter's particles by it. */
function scaleOf(matrix: ArrayLike<number>): number {
    return Math.cbrt(Math.abs(mat4.determinant(matrix as mat4))) || 1;
}

/**
 * The plane the effect's own shadow card lies in, as `dot(point, toSun)` (metres): square to the sun through the drawn
 * quad's centre, where {@link spriteEffectShadowCard} puts it. A pixel of the effect behind it (further from the sun)
 * takes the sun's shadow from on it, so the effect never shades itself, while a model nearer the sun than the plane
 * still does -- right up to the effect.
 */
export function spriteEffectShadowPlane(def: SpriteEffectDef, matrix: ArrayLike<number>, toSun: ArrayLike<number>): number {
    const [cx, cy] = spriteEffectCentre(def);
    const x = matrix[0] * cx + matrix[4] * cy + matrix[12];
    const y = matrix[1] * cx + matrix[5] * cy + matrix[13];
    const z = matrix[2] * cx + matrix[6] * cy + matrix[14];
    return x * toSun[0] + y * toSun[1] + z * toSun[2];
}

/**
 * A bake seen only from the side (one view): stretched to the column's outline from the sun (see the top of this file),
 * however its card faces the camera. One from every angle casts the view nearest the sun.
 */
function sideOnly(def: SpriteEffectDef): boolean {
    return !def.views;
}

const VIEW_SCRATCH = [0, 0, 0];

/**
 * Fill `out` with the card `def` casts at `age` seconds into its play, the node at `matrix` (world), the sun toward
 * `toSun` (unit, world). `phase` (0..1) is the node's own random start, `coverage` its opacity. False when it casts
 * none: not started, or a one-shot that has played.
 */
export function spriteEffectShadowCard(def: SpriteEffectDef, matrix: ArrayLike<number>, toSun: ArrayLike<number>,
                                       age: number, phase: number, coverage: number, out: ShadowCard): boolean {
    if (!(age >= 0) || !def.spray || coverage <= 0) return false;
    const textureId = spriteEffectCoverageTexture(def);
    if (!textureId) return false;
    const frames = Math.max(1, def.frames);
    const duration = spriteEffectDuration(def);
    if (!def.loop && age >= duration) return false;

    // The frame, and how far into the next.
    let f = def.loop ? age * def.fps + (def.randomStart ? Math.floor(phase * frames) : 0)
                     : (age / Math.max(duration, 1e-6)) * frames;
    f = ((f % frames) + frames) % frames;
    const whole = Math.floor(f);
    const next = whole + 1 < frames ? whole + 1 : def.loop ? 0 : whole;

    // The sun's direction, and the image's up as the sun sees it: the world's up across the card (the effect's own Z
    // where the sun stands straight above it).
    const sx = toSun[0], sy = toSun[1], sz = toSun[2];
    let rx = sz, ry = 0, rz = -sx;                       // (-toSun) x (0, 1, 0)
    let rl = Math.hypot(rx, rz);
    if (rl < 1e-4) {
        // (-toSun) x (the effect's Z)
        const zx = matrix[8], zy = matrix[9], zz = matrix[10];
        rx = -(sy * zz - sz * zy); ry = -(sz * zx - sx * zz); rz = -(sx * zy - sy * zx);
        rl = Math.hypot(rx, ry, rz) || 1;
    }
    rx /= rl; ry /= rl; rz /= rl;
    const ux = sy * rz - sz * ry, uy = sz * rx - sx * rz, uz = sx * ry - sy * rx;   // toSun x right

    const scale = scaleOf(matrix);
    const [w, h] = spriteEffectExtent(def);
    const halfW = w * 0.5 * scale;
    let halfH = h * 0.5 * scale;
    if (sideOnly(def)) {
        const sinE = Math.min(1, Math.abs(sy)), cosE = Math.sqrt(Math.max(0, 1 - sinE * sinE));
        halfH = halfH * cosE + halfW * sinE;
    }

    // Two cells: the views round the light's direction (at this frame), or this frame and the next.
    let cellA = whole, cellB = next, blend = def.crossFade ? f - whole : 0;
    if (def.views && spriteEffectViewCount(def) > 1) {
        // The sun's direction in the effect's own frame (its rotation, unscaled), where the views were baked.
        const local = VIEW_SCRATCH;
        for (let i = 0; i < 3; i++) {
            const c = i * 4;
            const len = Math.hypot(matrix[c], matrix[c + 1], matrix[c + 2]) || 1;
            local[i] = (matrix[c] * sx + matrix[c + 1] * sy + matrix[c + 2] * sz) / len;
        }
        const ll = Math.hypot(local[0], local[1], local[2]) || 1;
        local[0] /= ll; local[1] /= ll; local[2] /= ll;
        const weights = viewWeights(def.views, local).sort((a, b) => b.weight - a.weight);
        const first = weights[0] ?? { index: 0, weight: 1 };
        const second = weights[1] ?? first;
        const sum = first.weight + second.weight;
        cellA = first.index * frames + whole;
        cellB = second.index * frames + whole;
        blend = sum > 0 && second !== first ? second.weight / sum : 0;
    }

    const [cx, cy] = spriteEffectCentre(def);
    const c = out.centre;
    c[0] = matrix[0] * cx + matrix[4] * cy + matrix[12];
    c[1] = matrix[1] * cx + matrix[5] * cy + matrix[13];
    c[2] = matrix[2] * cx + matrix[6] * cy + matrix[14];
    out.right[0] = rx * halfW; out.right[1] = ry * halfW; out.right[2] = rz * halfW;
    out.up[0] = ux * halfH; out.up[1] = uy * halfH; out.up[2] = uz * halfH;
    out.radius = Math.hypot(halfW, halfH);
    out.textureId = textureId;
    out.columns = def.columns;
    out.rows = def.rows;
    out.cellA = cellA;
    out.cellB = cellB;
    out.blend = blend;
    out.coverage = Math.min(1, def.opacity * coverage);
    return true;
}
