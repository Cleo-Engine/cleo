import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Node } from '../src/core/scene/nodes/node';
import { LightProbeNode } from '../src/core/scene/nodes/lightProbeNode';
import { parseNodeJson } from '../src/core/scene/nodes/parseNodeJson';
import {
    DEFAULT_PROBE_JOB_PLAN, captureOptionsOf, probeJobPlan, probeJobSteps, probesToRelightForGi, relightFacesPerStep,
    type GiFollowState, type GiFollowingProbe,
} from '../src/graphics/render/probeJobs';
import { assignProbeShadowSlots } from '../src/graphics/shadowMath';

// What lights a light probe's capture besides its lights and the sky: ambient occlusion, its own shadows and the GI
// Volumes' indirect light, each on by default (LightProbeNode.captureOcclusion / captureShadows / captureIndirect).

const KEYS = ['captureOcclusion', 'captureShadows', 'captureIndirect'] as const;

describe('a light probe\'s capture options', () => {
    it('are all on by default, and left out of the saved node while on', async () => {
        const probe = new LightProbeNode('probe');
        for (const k of KEYS) expect(probe[k]).toBe(true);
        const json = await probe.serialize();
        for (const k of KEYS) expect(k in json).toBe(false);
    });

    it('round-trip each one switched off', async () => {
        for (const k of KEYS) {
            const probe = new LightProbeNode('probe');
            probe[k] = false;
            const json = await probe.serialize();
            expect(json[k]).toBe(false);
            const parent = new Node('parent');
            parseNodeJson(parent, json);
            const restored = parent.children[0] as LightProbeNode;
            for (const other of KEYS) expect(restored[other]).toBe(other !== k);
        }
    });

    it('read a probe saved before they existed as on', async () => {
        const json = await new LightProbeNode('old').serialize();
        for (const k of KEYS) delete json[k];
        const parent = new Node('parent');
        parseNodeJson(parent, json);
        const restored = parent.children[0] as LightProbeNode;
        for (const k of KEYS) expect(restored[k]).toBe(true);
    });

    it('ask for a relight when one changes, and only then', () => {
        for (const k of KEYS) {
            const probe = new LightProbeNode('probe');
            probe.takeBakeRequests();
            probe[k] = true;                       // unchanged
            expect(probe.needsRelight).toBe(false);
            probe[k] = false;
            expect(probe.needsRelight).toBe(true);
            expect(probe.needsBake).toBe(false);   // what the capture is lit with, not what it captured
        }
    });
});

describe('a probe job\'s plan follows its capture options', () => {
    const all = { occlusion: true, shadows: true, indirect: true };
    const none = { occlusion: false, shadows: false, indirect: false };

    it('keeps the plain plan for a plain probe', () => {
        expect(probeJobSteps('bake', DEFAULT_PROBE_JOB_PLAN).map(s => s.kind))
            .toEqual(['gbuffer', 'shadow', 'relight', 'filter', 'filter', 'filter']);
    });

    it('draws the probe\'s own spot and point maps right after its sun map, and neither with shadows off', () => {
        expect(probeJobSteps('relight', probeJobPlan(all, 128)).map(s => s.kind))
            .toEqual(['shadow', 'punctualShadow', 'relight', 'filter', 'filter', 'filter']);
        const off = probeJobSteps('bake', probeJobPlan(none, 128)).map(s => s.kind);
        expect(off).not.toContain('shadow');
        expect(off).not.toContain('punctualShadow');
    });

    it('spreads a heavy relight of a large probe over frames, covering each face once, in order', () => {
        expect(relightFacesPerStep(128, true)).toBe(6);
        expect(relightFacesPerStep(256, true)).toBe(3);
        expect(relightFacesPerStep(512, true)).toBe(2);
        expect(relightFacesPerStep(512, false)).toBe(6);
        for (const res of [64, 256, 512]) {
            const faces = probeJobSteps('relight', probeJobPlan(all, res))
                .flatMap(s => s.kind === 'relight' ? [...s.faces] : []);
            expect(faces).toEqual([0, 1, 2, 3, 4, 5]);
        }
        expect(probeJobSteps('relight', probeJobPlan({ ...none, shadows: true }, 512)).filter(s => s.kind === 'relight')).toHaveLength(1);
    });

    it('takes the options from the probe', () => {
        const probe = new LightProbeNode('p');
        probe.captureIndirect = false;
        expect(captureOptionsOf(probe)).toEqual({ occlusion: true, shadows: true, indirect: false });
    });
});

