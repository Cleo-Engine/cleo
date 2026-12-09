import type { LightProbeNode } from '../../core/scene/nodes/lightProbeNode';

/**
 * Light probe bakes, TIME-SLICED: a bake is a job of small steps, one step a frame, one job at a time, so
 * no frame pays for a whole capture. The probe keeps the maps and the atlas layer it had until its job's
 * last step swaps the new ones in.
 *
 * A probe is RELIGHTABLE: a full bake captures its scene once as a G-buffer (one face a step), and a
 * relight lights that G-buffer again (the sun moved, a light changed) without drawing any geometry but the
 * sun's shadow — what a time of day needs (the Far Cry / Assassin's Creed / Frostbite practice).
 *
 * Pure, so the order and the steps are tested without a device.
 */

/**
 * One step of a probe job. Every step is one frame's work, but 'gbuffer' is the capture of all six faces,
 * spread over as many frames as its draw budget needs (ProbeBaker: `GBUFFER_DRAWS_PER_FRAME`).
 */
export type ProbeJobStep =
    | { kind: 'gbuffer' }                              // capture the six faces' G-buffers (bake only)
    | { kind: 'shadow' }                               // the probe's sun shadow map
    | { kind: 'punctualShadow' }                       // the probe's own spot and point shadow maps
    | { kind: 'relight'; faces: readonly number[] }    // light these faces into the source cube
    | { kind: 'filter'; mips: readonly number[]; finish: boolean };   // prefilter into the atlas; last: swap in

export type ProbeJobKind = 'bake' | 'relight' | 'filter';

/**
 * What lights a probe's capture besides its lights and the sky (LightProbeNode.captureOcclusion/Shadows/Indirect),
 * taken when its job starts so one job never mixes two settings.
 */
export interface ProbeCaptureOptions { occlusion: boolean; shadows: boolean; indirect: boolean }

export function captureOptionsOf(probe: { captureOcclusion: boolean; captureShadows: boolean; captureIndirect: boolean }): ProbeCaptureOptions {
    return { occlusion: !!probe.captureOcclusion, shadows: !!probe.captureShadows, indirect: !!probe.captureIndirect };
}

/** How a job's lighting is laid out in steps. */
export interface ProbeJobPlan {
    /** The sun's shadow map of the probe's own ('shadow'). */
    sunShadow: boolean;
    /** The spot and point shadow maps of the probe's own ('punctualShadow'). */
    punctualShadows: boolean;
    /** Faces lit per 'relight' step (6: all in one). */
    facesPerRelight: number;
}

/** The plan of a probe lit by its lights and the sun's shadow alone. */
export const DEFAULT_PROBE_JOB_PLAN: ProbeJobPlan = { sunShadow: true, punctualShadows: false, facesPerRelight: 6 };

/**
 * Faces lit per relight step. A face lit with its ambient occlusion traced and the GI Volumes resolved on it costs a
 * few times a plain one, so a large probe spreads its six over two or three frames (its reflection is swapped in only
 * once the filter finishes, so nothing half-lit shows there).
 */
export function relightFacesPerStep(res: number, heavy: boolean): number {
    if (!heavy) return 6;
    if (res >= 512) return 2;
    if (res >= 256) return 3;
    return 6;
}

/** The step plan for a probe captured with `options` at `res`. */
export function probeJobPlan(options: ProbeCaptureOptions, res: number): ProbeJobPlan {
    return {
        sunShadow: options.shadows,
        punctualShadows: options.shadows,
        facesPerRelight: relightFacesPerStep(res, options.occlusion || options.indirect),
    };
}

/** The steps of one job, in order. */
export function probeJobSteps(kind: ProbeJobKind, plan: ProbeJobPlan = DEFAULT_PROBE_JOB_PLAN): ProbeJobStep[] {
    const steps: ProbeJobStep[] = [];
    if (kind === 'bake') steps.push({ kind: 'gbuffer' });
    if (kind !== 'filter') {
        if (plan.sunShadow) steps.push({ kind: 'shadow' });
        if (plan.punctualShadows) steps.push({ kind: 'punctualShadow' });
        const per = Math.min(6, Math.max(1, Math.floor(plan.facesPerRelight) || 6));
        for (let first = 0; first < 6; first += per) {
            const faces: number[] = [];
            for (let f = first; f < Math.min(6, first + per); f++) faces.push(f);
            steps.push({ kind: 'relight', faces });
        }
    }
    // The source cube's mips and the mirror level first, then mip 1 (roughness 0.25 at 128 px) on its own,
    // most of the filter's GPU time, then the rest, which together cost about a third of it.
    steps.push({ kind: 'filter', mips: [0], finish: false });
    steps.push({ kind: 'filter', mips: [1], finish: false });
    steps.push({ kind: 'filter', mips: [2, 3, 4], finish: true });
    return steps;
}

export interface ProbeJobChoice { probe: LightProbeNode; kind: ProbeJobKind }

/**
 * The next probe job: of the probes that need one, the most urgent, nearest the camera within a tier.
 *  0. never baked (it lights nothing until it is): a bake, or a relight when its scene is captured already;
 *  1. baked, but with no reflection in the atlas (the atlas was regrown): a filter;
 *  2. a bake asked for (the Bake button, a resolution change): a bake;
 *  3. a relight asked for (a time of day, a light changed): a relight, or a bake when no G-buffer exists;
 *  4. a realtime probe due its refresh: a bake (it exists to see moving things).
 * `hasGBuffer` says whether a probe's scene is captured and still valid.
 */
