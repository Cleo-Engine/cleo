import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
// @ts-expect-error -- plain .mjs shared with the two bundler configs; it has no declarations.
import { resolveIncludes, listVariants } from '../tools/shaderIncludes.mjs';
import { Material, applyUvMapping } from '../src/graphics/material';
import { antiTiled, drawsExtras, usesExtras, usesParallax } from '../src/graphics/programVariants';

/**
 * Anti-tiling's shader side held in place (chunks/antiTile.wgsl, used by chunks/uvProjection.wgsl and the landscape's
 * chunks/terrainStack.wgsl). Pinned:
 * - #include does not de-duplicate, so no program may compose the chunk twice: the landscape's stack includes it,
 *   and a material's mapping only in its `extras` programs, which no terrain program is;
 * - the anti-tiled reads are compiled into the `extras` programs ONLY. Measured on WebGL2 (ANGLE -> D3D11), they
 *   cost the D3D compiler +0.3 s on a small G-buffer program and +1.5-3 s on a forward one wherever they are
 *   compiled in, so every other program must not carry them, and an anti-tiled material must draw through
 *   `extras` (programVariants.ts drawsExtras) or it is not anti-tiled at all;
 * - those reads write ONE fetch, in a loop whose count is a run-time value, not six written out;
 * - every material block that maps a surface carries the uniform and hands it to the mapping.
 */

const WGSL = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');
const read = (rel: string) => readFileSync(join(WGSL, rel), 'utf-8').replace(/\r\n/g, '\n');
const count = (src: string, needle: string) => src.split(needle).length - 1;

/** The text of `fn name`, to its closing brace. */
function body(src: string, name: string): string {
    const start = src.indexOf(`fn ${name}(`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    return src.slice(start, src.indexOf('\n}\n', start) + 3);
}

function wgslFiles(dir: string, rel = ''): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory()
        ? wgslFiles(join(dir, e.name), `${rel}${e.name}/`)
        : e.name.endsWith('.wgsl') ? [`${rel}${e.name}`] : []);
}

/** A program as the build composes it: its includes expanded, then a variant's defines applied. */
function composed(file: string, tag?: string): string {
    const src = read(file);
    const defines = tag ? listVariants(src).find((v: { tag: string }) => v.tag === tag).defines : {};
    return resolveIncludes(src, WGSL, {
        read: (p: string) => readFileSync(p, 'utf-8'),
        resolve: (dir: string, rel: string) => join(dir, rel),
        defines,
    });
}