describe('probes lit by the GI Volumes relight when the volumes\' light changes (probesToRelightForGi)', () => {
    type P = GiFollowingProbe & { name: string; sig: number; busy?: boolean; sweeping?: boolean };
    const probe = (name: string, sig: number, extra: Partial<P> = {}): P => ({ name, sig, captureIndirect: true, hasBakedMaps: true, ...extra });
    const timing = { settled: (p: P) => !p.sweeping, quietMs: 1500, maxWaitMs: 5000 };
    const run = (probes: P[], states: WeakMap<P, GiFollowState>, now: number) =>
        probesToRelightForGi(probes, p => p.sig, states, p => !!p.busy, now, timing).map(p => p.name);

    it('only records a probe seen for the first time, then relights it once its volumes\' light has changed and held', () => {
        const states = new WeakMap<P, GiFollowState>();
        const a = probe('a', 1);
        expect(run([a], states, 0)).toEqual([]);
        expect(run([a], states, 100)).toEqual([]);
        a.sig = 2;
        expect(run([a], states, 200)).toEqual([]);       // just changed
        expect(run([a], states, 1000)).toEqual([]);      // not held long enough yet
        expect(run([a], states, 1800)).toEqual(['a']);   // held 1.6 s, settled
        expect(run([a], states, 4000)).toEqual([]);      // lit with it now
    });

    it('waits out a burst of changes and relights once at the end', () => {
        const states = new WeakMap<P, GiFollowState>();
        const a = probe('a', 1);
        run([a], states, 0);
        const relit: number[] = [];
        for (let t = 100; t <= 3000; t += 100) {
            if (t <= 1500 && t % 300 === 0) a.sig++;      // a volume capturing its probes in bursts
            if (run([a], states, t).length) relit.push(t);
        }
        expect(relit).toEqual([3000]);
    });

    it('waits for the volumes to settle, but no longer than the longest wait', () => {
        const states = new WeakMap<P, GiFollowState>();
        const a = probe('a', 1, { sweeping: true });
        run([a], states, 0);
        a.sig = 2;
        expect(run([a], states, 100)).toEqual([]);
        expect(run([a], states, 3000)).toEqual([]);      // held, but the volumes still sweep
        expect(run([a], states, 5200)).toEqual(['a']);   // five seconds is the most it waits
        a.sig = 3;
        expect(run([a], states, 6000)).toEqual([]);
        expect(run([a], states, 10300)).toEqual([]);
        expect(run([a], states, 11100)).toEqual(['a']);  // a light that never stops: five seconds after each change
    });

    it('waits for a busy probe', () => {
        const states = new WeakMap<P, GiFollowState>();
        const a = probe('a', 1);
        run([a], states, 0);
        a.sig = 2; a.busy = true;
        expect(run([a], states, 100)).toEqual([]);
        expect(run([a], states, 9000)).toEqual([]);
        a.busy = false;
        expect(run([a], states, 9100)).toEqual(['a']);
    });

    it('forgets a change that went back before it relit', () => {
        const states = new WeakMap<P, GiFollowState>();
        const a = probe('a', 1);
        run([a], states, 0);
        a.sig = 2; run([a], states, 100);
        a.sig = 1;
        expect(run([a], states, 9000)).toEqual([]);
    });

    it('leaves out probes not lit by the volumes, and probes not baked yet', () => {
        const states = new WeakMap<P, GiFollowState>();
        const off = probe('off', 1, { captureIndirect: false }), fresh = probe('fresh', 1, { hasBakedMaps: false });
        run([off, fresh], states, 0);
        off.sig = fresh.sig = 2;
        expect(run([off, fresh], states, 9000)).toEqual([]);
    });
});

