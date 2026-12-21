import { mat4, vec3 } from 'gl-matrix';
import { Framebuffer } from '../framebuffer';
import type { Texture } from '../texture';
import { ShaderManager } from '../systems/shaderManager';
import type { ShaderProgram } from '../rhi/shaderProgram';
import { TransparentFogBuildProgram } from './programs';
import { HALF_FLOAT_COLOR, type EffectPrefetch } from './effectPrefetch';
import type { FrameView } from './frameView';
import type { PassEncoder } from './passEncoder';
import type { BindGroupCache } from './bindGroups';
import type { FullscreenPasses } from './fullscreenPasses';
import type { SkyFogParams } from './sky';
import type { FrameFroxels } from './volumetricFog';
import type { UnderwaterFog } from './water';

/** What the transparents' fog reads from the renderer that owns it. */
export interface TransparentFogHost {
    readonly renderWidth: number;
    readonly renderHeight: number;
}

/** The fog this frame's fullscreen passes put over the opaque scene, which the transparents must match. */
export interface FrameFog {
    /** The SkyAtmosphere's height fog, when its pass drew. */
    readonly sky: SkyFogParams | null;
    /** The volumetric fog's integrated atlas, when its passes drew. */
    readonly froxels: FrameFroxels | null;
    /** The water's fog with the camera under it, when the water pass drew it. */
    readonly underwater: UnderwaterFog | null;
}

/**
 * A froxel grid's near plane for a camera's: close, but clear of the camera's own. The volumetric fog's
 * (render/volumetricFog.ts) and this one's. Here, in the core, so that one can import it without this one
 * reaching the volumetric fog feature.
 */
export function froxelNearOf(cameraNear: number): number { return Math.max(0.05, Math.min(cameraNear * 2, 0.5)); }

/** What the transparent queue has of the screen this frame, for the transparency extras. */
export interface TransparentScreen {
    /** A scene-colour snapshot will be taken for the refracting draws (render/transparentPlan.ts). */
    readonly snapshot: boolean;
    /** The opaque depth copy holds this frame's (not in a thumbnail). */
    readonly depth: boolean;
}
const NO_SCREEN: TransparentScreen = { snapshot: false, depth: false };

/** Depth slices of the atlas, and how many are laid out to a row. */
const SLICES = 64;
const ATLAS_COLUMNS = 8;
/** How far the atlas reaches when it carries the height fog: the camera's far plane, capped here. */
const SKY_REACH = 20000;
/** Screen pixels per froxel column when no volumetric fog sets it. */
const DEFAULT_TILE = 16;

/**
 * The programs whose transparent draws fog themselves (chunks/transparentFog.wgsl): the forward materials of
 * every shading model, and their extras variants. A name with no program yet is skipped.
 */
export const TRANSPARENT_FOG_PROGRAMS: readonly string[] = [
    'pbr', 'pbrSkinned', 'pbrPom', 'pbrSkinnedPom', 'pbrExtras', 'pbrPomExtras', 'pbrSkinnedExtras', 'pbrSkinnedPomExtras',
    'blinn_phong', 'blinn_phongSkinned', 'blinn_phongExtras', 'blinn_phongSkinnedExtras',
    'cel', 'celSkinned', 'celExtras', 'celSkinnedExtras',
    'basic', 'basicSkinned', 'basicExtras', 'basicSkinnedExtras',
    'pbrElement', 'pbrElementGhost',
];

/**
 * The fog the TRANSPARENTS are seen through. The fullscreen fog passes (the SkyAtmosphere's height fog, the
 * volumetric fog, the fog under water) composite over the opaque scene at its depth, before the transparents
 * draw; a transparent drawn over that is painted over fog that belongs to the wall behind it, and stands out
 * of the fog crisp. So each transparent fragment fogs itself, at its own depth, with the same fog.
 *
 * The height fog and the volumetric fog are baked into one froxel atlas (transparentFogBuild.wgsl) that every
 * forward and particle program reads at one texture unit; the fog under water is a formula of uniforms. Built
 * just before the transparent queue, from what this frame's passes drew (`FrameFog`); nothing is allocated or
 * drawn for a frame with no fog.
 */
