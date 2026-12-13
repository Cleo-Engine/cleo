import { Logger } from '../../core/logger';
import { LayeredDepthFramebuffer } from '../layeredDepthFramebuffer';
import { device } from '../rhi/deviceHandle';
import type { RenderTarget } from '../rhi/resources';
import type { BlendState } from '../rhi/types';
import { ShaderManager } from '../systems/shaderManager';
import { Texture } from '../texture';
import { TINT_SPOT_VIEW, TINT_VIEWS, TintLayerAllocator } from '../translucentShadow';

/**
 * The TINT ATLAS of Translucent Shadow (graphics/translucentShadow.ts): one rgba16float 2D array whose layers
 * hold, for the views that see a see-through caster -- a near cascade of the sun, a spot light's map -- the light
 * that gets past those casters (rgb) and the depth of the nearest one along the light (a); and beside it a depth
 * array, layer for layer, of the nearest OPAQUE surface along the light -- what a caustic lands on. The view's own
 * shadow map cannot say: its casters are drawn back faces only, so a floor that faces the light is not in it. Drawn by
 * render/shadows.ts (`_drawTintLayer`) with chunks/translucentShadowCaster.wgsl, read by chunks/shadowTint.wgsl
 * through the table this uploads.
 *
 * Grown, and let go, only in `prepare`, called before anything binds the frame's lighting: reallocating once
 * bind groups hold the texture would submit a destroyed one.
 */

/** The multiply pass: rgb = dst x src (light that gets past), a = min (the nearest caster). */
export const TINT_MULTIPLY_BLEND: BlendState = {
    color: { srcFactor: 'dst', dstFactor: 'zero', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'min' },
};

/** The caustic pass: rgb += the light a lens lands here, a = min. */
export const TINT_CAUSTIC_BLEND: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'min' },
};

/** The resolutions the atlas comes in (RenderSettings.translucentShadowResolution). */
export const TINT_RESOLUTIONS = [512, 1024, 2048] as const;

/** The nearest allowed resolution to `value`. */
export function tintResolutionOf(value: number): number {
    let best: number = TINT_RESOLUTIONS[1];
    for (const r of TINT_RESOLUTIONS) if (Math.abs(r - value) < Math.abs(best - value)) best = r;
    return best;
}

export class ShadowTintAtlas {
    public readonly allocator = new TintLayerAllocator();

    /** RenderSettings.translucentShadowsEnabled: off, no material casts one and nothing is allocated. */
    public enabled: boolean = true;
    /** RenderSettings.translucentShadowCaustics: off, a refracting solid is tinted straight through. */
    public caustics: boolean = true;
    /** RenderSettings.translucentShadowResolution: texels on a side of a layer. Applied at the next `prepare`. */
    public resolution: number = 1024;

    private _texture: Texture | null = null;
    private _depth: LayeredDepthFramebuffer | null = null;
    private _fallback: Texture | null = null;
    private _generation = 0;
    private _warned = false;
    private readonly _targets = new Map<number, RenderTarget>();

    /** Per near cascade and per spot layer: its tint layer, or -1. What chunks/shadowTint.wgsl reads. */
    public readonly cascadeLayers = new Float32Array(4).fill(-1);
    public readonly spotLayers = new Float32Array(4).fill(-1);
    /** Per spot layer: the far plane its stored distances are divided by. */
    public readonly spotFar = new Float32Array(4).fill(1);
    private readonly _params = new Float32Array(4);

    /** Per tint layer: the content hash it was last drawn with, and the frame. */
    public readonly hashes = new Float64Array(TINT_VIEWS).fill(NaN);
    public readonly drawn = new Float64Array(TINT_VIEWS).fill(-Infinity);

    /** Bumped each time the texture is (re)created or let go: every layer and cached hash before it is gone. */
    public get generation(): number { return this._generation; }

    /** Whether there are layers to draw into this frame. */
    public get active(): boolean { return this.enabled && this._texture !== null && !this._texture.downgraded; }

    public get texture(): Texture | null { return this._texture; }