describe('a probe capture\'s own shadow slots (assignProbeShadowSlots)', () => {
    it('gives the lights nearest the probe a slot each, spots and points apart, up to the caps', () => {
        const slots = assignProbeShadowSlots([
            { id: 'p-far', kind: 'point', distance: 30 },
            { id: 's-near', kind: 'spot', distance: 2 },
            { id: 'p-near', kind: 'point', distance: 1 },
            { id: 'p-mid', kind: 'point', distance: 10 },
            { id: 's-far', kind: 'spot', distance: 9 },
        ], 1, 2);
        expect([...slots.spot]).toEqual([['s-near', 0]]);
        expect([...slots.point]).toEqual([['p-near', 0], ['p-mid', 1]]);
    });

    it('breaks a tie by id, so a relight hands out the same maps', () => {
        const a = assignProbeShadowSlots([{ id: 'b', kind: 'spot', distance: 5 }, { id: 'a', kind: 'spot', distance: 5 }], 4, 4);
        const b = assignProbeShadowSlots([{ id: 'a', kind: 'spot', distance: 5 }, { id: 'b', kind: 'spot', distance: 5 }], 4, 4);
        expect([...a.spot]).toEqual([['a', 0], ['b', 1]]);
        expect([...b.spot]).toEqual([...a.spot]);
    });
});

// The GPU half needs a device: these pin the wiring that keeps a capture's terms apart from the frame's.
describe('the capture terms\' wiring', () => {
    const read = (p: string) => readFileSync(new URL(`../src/graphics/${p}`, import.meta.url), 'utf8');
    const body = (src: string, start: string, end: string) => {
        const i = src.indexOf(start);
        expect(i, start).toBeGreaterThanOrEqual(0);
        const j = src.indexOf(end, i + start.length);
        return src.slice(i, j < 0 ? undefined : j);
    };

    it('gives the GI relights a bake grid of their own (a probe\'s records carry its own shadow slots)', () => {
        const gi = read('render/gi/giSystem.ts');
        expect(gi.match(/beginBakeLights\(scene, this\._lighting\.giBakeLightGrid\)/g)).toHaveLength(2);
        expect(gi).not.toMatch(/beginBakeLights\(scene\)/);
    });

    it('addresses every light record\'s shadow map through whichever atlas the lighting reads', () => {
        const lighting = read('render/lighting.ts');
        const pack = body(lighting, 'public packLightRecords(', 'private readonly _areaTangent');
        expect(pack).not.toMatch(/spotSlots\.layerOf|pointSlots\.layerOf/);
        expect(pack).toMatch(/spotLayerOf\(/);
        expect(pack).toMatch(/pointLayerOf\(/);
        const renderer = read('renderer.ts');
        expect(renderer).toMatch(/spotShadows: \(\) => this\._shadows\.spotShadowTexture/);
        expect(renderer).toMatch(/pointShadows: \(\) => this\._shadows\.pointShadowTexture/);
    });

    it('resolves a face\'s occlusion and GI with its raw matrices, as the relight lights it', () => {
        expect(body(read('render/ssil.ts'), 'public probeOcclusion(', 'private static readonly _IDENTITY')).not.toMatch(/uvConsuming|uvProducing/);
        expect(body(read('render/gi/giSystem.ts'), 'public resolveProbeFace(', 'public lightSignature(')).not.toMatch(/uvConsuming|uvProducing/);
    });

    it('draws the probe\'s own punctual maps outside the capture state, and reads them only with shadows on', () => {
        const baker = read('render/probeBaker.ts');
        expect(body(baker, "case 'punctualShadow':", "case 'relight':")).not.toMatch(/_withCaptureState/);
        const relight = body(baker, 'private _relight(', 'private _forwardOnlyModels(');
        expect(relight).toMatch(/if \(options\.shadows\) \{\s*this\._shadows\.activateProbeShadows\(\);\s*this\._shadows\.activateProbePunctualShadows\(\);/);
        expect(relight).toMatch(/punctualShadowsSuppressed = false/);
    });

    it('keeps the camera\'s spot tint layers out of a capture reading its own spot maps', () => {
        expect(body(read('render/shadows.ts'), 'public uploadShadowUniforms(', 'private _packCascadeUniforms(')).toMatch(/tint\.upload\([^)]*!pp && spotOn\)/);
    });

    it('stands GI\'s new members in for a build without GI', () => {
        const stub = body(read('render/featureSubsystems.ts'), 'export function createNullGi(', '// --- Volumetric fog');
        expect(stub).toMatch(/resolveProbeFace: \(\) => null/);
        expect(stub).toMatch(/lightSignature: \(\) => 0/);
    });
});