export class TransparentFogPasses {
    private readonly _shaderManager = ShaderManager.Instance;
    private _atlas: Framebuffer | null = null;
    private _atlasW = 0;
    private _atlasH = 0;
    /** The atlas's W, H, N, slices per row, near and far, as the shaders read it. */
    private readonly _grid: [number, number, number, number] = [1, 1, SLICES, ATLAS_COLUMNS];
    private _near = 0.1;
    private _far = 1;
    /** Whether the atlas holds this frame's fog. */
    private _live = false;
    private _underwater: UnderwaterFog | null = null;
    private readonly _forward = vec3.create();
    /**
     * World to the fog passes' clip space, whose xy * 0.5 + 0.5 is the screen uv they built the atlas over: the
     * inverse of the uv-flipped `FrameView.invViewProj` they unproject with, so the two agree on every backend.
     */
    private readonly _uvViewProj = mat4.create();

    constructor(private readonly _host: TransparentFogHost,
                private readonly _view: FrameView,
                private readonly _passes: PassEncoder,
                private readonly _bindGroups: BindGroupCache,
                private readonly _fullscreen: FullscreenPasses) {}

    /** Whether the transparents have any fog to take this frame. */
    public get active(): boolean { return this._live || this._underwater !== null; }

    /** The atlas the shaders read (`u_fogVolume`): this frame's, or a fallback the uniforms leave unread. */
    public get texture(): Texture { return this._live && this._atlas ? this._atlas.colors[0] : this._bindGroups.fallbackTexture; }

    /** Every target, for memory accounting. */
    public get targets(): Framebuffer[] { return this._atlas ? [this._atlas] : []; }

    /** Forget this frame's fog: a view that draws none (a thumbnail, a capture) must not read the last one's. */
    public reset(): void {
        this._live = false;
        this._underwater = null;
    }

    /** Ask for the build pipeline ahead of its first run (render/effectPrefetch.ts), for a scene that has fog. */
    public prefetchPipelines(p: EffectPrefetch): void {
        p.fullscreen('transparentFogBuild', TransparentFogBuildProgram, HALF_FLOAT_COLOR);
    }

