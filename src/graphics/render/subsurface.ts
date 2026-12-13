import type { mat4 } from 'gl-matrix';
import { Logger } from '../../core/logger';
import { Framebuffer } from '../framebuffer';
import { device } from '../rhi/deviceHandle';
import type { RenderTarget } from '../rhi/resources';
import type { Scene } from '../../core/scene/scene';
import { EXTRA_BITS, activeExtrasMask } from '../materialExtras';
import type { BlendState } from '../rhi/types';
import type { Texture } from '../texture';
import { SSS_METRES_PER_RADIUS, SSS_SAMPLES_DEFAULT } from '../subsurface';
import { DeferredLightingProgram, SubsurfaceBlurProgram, SubsurfaceCompositeProgram } from './programs';
import { HALF_FLOAT_COLOR, type EffectPrefetch } from './effectPrefetch';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { FullscreenPasses } from './fullscreenPasses';
import type { RenderSubsystems } from './subsystems';
import { ShaderManager } from '../systems/shaderManager';

/** What SubsurfacePasses reads from the renderer that owns it. */
export interface SubsurfacePassesHost {
    readonly jitteredCameraProj: mat4;
}

/**
 * The composite's blend: added to the lit scene, colour only. The scene's alpha is the bloom mask, which the
 * lighting pass already wrote and this pass must leave as it is.
 */
export const SUBSURFACE_BLEND: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

/** The deferred lighting variant that writes the second target (programVariants.ts). */
export const SUBSURFACE_LIGHTING_PROGRAM = 'deferredLightingSubsurface';

/**
 * Screen-space subsurface scattering for the Subsurface material extra (graphics/subsurface.ts holds the model and
 * its CPU twin; after Jimenez et al., "Separable Subsurface Scattering", 2015).
 *
 * While a material with Subsurface is in the G-buffer, the deferred lighting pass draws its `sss` variant
 * (`deferredLightingSubsurface`) into {@link lightingTarget}: the scene colour as always, plus `split`, which holds
 * each Subsurface pixel's DIFFUSE light (over the square root of its albedo) and its view depth, and 0 everywhere
 * else. {@link apply} then blurs that light horizontally into `temp` (subsurfaceBlur.wgsl) and vertically back into
 * the scene (subsurfaceComposite.wgsl), adding the difference the blur makes. The specular never enters it, so
 * highlights stay sharp; the blur's kernel is each material's own profile, read from the frame's extras table.
 *
 * Deferred surfaces only: a forward or transparent Subsurface material scatters in its own shader (the fallback in
 * chunks/materialExtrasLighting.wgsl), as the deferred one does while this is off or unsupported.
 */
