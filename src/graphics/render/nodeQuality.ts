/**
 * Render-time raises of the quality settings that live on scene NODES rather than in the render settings: the
 * volumetric clouds' march, the god rays' samples, the fluid volumes' steps. A high-fidelity still
 * (sequencer/movie/renderStill.ts, quality 'max') sets one on the frame (`FrameView.nodeQuality`) for its renders
 * and clears it after, so the scene's nodes are never edited: nothing to restore, nothing saved by mistake.
 *
 * An override only RAISES: each count is the larger of the node's and the override's, within the shader's limits,
 * so a node already above it keeps its own. Pure, so it is tested without a device.
 */
export interface NodeQualityOverride {
    /** Volumetric clouds: view-ray steps and light steps (shader limits 192 and 12). */
    cloudSteps?: number;
    cloudLightSteps?: number;
    /** Volumetric clouds: the march's resolution scale, and whether a reduced one reconstructs over frames. */
    cloudResolutionScale?: number;
    cloudTemporalUpscale?: boolean;
    /** The sky atmosphere's volumetric god rays: samples per ray (shader limit 128). */
    godRaySamples?: number;
    /** Fluid volumes: a factor on the march's step length (below 1 is finer), its resolution scale, and its history. */
    fluidStepScale?: number;
    fluidResolutionScale?: number;
    fluidTemporal?: boolean;
}

/** The shaders' compiled limits (volumetricClouds.wgsl, volumetricGodRays.wgsl). */
export const CLOUD_MAX_STEPS = 192;
export const CLOUD_MAX_LIGHT_STEPS = 12;
export const GOD_RAY_MAX_SAMPLES = 128;

/** Everything at its most: what a high-fidelity still renders with. */
export const MAX_NODE_QUALITY: Readonly<NodeQualityOverride> = {
    cloudSteps: CLOUD_MAX_STEPS,
    cloudLightSteps: CLOUD_MAX_LIGHT_STEPS,
    cloudResolutionScale: 1,
    cloudTemporalUpscale: false,
    godRaySamples: GOD_RAY_MAX_SAMPLES,
    fluidStepScale: 0.5,
    fluidResolutionScale: 1,
    fluidTemporal: false,
};

const raise = (own: number, to: number | undefined, max: number): number =>
    to === undefined ? own : Math.min(max, Math.max(own, to));

/** A clouds node's march as a frame draws it. */
export function cloudQuality(node: { steps: number; lightSteps: number; resolutionScale: number; temporalUpscale: boolean },
                             o: NodeQualityOverride | null): { steps: number; lightSteps: number; resolutionScale: number; temporalUpscale: boolean } {
    if (!o) return { steps: node.steps, lightSteps: node.lightSteps, resolutionScale: node.resolutionScale, temporalUpscale: node.temporalUpscale };
    return {
        steps: raise(node.steps, o.cloudSteps, CLOUD_MAX_STEPS),
        lightSteps: raise(node.lightSteps, o.cloudLightSteps, CLOUD_MAX_LIGHT_STEPS),
        resolutionScale: raise(node.resolutionScale, o.cloudResolutionScale, 1),
        temporalUpscale: o.cloudTemporalUpscale ?? node.temporalUpscale,
    };
}

/** God-ray samples per ray as a frame draws them. */
export function godRaySamples(own: number, o: NodeQualityOverride | null): number {
    return o ? raise(own, o.godRaySamples, GOD_RAY_MAX_SAMPLES) : own;
}

/** A fluid volume's march as a frame draws it: its step length factor, resolution scale and history. */
export function fluidQuality(node: { stepScale: number; resolutionScale: number; temporal: boolean }, o: NodeQualityOverride | null):
        { stepScale: number; resolutionScale: number; temporal: boolean } {
    if (!o) return { stepScale: node.stepScale, resolutionScale: node.resolutionScale, temporal: node.temporal };
    return {
        stepScale: node.stepScale * Math.min(1, Math.max(0.05, o.fluidStepScale ?? 1)),
        resolutionScale: raise(node.resolutionScale || 1, o.fluidResolutionScale, 1),
        temporal: o.fluidTemporal ?? node.temporal,
    };
}
