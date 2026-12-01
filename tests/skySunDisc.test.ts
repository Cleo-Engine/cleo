import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The SkyAtmosphere's sun disc is drawn per pixel, over a display cube baked without it.
 *
 * Baked into the cube (128 a face in the Sandbox), the 2-degree disc was a handful of texels of HDR radiance, and
 * bilinear filtering turned it into blocky steps: with the sun on the horizon, a stack of bright bars along it. The
 * fog's blurred horizon sample, taken in the sun's heading, took the disc in too and drew a pillar of light standing
 * on it. The cube WITH the disc still feeds the sky light, the reflections and the probes, unchanged.
 */

const ROOT = join(__dirname, '..');
const read = (...p: string[]) => readFileSync(join(ROOT, ...p), 'utf-8');
const BAKE = read('src', 'graphics', 'shaders', 'wgsl', 'skyAtmosphere.wgsl');
const DRAW = read('src', 'graphics', 'shaders', 'wgsl', 'skybox.wgsl');
const SKY = read('src', 'graphics', 'render', 'sky.ts');

type Vec3 = [number, number, number];

/** skyAtmosphere.wgsl's raySphere, in doubles. */
function raySphere(ro: Vec3, rd: Vec3, r: number): [number, number] {
    const b = ro[0] * rd[0] + ro[1] * rd[1] + ro[2] * rd[2];
    const c = ro[0] ** 2 + ro[1] ** 2 + ro[2] ** 2 - r * r;
    const d = b * b - c;
    if (d < 0) return [1e9, -1e9];
    const s = Math.sqrt(d);
    return [-b - s, -b + s];
}

describe('the sun disc drawn per pixel', () => {
    it('is left out of the display bake, and kept in the one the lighting reads', () => {
        expect(BAKE).toMatch(/u_sunDisc: f32/);
        expect(BAKE).toMatch(/if \(u_sky\.u_sunDisc > 0\.5 && !viewHitsGround && sunDir\.y > -0\.02 && sunCos > diskCos\)/);
        // The bake renders both cubes from one description of the sky; only the display copy drops the disc.
        expect(SKY).toMatch(/this\._renderAtmosphereFaces\(node, sun, cube, res, SkyPasses\._ALL_FACES\);/);
        expect(SKY).toMatch(/this\._renderAtmosphereFaces\(node, sun, display, res, SkyPasses\._ALL_FACES, false\);/);
        expect(SKY).toMatch(/setUniform\('u_sunDisc', sunDisc \? 1 : 0\)/);
    });

    it('is the disc the bake would have drawn: same edge, same cut-offs', () => {
        const bakeEdge = BAKE.match(/let disk = (smoothstep\([^;]+\));/)![1];
        expect(DRAW).toContain(`smoothstep(diskCos, mix(diskCos, 1.0, 0.35), sunCos)`);
        expect(bakeEdge).toBe('smoothstep(diskCos, mix(diskCos, 1.0, 0.35), sunCos)');
        expect(DRAW).toMatch(/sunDir\.y <= -0\.02/);
        expect(DRAW).toMatch(/dir\.y <= u_sky\.u_sunDiscHorizonY/);
        // The radiance: the bake's disc term times its final exposure.
        expect(SKY).toMatch(/physicalSun! \/ \(Math\.PI \* sunDisk \* sunDisk\) : node\.sunIntensity \* 0\.35\) \* node\.exposure/);
    });

    it('stops at the horizon of the bake\'s viewer, 1 m above the planet', () => {
        // The draw's threshold (sky.ts) against where a view ray from the bake's viewer starts meeting the ground.
        expect(SKY).toContain('-Math.sqrt(2 * r + 1) / (r + 1)');
        for (const R of [6.1e6, 6.36e6, 1e5]) {
            const ro: Vec3 = [0, R + 1, 0];
            const y = -Math.sqrt(2 * R + 1) / (R + 1);
            const at = (dy: number): boolean => {
                const h = Math.sqrt(1 - dy * dy);
                const [near, far] = raySphere(ro, [h, dy, 0], R);
                return near <= far && near > 0;   // a real hit, in front (a miss comes back as near > far)
            };
            expect(at(y * 0.999)).toBe(false);   // just above: sky, the disc may show
            expect(at(y * 1.001)).toBe(true);    // just below: ground
        }
    });

    it('draws the display cube with the disc, and leaves a user skybox and a cloud-baked sky alone', () => {
        expect(DRAW).toMatch(/if \(u_sky\.u_sunDisc != 0\) \{ c \+= sunDisc\(normalize\(in\.dir\)\); \}/);
        expect(SKY).toMatch(/const display = sky === atmo\.cubemap \? atmo\.displayCubemap : null;/);
        expect(SKY).toMatch(/this\._drawSky\(pass, display, this\.iblCubeMesh, camera\.viewMatrix, proj, true, atmo\.bakedSunDisc, atmo\.planetRadius\)/);
        // A user skybox: no disc.
        expect(SKY).toMatch(/this\._drawSky\(pass, node\.skybox\.texture, node\.skybox\.mesh, camera\.viewMatrix, proj, false\);/);
    });

    it('takes the fog colour from the sky without the disc', () => {
        expect(SKY).toMatch(/const atmosphere = node\.displayCubemap \?\? node\.cubemap;/);
        expect(SKY).toMatch(/SkyFogProgram, \[this\._targets\.sceneDepth\.depth, atmosphere\]/);
    });
});