export class SubsurfacePasses {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _host: SubsurfacePassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _sys: RenderSubsystems) {}

    /** RenderSettings.subsurfaceEnabled. A quality-tier field. */
    public subsurfaceEnabled: boolean = true;
    /** RenderSettings.subsurfaceSamples: taps each side of a pixel, per axis. A quality-tier field. */
    public subsurfaceSamples: number = SSS_SAMPLES_DEFAULT;

    /** The deferred lighting's second target: rgb = diffuse light over sqrt(albedo), a = view depth. Lazily allocated. */
    public split: Framebuffer | null = null;
    /** The horizontal blur, between the two passes. */
    public temp: Framebuffer | null = null;

    /**
     * Whether this frame's deferred lighting wrote `split`, set by the lighting pass when it draws into
     * {@link lightingTarget}; {@link apply} runs only then.
     */
    public activeThisFrame: boolean = false;

    /** Cleared when the targets came back rgba8unorm: 8 bits hold neither HDR light nor a depth. */
    private _supported: boolean = true;
    private _lightingTarget: RenderTarget | null = null;
    private _lightingTargetOf: [Texture | null, Texture | null, Texture | null] = [null, null, null];
    private readonly _axisH = new Float32Array(2);
    private readonly _axisV = new Float32Array(2);

    /** Whether the device can run it at all (float render targets). */
    public get supported(): boolean { return this._supported; }

    /**
     * Whether the deferred lighting should hand this frame's Subsurface pixels to the blur: on, possible, a view
     * (not a light-probe or GI capture), a Subsurface material in this frame's G-buffer, and the lighting variant
     * built (asking starts its build: until it is in, the in-shader fallback shades those pixels).
     */
    public wanted(): boolean {
        if (!this.subsurfaceEnabled || !this._supported || this._view.capturing) return false;
        if (!this._view.extrasTable.subsurfaceDrawn(this._view.frameIndex)) return false;
        return this._sys.programs.ownProgramReady(SUBSURFACE_LIGHTING_PROGRAM);
    }

    /**
     * The deferred lighting pass's target while the blur runs: the scene colour, `split`, and the scene depth. Null
     * when the device cannot hold `split` (no float targets), and then never again.
     */
    public lightingTarget(): RenderTarget | null {
        const scene = this._targets.scene;
        this._ensureTargets(scene.width, scene.height);
        if (!this._supported) return null;
        const color = scene.colors[0], split = this.split!.colors[0], depth = scene.depth;
        const of = this._lightingTargetOf;
        if (!this._lightingTarget || of[0] !== color || of[1] !== split || of[2] !== depth) {
            this._lightingTarget = device.createRenderTarget({
                label: 'subsurface.lighting',
                colorViews: [color.attachmentView, split.attachmentView],
                depthView: depth.attachmentView,
            });
            of[0] = color; of[1] = split; of[2] = depth;
        }
        return this._lightingTarget;
    }

    private _ensureTargets(w: number, h: number): void {
        if (!this.split) {
            this.split = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false });
            this.temp = new Framebuffer({ colorTextureOptions: { mipMap: false, precision: 'high' }, depth: false });
        }
        if (this.split.width === w && this.split.height === h) return;
        this.split.resize(w, h);
        this.temp!.resize(w, h);
        const downgraded = this.split.colors[0].downgraded || this.temp!.colors[0].downgraded;
        if (downgraded && this._supported)
            Logger.warn('Screen-space subsurface scattering disabled: this device has no float render targets, so its '
                + 'buffers were allocated as rgba8unorm, which cannot hold HDR light. Subsurface materials scatter in '
                + 'their own shaders instead.', 'Renderer');
        this._supported = !downgraded;
    }

    /** Whether a model of `scene` wears a PBR material with Subsurface on: then it will run. */
    public static sceneUses(scene: Scene): boolean {
        for (const node of scene.modelsExceptTerrain)
            for (const m of node.model.materials)
                if (m.type.startsWith('pbr') && (activeExtrasMask(m) & EXTRA_BITS.subsurface) !== 0) return true;
        return false;
    }

    /**
     * Ask for this effect's pipelines ahead of its first run (render/effectPrefetch.ts), each as its pass asks for it,
     * by the target shape it draws in: the deferred lighting's split, the blur and the composite. For a scene that
     * uses it (`sceneUses`): the split's target is allocated here.
     */
    public prefetchPipelines(p: EffectPrefetch): void {
        if (!this.subsurfaceEnabled) return;
        const target = this.lightingTarget();
        if (!target) return;
        p.pipeline(SUBSURFACE_LIGHTING_PROGRAM, DeferredLightingProgram,
                   { vertex: 'model', builtFor: SUBSURFACE_LIGHTING_PROGRAM, targets: 2 }, target);
        p.fullscreen('subsurfaceBlur', SubsurfaceBlurProgram, HALF_FLOAT_COLOR);
        p.fullscreen('subsurfaceComposite', SubsurfaceCompositeProgram, this._targets.scene.renderTarget, SUBSURFACE_BLEND);
    }

    /**
     * Blur the Subsurface pixels' diffuse light and put it back into the scene: right after the deferred lighting,
     * before anything forward draws over it. Nothing to do in a frame whose lighting did not write `split`.
     */
    public apply(): void {
        if (!this.activeThisFrame) return;
        this.activeThisFrame = false;
        const split = this.split!, temp = this.temp!;
        const w = split.width, h = split.height;
        const gBuffer = this._targets.gBuffer;
        this._axisH[0] = 1 / w; this._axisH[1] = 0;
        this._axisV[0] = 0; this._axisV[1] = 1 / h;
        // Pixels a metre spans: at view depth 1 for a perspective camera (the shader divides by the depth), at every
        // depth for an orthographic one. The same on both axes, the aspect being in P[0][0].
        const proj = this._host.jitteredCameraProj;
        const pixelsPerMetre = 0.5 * h * Math.abs(proj[5]);
        const ortho = this._view.camera.type === 'orthographic';
        const records = this._view.extrasTable.data;
        const uniforms = (axis: Float32Array) => {
            this._shaderManager.setUniform('u_sssAxis', axis);
            this._shaderManager.setUniform('u_sssPixelsPerMetre', pixelsPerMetre);
            // A camera right against the skin: no tap further than a tenth of the frame.
            this._shaderManager.setUniform('u_sssMaxRadiusPx', Math.max(8, h * 0.1));
            this._shaderManager.setUniform('u_sssMetresPerRadius', SSS_METRES_PER_RADIUS);
            this._shaderManager.setUniform('u_sssTaps', this.subsurfaceSamples);
            this._shaderManager.setUniform('u_sssOrtho', ortho);
            this._shaderManager.setUniform('u_sssFrame', this._view.frameIndex % 64);
            this._shaderManager.setUniform('u_extrasRecords', records);
        };

        // 1. Horizontal, into `temp`. Cleared, so every pixel that is not Subsurface reads as 0 to the second pass.
        const blur = this._passes.beginFullscreenPass(temp.renderTarget, 'subsurface.blur', true, [0, 0, 0, 0], false);
        this._fullscreen.bind(blur, 'subsurfaceBlur', SubsurfaceBlurProgram, [split.colors[0], gBuffer.colors[3]]);
        uniforms(this._axisH);
        this._passes.drawFullscreenAndEnd(blur);

        // 2. Vertical, added to the lit scene: what the blur changes, colour only.
        const composite = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'subsurface.composite',
                                                           false, undefined, false);
        this._fullscreen.bind(composite, 'subsurfaceComposite', SubsurfaceCompositeProgram,
                              [temp.colors[0], gBuffer.colors[3], split.colors[0], gBuffer.colors[0]], SUBSURFACE_BLEND);
        uniforms(this._axisV);
        this._passes.drawFullscreenAndEnd(composite);
    }

    /** Free the targets; the next frame that needs them allocates them again. */
    public destroy(): void {
        this.split?.destroy();
        this.temp?.destroy();
        this.split = null;
        this.temp = null;
        this._lightingTarget = null;
        this._lightingTargetOf = [null, null, null];
    }
}
