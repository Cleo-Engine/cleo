import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXTRAS, extraPropertyKeys } from '../src/graphics/materialExtras';
import { EXTRAS_LOGICAL_NAMES, EXTRA_LOGICAL_NAMES, LAZY_LOGICAL_NAMES, physicalFor } from '../src/graphics/programVariants';

// The material EXTRAS' shader side (chunks/materialExtras.wgsl and friends) held against the registry
// (graphics/materialExtras.ts): every setting reaches the shader by name, every lit program declares it, and the
// shadow cuts the same holes the surface does.

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');

/** Member names of the members chunk, which every lit material block includes. */
function members(): string[] {
    return [...read('chunks/materialExtrasMembers.wgsl').matchAll(/^\s+(\w+): [\w<>]+,$/gm)].map(m => m[1]);
}

describe('material extras in the shaders', () => {
    it('declares every setting of every extra, by its property name', () => {
        // A key the block lacks is swallowed by setUniform and reads 0 forever; a member no key writes is dead.
        const declared = new Set(members());
        for (const key of extraPropertyKeys()) expect(declared.has(key), key).toBe(true);
        const renderer = new Set(['extrasMask', 'extrasSlot', 'hasExtrasMap', 'extrasWeather']);
        const keys = new Set(extraPropertyKeys());
        for (const m of declared) expect(keys.has(m) || renderer.has(m), m).toBe(true);
    });

    it('is in the material block of every forward and G-buffer chunk that takes extras', () => {
        // Basic's forward chunk too, for its transparency extras.
        for (const chunk of ['pbrForward', 'pbrGBuffer', 'blinnPhongForward', 'celForward', 'basicForward'])
            expect(read(`chunks/${chunk}.wgsl`), chunk).toMatch(/\n#include "\.\/materialExtrasMembers\.wgsl"\n\};/);
    });

    it('compiles the extras code into the extras variants only', () => {
        // The G-buffer chunk takes the surface extras; the forward ones the per-light shading and the
        // transparency extras too; Basic's forward chunk the transparency extras alone.
        expect(read('chunks/pbrGBuffer.wgsl')).toMatch(/#if CLEO_EXTRAS\n#include "\.\/materialExtras\.wgsl"\n#endif/);
        for (const chunk of ['pbrForward', 'blinnPhongForward', 'celForward'])
            expect(read(`chunks/${chunk}.wgsl`), chunk)
                .toMatch(/#if CLEO_EXTRAS\n#include "\.\/materialExtras\.wgsl"\n#include "\.\/materialExtrasLighting\.wgsl"\n#include "\.\/materialExtrasTransparency\.wgsl"\n#endif/);
        expect(read('chunks/basicForward.wgsl'))
            .toMatch(/#if CLEO_EXTRAS\n(\/\/[^\n]*\n)*#include "\.\/materialExtras\.wgsl"\n#include "\.\/materialExtrasTransparency\.wgsl"\n#endif/);
        expect(read('basic.wgsl')).toMatch(/\/\/ @variant extras CLEO_EXTRAS=1/);
        expect(read('basicSkinned.wgsl')).toMatch(/\/\/ @variant extras CLEO_EXTRAS=1/);
        // The deferred pass rebuilds the same per-fragment inputs from its table and the G-buffer.
        expect(read('deferredLighting.wgsl'))
            .toMatch(/#if CLEO_EXTRAS\n#include "\.\/chunks\/materialExtrasLit\.wgsl"\n#include "\.\/chunks\/materialExtrasLighting\.wgsl"\n#endif/);
        for (const name of EXTRAS_LOGICAL_NAMES) {
            expect(EXTRA_LOGICAL_NAMES[name], name).toBeTruthy();
            expect(LAZY_LOGICAL_NAMES.has(name), name).toBe(true);
            expect(physicalFor(name, 0), name).toMatch(/extras$/);
        }
    });

    it('cuts the shadow where it cuts the surface', () => {
        const surface = read('chunks/materialExtras.wgsl');
        expect(surface).toMatch(/extrasDissolveAt\(exObjPos, u_material\.dissolveAmount, u_material\.dissolveScale, u_material\.dissolveEdgeWidth\)/);
        for (const program of ['shadowMapCutout.wgsl', 'shadowMapSkinnedCutout.wgsl']) {
            const src = read(program);
            expect(src, program).toMatch(/#include "\.\/chunks\/extrasNoise\.wgsl"/);
            expect(src, program).toMatch(/extrasDissolveAt\(in\.objPos, u_cutout\.u_dissolve\.x, u_cutout\.u_dissolve\.y, u_cutout\.u_dissolve\.z\)/);
            // The same object-space position the colour pass uses: position x the node's scale.
            expect(src, program).toMatch(/out\.objPos = \w+(\.xyz)? \* vec3<f32>\(length\(model\[0\]\.xyz\), length\(model\[1\]\.xyz\), length\(model\[2\]\.xyz\)\);/);
        }
        expect(read('chunks/modelVarying.wgsl')).toMatch(/let scale = vec3<f32>\(length\(model\[0\]\.xyz\), length\(model\[1\]\.xyz\), length\(model\[2\]\.xyz\)\);\n\s+\(\*out\)\.objPos = position \* scale;/);
    });

    it('spells the bits the way the registry does', () => {
        const surface = read('chunks/materialExtras.wgsl');
        const bit = (id: string) => EXTRAS.find(e => e.id === id)!.bit;
        // The body of `fn <name>` tests `extraOn(<the extra's bit>)`.
        const gated = (fn: string, id: string) => {
            const body = surface.slice(surface.indexOf(`fn ${fn}(`));
            return body.slice(0, body.indexOf('\n}\n')).includes(`extraOn(${bit(id)})`);
        };
        expect(gated('extrasDissolve', 'dissolve')).toBe(true);
        expect(gated('extrasWetness', 'wetness')).toBe(true);
        expect(gated('extrasCover', 'cover')).toBe(true);
        expect(gated('extrasEmission', 'rimGlow')).toBe(true);
        expect(gated('extrasEmission', 'dissolve')).toBe(true);
    });

    it('spells the transparency bits the way the registry does', () => {
        const chunk = read('chunks/materialExtrasTransparency.wgsl');
        const bit = (id: string) => EXTRAS.find(e => e.id === id)!.bit;
        const body = (fn: string) => {
            const at = chunk.slice(chunk.indexOf(`fn ${fn}(`));
            return at.slice(0, at.indexOf('\n}\n'));
        };
        expect(body('extrasRefracts')).toContain(`extraOn(${bit('refraction')})`);
        expect(body('extrasCoverage')).toContain(`extraOn(${bit('fresnelOpacity')})`);
        expect(body('extrasTransparentFade')).toContain(`extraOn(${bit('depthFade')})`);
        expect(body('extrasTransparentFade')).toContain(`extraOn(${bit('distanceFade')})`);
        // Static ripple stops the ripple's clock, and the ripple reads the clock nowhere else.
        const ripple = body('extrasRippleSlope');
        expect(ripple).toMatch(/let xClock = select\(u_tfog\.u_tfogScreen\.x, 0\.0, u_material\.refractRippleStatic != 0\);/);
        expect(ripple.match(/u_tfogScreen\.x/g)).toHaveLength(1);
        // Every forward chunk of every model that takes them draws them, and sees the scene snapshot and depth copy.
        for (const chunk of ['pbrForward', 'blinnPhongForward', 'celForward', 'basicForward']) {
            const src = read(`chunks/${chunk}.wgsl`);
            expect(src, chunk).toMatch(/extrasTransparentOut\(/);
            expect(src, chunk).toMatch(/var u_sceneColor_texture: texture_2d<f32>;/);
            expect(src, chunk).toMatch(/var u_sceneDepth_texture: texture_depth_2d;/);
        }
    });
});
