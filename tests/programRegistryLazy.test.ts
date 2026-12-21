import { describe, it, expect } from 'vitest';
import { ProgramRegistry } from '../src/graphics/render/programRegistry';
import { PROGRAM_CLASS } from '../src/graphics/programClass';
import { programTable } from '../src/graphics/render/programs';
import { ShaderManager } from '../src/graphics/systems/shaderManager';
import type { ShaderProgram, ShaderProgramDescriptor } from '../src/graphics/rhi/shaderProgram';
import type { RenderSubsystems } from '../src/graphics/render/subsystems';

// Studio's engine boots with the core and editor programs only (ProgramRegistry.lazy), and links each project's
// own before its scene parses (ensurePrograms): every startup used to link the whole table, 146 programs, whatever
// the project used.

/** A device that compiles in parallel: a prepared program is ready one poll later; building it hands back a stub. */
function fakeDevice() {
    const prepared = new Map<string, number>();
    const created: string[] = [];
    const device = {
        prepareShaderProgram(d: ShaderProgramDescriptor) { prepared.set(d.label, 0); },
        isShaderProgramReady(d: ShaderProgramDescriptor) {
            const polls = (prepared.get(d.label) ?? 1) + 1;
            prepared.set(d.label, polls);
            return polls > 1;
        },
        createShaderProgram(d: ShaderProgramDescriptor) {
            created.push(d.label);
            return { label: d.label } as unknown as ShaderProgram;
        },
    };
    return { device, prepared, created };
}

function registry(lazy: boolean, programs?: string[]) {
    const fake = fakeDevice();
    const sys = { shadows: { shadowFilterMode: 0 }, visibility: { sweeping: false } } as unknown as RenderSubsystems;
    const host = { capabilities: { parallelShaderCompile: true }, deviceReady: true, device: fake.device } as never;
    return { reg: new ProgramRegistry(host, programs, false, sys, lazy), ...fake };
}

describe('a lazy boot', () => {
    it('builds the core and editor programs, none of the feature ones', () => {
        const { reg } = registry(true);
        const names = reg.programsToBuild().map(([n]) => n);
        expect(names).toEqual(expect.arrayContaining(['deferredLighting', 'screen', 'present', 'brdf', 'grid', 'outline']));
        expect(names.filter(n => PROGRAM_CLASS[n] === 'feature')).toEqual([]);
        expect(names).not.toContain('water');
        expect(names).not.toContain('pbr');
        expect(names.length).toBeLessThan(programTable().length / 2);
        expect(reg.lazy).toBe(true);
        expect(reg.buildsAll).toBe(false);
    });

    it('is not lazy beside a published list, and a renderer told neither builds everything', () => {
        expect(registry(true, ['pbr~pcf']).reg.lazy).toBe(false);
        const { reg } = registry(false);
        expect(reg.buildsAll).toBe(true);
        expect(reg.programsToBuild().length).toBeGreaterThan(programTable().length);
    });
});

describe('ensurePrograms', () => {
    it('links what a scene uses side by side, a shared source once, a variant name as its base', async () => {
        const manager = ShaderManager.Instance;
        const { reg, prepared, created } = registry(true);
        const progress: [number, number][] = [];
        const built = await reg.ensurePrograms(['pbr', 'pbr', 'terrain', 'terrainGeometry', 'particleSim~s9', 'custom:abc'],
                                               (done, total) => progress.push([done, total]));
        // terrain and terrainGeometry are one source: linked once, registered under both names as one object.
        expect(created.filter(n => n === 'terrain' || n === 'terrainGeometry')).toHaveLength(1);
        expect(manager.find('terrain')).toBe(manager.find('terrainGeometry'));
        // Every one submitted before the first was waited on.
        expect([...prepared.keys()]).toEqual(expect.arrayContaining(['pbr', 'terrain', 'particleSim']));
        expect(manager.find('particleSim')).toBeDefined();
        expect(manager.find('custom:abc')).toBeUndefined();
        expect(built).toBe(progress.at(-1)![0]);
        expect(progress[0]).toEqual([0, progress.at(-1)![1]]);
        // A second ask finds them built.
        expect(await reg.ensurePrograms(['pbr', 'terrainGeometry'])).toBe(0);
    });

    it('stops waiting when its signal is aborted', async () => {
        const { reg } = registry(true);
        const abort = new AbortController();
        abort.abort();
        expect(await reg.ensurePrograms(['cel', 'celSkinned'], undefined, abort.signal)).toBe(0);
    });
});

describe('a variant built on demand', () => {
    it('draws through its base while it compiles, unless it reads a vertex input its base does not', async () => {
        const manager = ShaderManager.Instance;
        const { reg, created } = registry(true);
        await reg.ensurePrograms(['pbrGeometry']);
        const base = manager.find('pbrGeometry');
        expect(base).toBeDefined();
        // The extras variant: its base stands in while it compiles in the background.
        expect(reg.buildOnDemand('pbrGeometryExtras')).toBe(base);
        // An Element Model batch's variant reads its element states (graphics/elementStates.ts): a pipeline laid out
        // for the base would never bind them, so it is compiled at once and served from the first draw.
        const element = reg.buildOnDemand('pbrGeometryElement');
        expect(element).toBeDefined();
        expect(element).not.toBe(base);
        expect(created).toContain('pbrGeometry~element');
    });
});