export function nextProbeJob(probes: Iterable<LightProbeNode>, camera: ArrayLike<number>, now: number,
                             hasGBuffer: (probe: LightProbeNode) => boolean): ProbeJobChoice | null {
    let best: ProbeJobChoice | null = null;
    let bestTier = Infinity;
    let bestDistance = Infinity;
    for (const probe of probes) {
        let tier: number;
        let kind: ProbeJobKind;
        const due = probe.mode === 'realtime' && (now - probe.lastBakeTime) >= probe.updateFrequency * 1000;
        // A probe with a captured scene already (Play's copy of a probe Studio captured) only needs it lit.
        if (!probe.hasBakedMaps) { tier = 0; kind = hasGBuffer(probe) ? 'relight' : 'bake'; }
        else if (probe.affectsReflections && probe.reflectionLayer < 0) { tier = 1; kind = 'filter'; }
        else if (probe.needsBake) { tier = 2; kind = 'bake'; }
        else if (probe.needsRelight) { tier = 3; kind = hasGBuffer(probe) ? 'relight' : 'bake'; }
        else if (due) { tier = 4; kind = 'bake'; }
        else continue;
        const p = probe.worldPosition;
        const d = (p[0] - camera[0]) ** 2 + (p[1] - camera[1]) ** 2 + (p[2] - camera[2]) ** 2;
        if (tier < bestTier || (tier === bestTier && d < bestDistance)) {
            best = { probe, kind }; bestTier = tier; bestDistance = d;
        }
    }
    return best;
}

/** What `probesToRelightForSun` needs of a probe. */
export interface SunFollowingProbe {
    readonly relightDegrees: number;
    readonly hasBakedMaps: boolean;
}

/**
 * The probes the sun has turned far enough for to relight themselves (`LightProbeNode.relightDegrees`), given
 * the direction the sun now travels in and the one each probe was last lit with (`litWith`, updated here).
 * A probe seen for the first time, or not yet baked, only records the direction: its bake lights it anyway.
 */
export function probesToRelightForSun<P extends SunFollowingProbe>(probes: Iterable<P>, sunDir: ArrayLike<number> | null,
                                                                    litWith: WeakMap<P, [number, number, number]>): P[] {
    if (!sunDir) return [];
    const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]) || 1;
    const d: [number, number, number] = [sunDir[0] / len, sunDir[1] / len, sunDir[2] / len];
    const out: P[] = [];
    for (const probe of probes) {
        if (!(probe.relightDegrees > 0)) continue;
        const last = litWith.get(probe);
        if (!last || !probe.hasBakedMaps) { litWith.set(probe, d); continue; }
        const cos = Math.min(1, Math.max(-1, last[0] * d[0] + last[1] * d[1] + last[2] * d[2]));
        if (Math.acos(cos) * 180 / Math.PI <= probe.relightDegrees) continue;
        litWith.set(probe, d);
        out.push(probe);
    }
    return out;
}

/** What `probesToRelightForGi` needs of a probe. */
export interface GiFollowingProbe {
    readonly captureIndirect: boolean;
    readonly hasBakedMaps: boolean;
}

/** When `probesToRelightForGi` relights a probe whose volumes' light changed. */
export interface GiRelightTiming {
    /** Whether the volumes round the probe have finished relighting (GiSystem.lightSettled). */
    settled: (probe: any) => boolean;
    /** How long their light must have held still, settled, before the probe relights. */
    quietMs: number;
    /** The longest a changed light waits for that (a light that never stops, a scene still settling its rooms). */
    maxWaitMs: number;
}

/** What `probesToRelightForGi` keeps per probe. */
export interface GiFollowState {
    /** The volumes' light the probe was last lit with (its relight records it: `litWithGi`). */
    lit: number;
    /** The light last seen, and since when. */
    seen: number;
    seenAt: number;
    /** Since when the light seen has differed from `lit`, or -1 while it has not. */
    pendingSince: number;
}

/** Record that `probe` is being lit with the volumes' light `signature` (its relight starts). */
export function litWithGi<P extends object>(states: WeakMap<P, GiFollowState>, probe: P, signature: number, now: number): void {
    states.set(probe, { lit: signature, seen: signature, seenAt: now, pendingSince: -1 });
}

/**
 * The probes lit by the GI Volumes (`captureIndirect`) whose volumes' light has changed since they were last lit: a
 * volume round them finished a relight (the sun moved, a lamp changed, its bake loaded, its probes were captured).
 * `signatureOf` is the light of the volumes round a probe (GiSystem.lightSignature). A probe seen for the first time
 * only records it, and a probe busy baking or relighting is left for later. A change relights the probe once the
 * light has held still for `quietMs` with the volumes settled — a change sweeps a volume several times as its bounce
 * converges, and a scene loading captures its probes in bursts, and only the light at the end counts — or once it
 * has waited `maxWaitMs`, so a light that never stops (a sun keyed across the day) keeps the probe in step that often.
 */
export function probesToRelightForGi<P extends GiFollowingProbe>(probes: Iterable<P>, signatureOf: (probe: P) => number,
                                                                  states: WeakMap<P, GiFollowState>, busy: (probe: P) => boolean,
                                                                  now: number, timing: GiRelightTiming): P[] {
    const out: P[] = [];
    for (const probe of probes) {
        if (!probe.captureIndirect || !probe.hasBakedMaps) continue;
        const signature = signatureOf(probe);
        const st = states.get(probe);
        if (!st) { litWithGi(states, probe, signature, now); continue; }
        if (signature !== st.seen) { st.seen = signature; st.seenAt = now; }
        if (signature === st.lit) { st.pendingSince = -1; continue; }
        if (st.pendingSince < 0) st.pendingSince = now;
        if (busy(probe)) continue;
        const quiet = now - st.seenAt >= timing.quietMs && timing.settled(probe);
        if (!quiet && now - st.pendingSince < timing.maxWaitMs) continue;
        litWithGi(states, probe, signature, now);
        out.push(probe);
    }
    return out;
}
