import { describe, expect, it } from 'vitest';
import { programTable } from '../src/graphics/render/programs';

// A texture `u_tree_texture` is the GLSL sampler `u_tree`, so a uniform block member called `u_tree` in the same
// program is a second thing of that name on WebGL 2, where a uniform is set by name: the write went to the sampler
// and the member stayed 0, on that backend alone. (A Point Cloud's points were all drawn at their largest.)

/** Known clashes, still to rename: on WebGL 2 the local exposure settings never reach these two programs. */
const KNOWN = ['present: u_localExposure', 'outlinePost: u_localExposure'];

describe('the program table', () => {
    it('names no uniform block member as one of the program\'s samplers', () => {
        const clashes: string[] = [];
        let members = 0;
        for (const [name, program] of programTable()) {
            const p = program as { resources?: readonly { kind: string; glslName: string }[]; uniformBlocks?: readonly unknown[] };
            const samplers = new Set((p.resources ?? []).filter(r => r.kind === 'texture').map(r => r.glslName));
            for (const block of (p.uniformBlocks ?? []) as { members: { name: string }[] }[])
                for (const m of block.members) { members++; if (samplers.has(m.name)) clashes.push(`${name}: ${m.name}`); }
        }
        expect(members).toBeGreaterThan(500);
        expect(clashes.filter(c => !KNOWN.includes(c))).toEqual([]);
    });
});
