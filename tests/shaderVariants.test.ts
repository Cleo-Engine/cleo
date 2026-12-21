import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
// @ts-expect-error -- plain .mjs shared with the bundler config; it has no declarations.
import { translateWgsl } from '../tools/wgslTranslate.mjs';
// @ts-expect-error -- same.
import { resolveIncludes, listVariants } from '../tools/shaderIncludes.mjs';

/**
 * A variant is the same program with code compiled out, swapped in for it at draw time — so it must be
 * a drop-in replacement in every way the engine can observe:
 *
 *  - the same bindings, uniform blocks and vertex inputs (the bind groups and buffers built for the base
 *    are the ones it gets);
 *  - every texture and block the base actually READS still read: WebGPU derives a pipeline's bind-group
 *    layout from what the shader uses, so a binding a variant stopped touching disappears from its
 *    layout and the shared bind group fails validation. Stripped modules keep a never-taken read;
 *  - the identical vertex stage: vertex buffers are packed to the attribute layout reflected off the
 *    BASE program, and a variant with different active attributes would read them wrongly.
 */

const WGSL_DIR = join(__dirname, '..', 'src', 'graphics', 'shaders', 'wgsl');

type Program = { vertex?: string; fragment?: string; resources: { glslName: string; kind: string }[];
                 uniformBlocks: unknown; vertexInputs: unknown };

async function compose(file: string, source: string, defines: object): Promise<Program> {
    const composed = resolveIncludes(source, dirname(file), {
        read: (p: string) => readFileSync(p, 'utf-8'),
        resolve: (dir: string, rel: string) => join(dir, rel),
        defines,
    });
    return translateWgsl(composed, file);
}

const FAMILIES = await Promise.all(readdirSync(WGSL_DIR, { withFileTypes: true })
    .filter(e => e.isFile() && e.name.endsWith('.wgsl'))
    .map(async e => {
        const file = join(WGSL_DIR, e.name);
        const source = readFileSync(file, 'utf-8');
        const variants = listVariants(source) as { tag: string; defines: object }[];
        if (variants.length === 0) return null;
        const base = await compose(file, source, {});
        const built = await Promise.all(variants.map(async v => ({ tag: v.tag, program: await compose(file, source, v.defines) })));
        return { name: e.name, base, variants: built };
    }))
    .then(all => all.filter(Boolean) as { name: string; base: Program; variants: { tag: string; program: Program }[] }[]);

/** The binding names a program's GLSL references, outside their declarations. */
function used(program: Program): string[] {
    const glsl = (program.vertex ?? '') + '\n' + (program.fragment ?? '');
    const names = new Set(program.resources.filter(r => r.kind !== 'sampler').map(r => r.glslName));
    return [...names].filter(n => new RegExp(String.raw`\b${n}\b`).test(glsl.replace(/^.*\buniform\b.*$/gm, ''))).sort();
}

/**
 * Variants that ADD bindings on purpose: the per-pixel lit particle draws declare the frame's lighting group
 * (shadow cascades, light grid) that the base program does not, so only a draw that binds it may use them
 * (graphics/particles/particleRenderer.ts `_litReady`). They keep every base binding and the vertex interface.
 */
const ADDS_BINDINGS = new Set(['lit']);

/**
 * Variants that ADD a vertex input on purpose: an Element Model batch's element states (graphics/elementStates.ts),
 * in a vertex buffer of their own that only an element batch's draw binds (render/elementStateBinding.ts). They are
 * chosen by name for those draws, never swapped in for the base. They also LEAVE OUT the texture coordinates and the
 * tangent frame: a batch's vertex is its position and normal (Model.vertexProgram), a buffer every pass drawing it
 * reads by this program's layout. Every other base input stays at its location.
 */
const ADDS_VERTEX_INPUT = new Set(['element', 'pcf.element', 'poisson.element', 'pcf.elementGhost', 'poisson.elementGhost']);
const ELEMENT_INPUT = 'a_elementState';
const ELEMENT_LEAVES_OUT = new Set(['a_texCoord', 'a_tangent', 'a_bitangent']);