    /**
     * Bake this frame's fog for the transparents: after every fog pass has drawn, before the first transparent.
     * The caller has checked the profiler switch.
     */
    public build(fog: FrameFog): void {
        this.reset();
        this._underwater = fog.underwater;
        if (!fog.sky && !fog.froxels) return;
        const camera = this._view.camera;
        if (camera.type === 'orthographic') return;

        // The volumetric fog's columns when it drew (its atlas samples cleanly into the same tiles), else 16 px.
        const tile = fog.froxels?.tileSize ?? DEFAULT_TILE;
        const w = Math.max(1, Math.ceil(this._host.renderWidth / tile));
        const h = Math.max(1, Math.ceil(this._host.renderHeight / tile));
        const atlasW = w * ATLAS_COLUMNS, atlasH = h * (SLICES / ATLAS_COLUMNS);
        if (!this._atlas) this._atlas = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false });
        if (atlasW !== this._atlasW || atlasH !== this._atlasH) {
            this._atlas.create(atlasW, atlasH);
            this._atlasW = atlasW;
            this._atlasH = atlasH;
        }
        this._grid[0] = w;
        this._grid[1] = h;
        this._near = fog.froxels?.near ?? froxelNearOf(camera.near);
        // The height fog reaches as far as the camera sees; the volumetric fog alone, only its own distance.
        this._far = fog.sky ? Math.max(Math.min(camera.far, SKY_REACH), fog.froxels?.far ?? 1) : fog.froxels!.far;

        const pass = this._passes.beginFullscreenPass(this._atlas.renderTarget, 'transparentFog.build', false, undefined, false);
        this._fullscreen.bind(pass, 'transparentFogBuild', TransparentFogBuildProgram, [
            fog.froxels?.texture ?? this._bindGroups.fallbackTexture,
            fog.sky?.atmosphere ?? this._bindGroups.fallbackCube,
        ]);
        const sm = this._shaderManager;
        sm.bind('transparentFogBuild');
        const cam = camera.position;
        const forward = this._cameraForward();
        sm.setUniform('u_invViewProj', this._view.invViewProj);
        sm.setUniform('u_camPos', [cam[0], cam[1], cam[2], this._near]);
        sm.setUniform('u_camForward', [forward[0], forward[1], forward[2], this._far]);
        sm.setUniform('u_grid', this._grid);
        const froxels = fog.froxels;
        sm.setUniform('u_volumeGrid', froxels ? froxels.grid : [0, 0, 0, 0]);
        sm.setUniform('u_volumeRange', froxels ? [froxels.near, froxels.far, 0, 0] : [0, 0, 0, 0]);
        const sky = fog.sky;
        sm.setUniform('u_sky', sky ? [sky.density, sky.start, sky.height, sky.heightFalloff] : [0, 0, 0, 0]);
        sm.setUniform('u_skyColor', sky ? [sky.color[0], sky.color[1], sky.color[2], sky.colorBlend] : [0, 0, 0, 0]);
        sm.setUniform('u_skyParams', sky ? [sky.maxOpacity, sky.skyLod, this._view.preExposure, 0] : [0, 0, 0, 0]);
        this._passes.drawFullscreenAndEnd(pass);
        this._live = true;
    }

    /**
     * Give the BOUND program the transparent frame (`on`: this frame's fog, and what `screen` says), or nothing:
     * its `u_tfog*` uniforms (chunks/transparentFog.wgsl). A program without them ignores the call.
     */
    public upload(on: boolean, screen: TransparentScreen = NO_SCREEN): void {
        const sm = this._shaderManager;
        const fogOn = on && this.active;
        const camera = this._view.camera;
        const cam = camera.position;
        sm.setUniform('u_tfogCamera', [cam[0], cam[1], cam[2], fogOn ? 1 : 0]);
        if (!on) {
            sm.setUniform('u_tfogScreen', [0, 0, 0, 0]);
            sm.setUniform('u_tfogDepth', [0, 0, 0, 0]);
            return;
        }
        mat4.invert(this._uvViewProj, this._view.invViewProj);
        sm.setUniform('u_tfogViewProj', this._uvViewProj);
        sm.setUniform('u_tfogScreen', [this._view.windTime, screen.snapshot ? 1 : 0, 0, 0]);
        sm.setUniform('u_tfogDepth', [camera.near, camera.far, camera.type === 'orthographic' ? 1 : 0, screen.depth ? 1 : 0]);
        if (!fogOn) return;
        const forward = this._cameraForward();
        sm.setUniform('u_tfogForward', [forward[0], forward[1], forward[2], this._near]);
        sm.setUniform('u_tfogGrid', this._grid);
        const water = this._underwater;
        sm.setUniform('u_tfogRange', [this._far, this._live ? 1 : 0, water ? 1 : 0, water ? water.level : 0]);
        if (water) {
            sm.setUniform('u_tfogWaterFog', water.fog);
            sm.setUniform('u_tfogWaterAbsorb', [water.absorb[0], water.absorb[1], water.absorb[2], 0]);
        }
    }

    /**
     * Turn the transparent materials' fog on for the transparent queue, or off again after it (and before the
     * next frame's opaque forward draws, which the fullscreen passes fog).
     */
    public setForPrograms(on: boolean, screen: TransparentScreen = NO_SCREEN): void {
        for (const name of this._programs()) {
            this._shaderManager.bind(name);
            this.upload(on, screen);
        }
    }

    /** The camera's unit forward, as the volumetric fog takes it (its view depths run along it). */
    private _cameraForward(): vec3 {
        const v = this._view.camera.viewMatrix;
        vec3.set(this._forward, -v[2], -v[6], -v[10]);
        return vec3.normalize(this._forward, this._forward);
    }

    private _programList: string[] = [];
    private _programGeneration = -1;

    /** One name per built program: a logical name and its variant can alias one program. */
    private _programs(): readonly string[] {
        const generation = this._shaderManager.generation;
        if (generation === this._programGeneration) return this._programList;
        const seen = new Set<ShaderProgram>();
        const out: string[] = [];
        for (const name of TRANSPARENT_FOG_PROGRAMS) {
            const program = this._shaderManager.find(name);
            if (!program || seen.has(program)) continue;
            seen.add(program);
            out.push(name);
        }
        this._programList = out;
        this._programGeneration = generation;
        return out;
    }
}