    /** The receivers' depth, a layer per tint layer (null while there is no atlas). */
    public get depth(): LayeredDepthFramebuffer | null { return this._depth; }

    /**
     * Size the atlas for this frame from what the last one wanted, and reset the tables. Returns true when the
     * texture was (re)allocated or released: the caller redraws every tint layer.
     */
    public prepare(): boolean {
        this.cascadeLayers.fill(-1);
        this.spotLayers.fill(-1);
        const planned = this.enabled ? this.allocator.plan() : 0;
        const size = this._texture ? this._texture.width : 0;
        const want = planned;
        const resized = this._texture !== null && size !== this.resolution;
        if (want === this.allocator.capacity && !resized && (want === 0) === (this._texture === null)) return false;

        this._texture?.delete();
        this._texture = null;
        this._depth?.delete();
        this._depth = null;
        this._targets.clear();
        if (want > 0) {
            const tex = new Texture({ target: 'texture2DArray', precision: 'high', mipMap: false });
            tex.createColorArray(this.resolution, this.resolution, want, false);
            this._depth = new LayeredDepthFramebuffer();
            this._depth.create(this.resolution, want);
            if (tex.downgraded && !this._warned) {
                // An 8-bit fallback cannot hold the depth in alpha, nor a caustic's brightness.
                this._warned = true;
                Logger.warn('Translucent shadows need a renderable half-float format; this device has none, so they are off.', 'Renderer');
            }
            this._texture = tex;
        }
        this.allocator.reset(want);
        this.hashes.fill(NaN);
        this.drawn.fill(-Infinity);
        this._generation++;
        return true;
    }

    /** What the receivers bind: the atlas, or a 1x1 white layer (the table then names no layer anyway). */
    public bindable(): Texture {
        if (this._texture) return this._texture;
        if (!this._fallback) {
            this._fallback = new Texture({ target: 'texture2DArray', precision: 'high', mipMap: false });
            this._fallback.createColorArray(1, 1, 1, false);
        }
        return this._fallback;
    }

    /** The render target for one layer (cached until the texture is recreated). */
    public targetFor(layer: number): RenderTarget {
        let target = this._targets.get(layer);
        if (!target) {
            target = device.createRenderTarget({ label: 'shadowTint', colorViews: [this._texture!.layerView(layer)] });
            this._targets.set(layer, target);
        }
        return target;
    }

    /**
     * View `view` (`TINT_SPOT_VIEW + spot layer` for a spot) draws into tint layer `layer` this frame, or none;
     * a spot's stored distances are over `spotFar`.
     */
    public setView(view: number, layer: number, spotFar?: number): void {
        if (view < TINT_SPOT_VIEW) this.cascadeLayers[view] = layer;
        else {
            this.spotLayers[view - TINT_SPOT_VIEW] = layer;
            if (spotFar !== undefined) this.spotFar[view - TINT_SPOT_VIEW] = spotFar;
        }
    }

    /**
     * Upload the table to the bound program. `cascades` / `spots` false (a probe capture reading its own map, the
     * punctual maps suppressed) name no layer for that half.
     */
    public upload(sm: ShaderManager, cascades: boolean, spots: boolean): void {
        const none = ShadowTintAtlas._NONE;
        const on = this.active && (cascades || spots);
        sm.setUniform('u_shadowTintCascades', on && cascades ? this.cascadeLayers : none);
        sm.setUniform('u_shadowTintSpots', on && spots ? this.spotLayers : none);
        sm.setUniform('u_shadowTintSpotFar', this.spotFar);
        this._params[0] = on ? 1 : 0;
        sm.setUniform('u_shadowTintParams', this._params);
    }
    private static readonly _NONE = new Float32Array(4).fill(-1);

    public get byteSize(): number {
        return (this._texture?.byteSize ?? 0) + (this._depth?.texture.byteSize ?? 0) + (this._fallback?.byteSize ?? 0);
    }

    public delete(): void {
        this._texture?.delete();
        this._depth?.delete();
        this._fallback?.delete();
        this._depth = null;
        this._texture = null;
        this._fallback = null;
        this._targets.clear();
    }
}