describe('shader variants are drop-in replacements for their base program', () => {
    it('has variant families to check', () => {
        expect(FAMILIES.length).toBeGreaterThan(0);
    });

    it('declare the same bindings, blocks and vertex inputs', () => {
        for (const { name, base, variants } of FAMILIES) for (const { tag, program } of variants) {
            if (ADDS_BINDINGS.has(tag)) {
                expect(program.resources, `${name}~${tag} resources`).toEqual(expect.arrayContaining(base.resources));
            } else {
                expect(program.resources, `${name}~${tag} resources`).toEqual(base.resources);
                expect(program.uniformBlocks, `${name}~${tag} uniform blocks`).toEqual(base.uniformBlocks);
            }
            if (ADDS_VERTEX_INPUT.has(tag)) {
                const inputs = program.vertexInputs as { name: string }[];
                const baseInputs = (base.vertexInputs as { name: string }[]).filter(i => !ELEMENT_LEAVES_OUT.has(i.name));
                expect(inputs.filter(i => i.name !== ELEMENT_INPUT), `${name}~${tag} vertex inputs`).toEqual(baseInputs);
                expect(inputs.some(i => i.name === ELEMENT_INPUT), `${name}~${tag} reads the element states`).toBe(true);
                expect(inputs.some(i => ELEMENT_LEAVES_OUT.has(i.name)), `${name}~${tag} reads no uv or tangent frame`).toBe(false);
            } else expect(program.vertexInputs, `${name}~${tag} vertex inputs`).toEqual(base.vertexInputs);
        }
    });

    it('still read every texture and block the base reads', () => {
        for (const { name, base, variants } of FAMILIES) for (const { tag, program } of variants) {
            if (ADDS_BINDINGS.has(tag)) expect(used(program), `${name}~${tag}: a binding stopped being read`).toEqual(expect.arrayContaining(used(base)));
            else expect(used(program), `${name}~${tag}: a binding stopped being read`).toEqual(used(base));
        }
    });

    /**
     * naga writes every struct in the module into both stages, so a variant whose FRAGMENT OUTPUT gains
     * a member (the parallax variants add `frag_depth`) shows that struct in its vertex text too. A
     * declaration nothing in the vertex stage uses cannot change its attributes, so those structs — and
     * only those — are compared out.
     */
    // Plus the fragment-only helper structs a variant brings in (the material extras' per-fragment inputs,
    // chunks/materialExtrasLit.wgsl and chunks/materialExtrasLighting.wgsl): naga declares every struct type in
    // both stages, though no vertex stage touches them. `DeferredSplitOut` is the deferred lighting's `sss` variants'
    // two outputs (render/subsurface.ts). `AntiTile` is a projection's anti-tiling (chunks/antiTile.wgsl), which only
    // the `extras` variants compile.
    const FRAGMENT_OUTPUTS = ['GBuffer', 'PomForwardOut', 'ExtrasLit', 'ExtrasClassic', 'ExtrasParts', 'DeferredSplitOut',
                              'AntiTile'];

    /** Variant tags that change the vertex stage by design (foliage wind and weather displace positions). */
    const VERTEX_VARIANTS = new Set(['wind', 'foliage', 'leanFoliage', 'prepassFoliage', 'leanOpaqueFoliage',
                                     // The instanced Cel program's foliage variants carry a shadow filter too.
                                     'pcf.foliage', 'poisson.foliage']);
    const vertexOf = (glsl: string | undefined) => (glsl ?? '').replace(
        new RegExp(String.raw`struct (${FRAGMENT_OUTPUTS.join('|')}) \{[^}]*\};\r?\n`, 'g'), '');

    /**
     * naga's GLSL backend names each fragment output after its WGSL struct member. A local of the same
     * name in the entry point then shadows it and the generated GLSL fails to compile on WebGL2
     * ("dimension mismatch") — which naga's own validation and every WGSL-side check let through.
     * That took all of Studio down: a `PomForwardOut.color` against fs_main's `var color: vec3`.
     */
    it('no fragment output shares a name with a local in the generated GLSL', () => {
        for (const { name, base, variants } of FAMILIES)
            for (const { tag, program } of [{ tag: 'base', program: base }, ...variants]) {
                const glsl = program.fragment ?? '';
                const outs = [...glsl.matchAll(/layout\(location = \d+\) out \w+ (\w+);/g)].map(m => m[1]);
                for (const out of outs)
                    expect(glsl, `${name}~${tag}: local '${out}' shadows the fragment output`)
                        .not.toMatch(new RegExp(String.raw`^\s+\w+ ${out} = `, 'm'));
            }
    });

    it('keep the vertex stage byte-identical, fragment output declarations aside', () => {
        for (const { name, base, variants } of FAMILIES) for (const { tag, program } of variants) {
            // The lit variants' vertex stage is the same code; only naga's numbering of locals shifts with the
            // extra includes, so their vertex INTERFACE is compared below instead.
            if (VERTEX_VARIANTS.has(tag) || ADDS_BINDINGS.has(tag) || ADDS_VERTEX_INPUT.has(tag)) continue;
            expect(vertexOf(program.vertex), `${name}~${tag} vertex`).toBe(vertexOf(base.vertex));
        }
    });

    /**
     * The foliage wind variant is the one that changes the vertex stage ON PURPOSE (it displaces the
     * position). What it must not change is the vertex INTERFACE: the same attributes at the same
     * locations, and the same uniform blocks — the VAO and the uniform buffer are shared with the base
     * program, and a mesh initialized from one is drawn by the other.
     */
    it('a vertex-changing variant keeps the base program attributes and uniform blocks', () => {
        const iface = (glsl: string | undefined) => [
            ...(glsl ?? '').matchAll(/^(?:layout\(location = \d+\) in .*|layout\(std140\) uniform [^{]*\{[^}]*\}.*)$/gm),
        ].map(m => m[0]).join('\n');
        let checked = 0;
        for (const { name, base, variants } of FAMILIES) for (const { tag, program } of variants) {
            if (!VERTEX_VARIANTS.has(tag) && !ADDS_BINDINGS.has(tag)) continue;
            expect(iface(program.vertex), `${name}~${tag} vertex interface`).toBe(iface(base.vertex));
            checked++;
        }
        expect(checked).toBeGreaterThan(0);
    });
});
