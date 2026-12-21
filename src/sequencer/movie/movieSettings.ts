import type { RenderSettings } from '../../graphics/render/settingsTypes';
import { fogTileToFit } from '../../core/math';

/**
 * The render settings a movie draws with, from the project's own (renderer.getRenderSettings()).
 *
 * Cinematic quality raises what only costs time — resolution scales to 1, sample and step counts, shadow
 * and shelter map sizes, GI rays per frame, the Ultra tier's clouds — and turns off what trades the picture
 * for frame time (staggered shadow cascades, asynchronous occlusion verdicts). It never touches the LOOK:
 * exposure, tone curve, grading, bloom, fog, draw distances, which effects are on at all, and the shadows'
 * filter. Those are the project's, and the movie must look like the application.
 *
 * Anti-aliasing and motion blur follow the samples. With two or more per frame the movie's own average does
 * both (render/movieCapture.ts), so TAA, FXAA and the post motion blur are off — they would filter an image
 * that is already filtered, and TAA's history would smear across samples. With one sample the frame is
 * what Play shows: the project's TAA, and its motion blur set to the shutter (a 180° shutter blurs half a
 * frame's movement, as a camera does).
 */

export interface MovieQuality {
    samples: number;
    /** The shutter as a fraction of the frame (180° = 0.5). */
    shutter: number;
    /** Raise every cost-only quality setting (on by default in the dialog). */
    cinematic: boolean;
}

/** Ultra-tier floors and the movie's own ceilings for the counts it raises. */
const CINEMATIC = {
    ssaoSamples: 64,
    ssrSteps: 64,
    giRaysPerFrame: 1 << 20,
    giFillDrawsPerFrame: 512,
    volumetricFogTileSize: 12,
    volumetricFogSlices: 96,
    weatherShelterResolution: 2048,
    shadowMapResolution: 4096,
    shadowCascades: 4,
    particleLodDistanceScale: 1.5,
} as const;

const atLeast = (value: number | undefined, floor: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(value, floor) : floor;

export function movieRenderSettings(project: RenderSettings, quality: MovieQuality): Partial<RenderSettings> {
    const out: Partial<RenderSettings> = { ...project };
    if (quality.cinematic) {
        // The Ultra tier first (it is also what pushes Ultra's cloud march to the scene's clouds), then every
        // project key on top of it, then the raised ones: the tier's enable flags never win over the project's.
        Object.assign(out, {
            quality: 'ultra',
            renderScale: 1,
            ssaoResolutionScale: 1,
            ssaoSamples: atLeast(project.ssaoSamples, CINEMATIC.ssaoSamples),
            ssrResolutionScale: 1,
            ssrSteps: atLeast(project.ssrSteps, CINEMATIC.ssrSteps),
            giResolutionScale: 1,
            giRaysPerFrame: atLeast(project.giRaysPerFrame, CINEMATIC.giRaysPerFrame),
            giFillDrawsPerFrame: atLeast(project.giFillDrawsPerFrame, CINEMATIC.giFillDrawsPerFrame),
            volumetricFogTileSize: Math.min(project.volumetricFogTileSize ?? CINEMATIC.volumetricFogTileSize, CINEMATIC.volumetricFogTileSize),
            volumetricFogSlices: atLeast(project.volumetricFogSlices, CINEMATIC.volumetricFogSlices),
            weatherShelterResolution: atLeast(project.weatherShelterResolution, CINEMATIC.weatherShelterResolution),
            shadowMapResolution: atLeast(project.shadowMapResolution, CINEMATIC.shadowMapResolution),
            shadowCascades: atLeast(project.shadowCascades, CINEMATIC.shadowCascades),
            particleLodDistanceScale: atLeast(project.particleLodDistanceScale, CINEMATIC.particleLodDistanceScale),
            shadowStagger: false,
            occlusionQueries: false,
        } satisfies Partial<RenderSettings>);
    }
    if (Math.floor(quality.samples) >= 2) {
        out.taaEnabled = false;
        out.fxaaEnabled = false;
        out.motionBlurEnabled = false;
    } else if (project.motionBlurEnabled) {
        out.motionBlurIntensity = Math.min(1, Math.max(0, quality.shutter));
    }
    return out;
}

/** The engine's own ceilings for what a high-fidelity still raises past the cinematic floors (the setters' clamps). */
export const MAX_STILL = {
    ssaoSamples: 64,
    ssrSteps: 128,
    volumetricFogTileSize: 4,
    volumetricFogSlices: 128,
    weatherShelterResolution: 4096,
    spotShadowResolution: 2048,
    pointShadowResolution: 1024,
    translucentShadowResolution: 2048,
    particleLodDistanceScale: 4,
    terrainLodDistanceScale: 4,
} as const;

/** Slices per row of the volumetric fog's atlas (render/volumetricFog.ts ATLAS_COLUMNS). */
const FOG_ATLAS_COLUMNS = 8;

export interface StillFrame {
    width: number;
    height: number;
    /** The device's largest texture side (Renderer.maxMovieSize): the fog's atlas has to fit it. */
    maxTexture: number;
    samples: number;
}

/**
 * The render settings of a HIGH-FIDELITY still (Studio's View ▸ High-Fidelity Screenshot): the movie's cinematic
 * ones, then every cost-only setting at the engine's ceiling — the SSR march, the volumetric fog's grid (as fine
 * as the device can hold at this size), the weather shelter, the spot, point and translucent shadow maps, particle
 * and terrain detail out to four times as far, grass never thinned, and no light culled on a verdict a frame late.
 * The LOOK is still the project's: which effects are on, exposure and grading, fog distance, the shadows' filter
 * and softness, draw distances. The scene nodes' own quality (the clouds' march, the god rays, the
 * fluid volumes) is raised at render time instead (render/nodeQuality.ts MAX_NODE_QUALITY), never written to them.
 */
export function maxStillSettings(project: RenderSettings, frame: StillFrame): Partial<RenderSettings> {
    const out = movieRenderSettings(project, { samples: frame.samples, shutter: 0, cinematic: true });
    const slices = MAX_STILL.volumetricFogSlices;
    Object.assign(out, {
        ssaoSamples: MAX_STILL.ssaoSamples,
        ssrSteps: MAX_STILL.ssrSteps,
        volumetricFogSlices: slices,
        volumetricFogTileSize: fogTileToFit(MAX_STILL.volumetricFogTileSize, frame.width, frame.height, slices,
                                            FOG_ATLAS_COLUMNS, frame.maxTexture),
        weatherShelterResolution: MAX_STILL.weatherShelterResolution,
        spotShadowResolution: MAX_STILL.spotShadowResolution,
        pointShadowResolution: MAX_STILL.pointShadowResolution,
        translucentShadowResolution: MAX_STILL.translucentShadowResolution,
        particleLodDistanceScale: MAX_STILL.particleLodDistanceScale,
        foliageDensityFalloff: 1,
        terrainLodDistance1: (project.terrainLodDistance1 ?? 120) * MAX_STILL.terrainLodDistanceScale,
        terrainLodDistance2: (project.terrainLodDistance2 ?? 300) * MAX_STILL.terrainLodDistanceScale,
        lightOcclusionCulling: false,
    } satisfies Partial<RenderSettings>);
    return out;
}