describe('the anti-tiling chunk', () => {
    it('is included by the landscape stack, and by the mapping in extras programs only, and defined nowhere else', () => {
        const includers = wgslFiles(WGSL).filter(f => read(f).includes('antiTile.wgsl"')).sort();
        expect(includers).toEqual(['chunks/terrainStack.wgsl', 'chunks/uvProjection.wgsl']);
        expect(read('chunks/uvProjection.wgsl')).toContain('\n#if CLEO_EXTRAS\n#include "./antiTile.wgsl"\n#endif\n');
        for (const f of wgslFiles(WGSL).filter(f => f !== 'chunks/antiTile.wgsl'))
            expect(read(f), f).not.toMatch(/\bfn antiTileOf\(|\bstruct AntiTile\b/);
    });

    it('is composed at most once into any program or variant', () => {
        for (const file of wgslFiles(WGSL).filter(f => !f.includes('/'))) {
            const tags = [undefined, ...listVariants(read(file)).map((v: { tag: string }) => v.tag)];
            for (const tag of tags) expect(count(composed(file, tag), 'fn antiTileOf('), `${file}~${tag}`).toBeLessThanOrEqual(1);
        }
    });

    it('takes no derivatives, so surfaceUv may call it after its own', () => {
        expect(read('chunks/antiTile.wgsl')).not.toMatch(/\bdpdx\b|\bdpdy\b|\bfwidth\b|textureSample/);
    });
});

describe('the anti-tiled reads', () => {
    const src = read('chunks/uvProjection.wgsl');

    for (const fn of ['sampleAntiTiled', 'projectedNormalAntiTiled']) {
        it(`${fn} writes one fetch, inside a loop counted at run time`, () => {
            const b = body(src, fn);
            expect(count(b, 'textureSampleGrad(')).toBe(1);
            expect(b).not.toMatch(/textureSample\(|textureSampleLevel\(/);
            // `loop` + `break`, not `for` (see uvProjection.wgsl), bounded by a value read from the surface, never a
            // literal the compiler would unroll.
            expect(b).not.toMatch(/\bfor \(/);
            expect(b).toMatch(/let xaReads = antiTileReads\(xaS\);\n[\s\S]*loop \{\n\s+if \(xaK >= xaReads\) \{ break; \}/);
            expect(b.indexOf('textureSampleGrad(')).toBeGreaterThan(b.indexOf('loop {'));
        });
    }

    it('leaves the plain reads as they were, the anti-tiled ones in front of them in extras programs only', () => {
        const sample = body(src, 'sampleSurface');
        expect(sample).toContain('\n#if CLEO_EXTRAS\n    if (s.antiTiled) { return sampleAntiTiled(tex, smp, s, uv); }\n#endif\n');
        expect(count(sample, 'textureSampleGrad(')).toBe(4);
        const normal = body(src, 'projectedNormal');
        expect(normal).toContain('\n#if CLEO_EXTRAS\n    if (s.antiTiled) { return projectedNormalAntiTiled(normalMap, smp, s, uv, N); }\n#endif\n');
        expect(count(normal, 'textureSampleGrad(')).toBe(3);
    });

    it('resolves the anti-tiling in surfaceUv for projections only, after every derivative', () => {
        const b = src.slice(src.indexOf('fn surfaceUv('), src.indexOf('fn meshSurfaceUv('));
        expect(b).toMatch(/s\.antiTiled = params\.antiTiling > 0\.0 && params\.projection != UV_MESH;/);
        const last = Math.max(...[...b.matchAll(/\bdpd[xy]\(/g)].map(m => m.index!));
        expect(b.indexOf('antiTileOf(')).toBeGreaterThan(last);
        expect(body(src, 'meshSurfaceUv')).toMatch(/s\.antiTiled = false;/);
    });

    it('is compiled into the extras variants and into no other program', () => {
        const carries = (text: string) => /\bsampleAntiTiled\(|\bprojectedNormalAntiTiled\(|antiTileOf\(s\.uv0/.test(text);
        for (const [file, plain, extras] of [
            ['pbr.wgsl', 'pcf', 'pcf.extras'], ['pbr.wgsl', 'pcf.pom', 'pcf.pom.extras'],
            ['geometryPBR.wgsl', 'flat', 'extras'], ['geometryPBR.wgsl', 'opaque', 'pom.extras'],
            ['blinnPhong.wgsl', 'pcf', 'pcf.extras'], ['cel.wgsl', 'pcf', 'pcf.extras'],
        ] as const) {
            expect(carries(composed(file)), `${file} base`).toBe(false);
            expect(carries(composed(file, plain)), `${file}~${plain}`).toBe(false);
            expect(carries(composed(file, extras)), `${file}~${extras}`).toBe(true);
        }
        for (const file of ['geometryPBRInstanced.wgsl', 'geometryBlinnPhong.wgsl', 'geometryTerrain.wgsl'])
            expect(carries(composed(file)), file).toBe(false);
    });
});

describe('the material blocks', () => {
    for (const chunk of ['pbrForward', 'pbrGBuffer', 'blinnPhongForward', 'blinnPhongGBuffer', 'celForward']) {
        it(`${chunk} carries uvAntiTiling and passes it to the mapping`, () => {
            const src = read(`chunks/${chunk}.wgsl`);
            expect(src).toMatch(/\n    uvBlend: f32,\n    uvAntiTiling: f32,\n/);
            expect(src).toMatch(/u_material\.uvBlend, u_material\.uvAntiTiling\);/);
        });
    }

    for (const chunk of ['pbrForward', 'pbrGBuffer']) {
        it(`${chunk} does not march an anti-tiled surface (programVariants.ts usesParallax)`, () => {
            expect(read(`chunks/${chunk}.wgsl`))
                .toMatch(/if \(u_material\.hasDisplacementMap != 0 && su\.mode != UV_TRIPLANAR && !su\.antiTiled\) \{/);
        });
    }
});

describe('which programs an anti-tiled material draws with', () => {
    const material = (projection: 'mesh' | 'box' | 'triplanar', antiTiling: number) => {
        const m = Material.PBR({});
        applyUvMapping(m, { uvProjection: projection, uvAntiTiling: antiTiling });
        m.properties.set('hasDisplacementMap', true);
        return m;
    };

    it('takes the extras programs and no parallax march once a projection anti-tiles', () => {
        for (const projection of ['box', 'triplanar'] as const) {
            const m = material(projection, 0.5);
            expect(antiTiled(m.properties)).toBe(true);
            expect(drawsExtras(m)).toBe(true);
            expect(usesExtras([material('mesh', 0), m])).toBe(true);
            expect(usesParallax([m])).toBe(false);
        }
    });

    it('takes the plain programs at 0, and in mesh uv whatever the setting says', () => {
        for (const m of [material('box', 0), material('mesh', 0.5)]) {
            expect(antiTiled(m.properties)).toBe(false);
            expect(drawsExtras(m)).toBe(false);
        }
        expect(usesParallax([material('box', 0)])).toBe(true);
        expect(usesParallax([material('mesh', 0.5)])).toBe(true);
    });
});
