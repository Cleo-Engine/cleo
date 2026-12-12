import { device } from '../rhi/deviceHandle';
import { Texture } from '../texture';
import type { ShaderProgram } from '../rhi/shaderProgram';
import type { RenderPipeline, ShaderModule } from '../rhi/resources';
import type { TextureFormat } from '../rhi/types';
import { ShaderStage } from '../rhi/types';
import { screenQuadLayout } from '../rhi/vertexLayouts';
import { Mesh } from '../mesh';
import { Material } from '../material';
import { ShaderManager } from './shaderManager';
import { TextureManager } from './textureManager';
import { setViewportSize } from '../renderStats';
import { Logger } from '../../core/logger';
import { PACKED_ID_PREFIX } from './texturePacker';
import WrinkleBlendProgram from '../shaders/wgsl/wrinkleBlend.wgsl';
import type { ModelNode } from '../../core/scene/nodes/modelNode';

// -------------------------------------------------------------------------------------------------
// Wrinkle maps (a face's `wrinkles`, animation/face/faceDef.ts): each model a face wrinkles gets a normal map of its
// own, its material's normal map with the wrinkled one faded in by region (wrinkleBlend.wgsl), re-blended whenever
// the face's region weights move. The model draws it through a copy of its material that is its own (so two
// characters sharing a head material wrinkle each by its own face), in the derived `normalMapWrinkled` slot, which
// the renderer binds in place of `normalMap` (render/bindGroups.ts) and which is never saved: the copy serialises
// exactly as the material it was made from.
//
// Runs where no pass is open (Renderer, before the packed textures), like the texture packer's bakes.
// -------------------------------------------------------------------------------------------------

/** The derived slot a wrinkled model's material copy draws its normal map from. */
export const WRINKLED_NORMAL_SLOT = 'normalMapWrinkled';

/** Weights are blended again only when one moves by more than this (1/128). */
const STEP = 1 / 128;

interface Wrinkled {
    /** The material each submesh had (from the library), and the copy drawn in its place (null: not wrinkled). */
    sources: Material[];
    copies: (Material | null)[];
    texture: Texture;
    textureId: string;
    /** What the texture holds now: the inputs and the weights it was blended at. */
    key: string;
    weights: number[];
    seen: number;
}

let serial = 0;

export class WrinkleMaps {
    private readonly _models = new Map<ModelNode, Wrinkled>();
    private _module: ShaderModule | null = null;
    private readonly _pipelines = new Map<TextureFormat, RenderPipeline>();
    private _quad: Mesh | null = null;
    private _white: Texture | null = null;
    /** Blends run this frame (tests, stats). */
    public blends = 0;
    private _failed = false;

    /** Bring every wrinkled model's normal map and material copy up to date. Call where no pass is open. */
    public update(models: Iterable<ModelNode>, frame: number): void {
        this.blends = 0;
        for (const node of models) {
            const w = node.wrinkle;
            const had = this._models.get(node);
            if (!w) { if (had) this._release(node, had); continue; }
            try {
                this._updateNode(node, w, had, frame);
            } catch (e) {
                // A blend that cannot run (a lost device, a shader the backend refuses) leaves the face unwrinkled
                // rather than the frame unrendered; said once.
                if (!this._failed) { this._failed = true; Logger.warn(`Wrinkle maps could not be blended: ${String((e as Error)?.message ?? e)}`, 'Renderer'); }
            }
        }
        // A model gone from the scene for a while (or no longer wrinkled) gives its texture back.
        for (const [node, state] of this._models) if (frame - state.seen > 120) this._release(node, state);
    }

    public dispose(): void {
        for (const [node, state] of this._models) this._release(node, state);
        this._models.clear();
    }

    private _updateNode(node: ModelNode, w: NonNullable<ModelNode['wrinkle']>, had: Wrinkled | undefined, frame: number): void {
        const model = node.model;
        const materials = model.materials;
        // Which submeshes it wrinkles: the materials whose normal map is the face's base (any normal map without one).
        const baseId = (m: Material) => m.textures.get('normalMap');
        let state = had;
        // A material swapped under the copy (Studio re-resolving its library material) starts the copies again.
        const current = materials.map((m, i) => (state && state.copies[i] === m ? state.sources[i] : m));
        // Plain materials only (a custom or terrain material has its own normals).
        const wanted = current.map(m => {
            const id = m.constructor === Material ? baseId(m) : undefined;
            return !!id && (!w.base || id === w.base);
        });
        const first = current.findIndex((_, i) => wanted[i]);
        if (first < 0) { if (state) this._release(node, state); return; }
        const base = TextureManager.Instance.getTexture(baseId(current[first])!);
        const wrinkled = TextureManager.Instance.getTexture(w.normal);
        const mask = (w.mask ? TextureManager.Instance.getTexture(w.mask) : null) ?? null;
        // Until every map has decoded, the model draws as it is.
        if (!base || !base.width || !wrinkled || !wrinkled.width || (w.mask && (!mask || !mask.width))) return;

        if (!state || state.texture.width !== base.width || state.texture.height !== base.height) {
            if (state) this._release(node, state);
            const texture = new Texture({ mipMap: true, precision: 'low', wrapping: base.config.wrapping });
            texture.create(null, base.width, base.height);
            const textureId = `${PACKED_ID_PREFIX}wrinkle.${++serial}`;
            TextureManager.Instance.addTexture(texture, textureId);
            state = { sources: [...current], copies: current.map(() => null), texture, textureId, key: '', weights: [-1, -1, -1, -1], seen: frame };
            this._models.set(node, state);
        }
        state.seen = frame;
        // The copies: one per wrinkled submesh, made once from its library material, drawing the blended map.
        for (let i = 0; i < materials.length; i++) {
            if (!wanted[i]) {
                if (state.copies[i] && materials[i] === state.copies[i]) materials[i] = state.sources[i];
                state.copies[i] = null;
                state.sources[i] = current[i];
                continue;
            }
            if (state.copies[i] && materials[i] === state.copies[i] && state.sources[i] === current[i]) continue;
            state.sources[i] = current[i];
            const copy = Material.parse(current[i].serialize());
            copy.textures.set(WRINKLED_NORMAL_SLOT, state.textureId);
            state.copies[i] = copy;
            materials[i] = copy;
        }

        const key = `${baseId(current[first])}|${w.normal}|${w.mask ?? ''}`;
        const moved = key !== state.key || w.weights.some((v, r) => Math.abs(v - state!.weights[r]) > STEP
            || (v === 0) !== (state!.weights[r] === 0));
        if (!moved) return;
        this._blend(base, wrinkled, mask, w.weights, state.texture);
        state.key = key;
        for (let r = 0; r < 4; r++) state.weights[r] = w.weights[r] ?? 0;
        this.blends++;
    }

    private _release(node: ModelNode, state: Wrinkled): void {
        const materials = node.model.materials;
        for (let i = 0; i < materials.length; i++) if (state.copies[i] && materials[i] === state.copies[i]) materials[i] = state.sources[i];
        state.texture.delete();
        TextureManager.Instance.removeTexture(state.textureId);
        this._models.delete(node);
    }

    /** One fullscreen pass of the blend into `target`, then its mips. */
    private _blend(base: Texture, wrinkled: Texture, mask: Texture | null, weights: number[], target: Texture): void {
        const shader = this._ensureShader();
        const quad = this._ensureQuad();
        const white = this._ensureWhite();
        const width = target.width, height = target.height;
        const pipeline = this._pipeline(shader, target.rhiTexture.format);
        const renderTarget = device.createRenderTarget({ label: 'wrinkleBlend', colorViews: [target.attachmentView] });
        setViewportSize(width, height);
        const encoder = device.createCommandEncoder('wrinkleBlend');
        const pass = encoder.beginRenderPass(renderTarget, {
            label: 'wrinkleBlend',
            colorAttachments: [{ target: 0, loadOp: 'clear', storeOp: 'store', clearValue: [0.5, 0.5, 1, 1] }],
        });
        pass.setViewport(0, 0, width, height);
        pass.setPipeline(pipeline);
        ShaderManager.Instance.bind('wrinkleBlend');
        ShaderManager.Instance.setUniform('u_weights', [weights[0] ?? 0, weights[1] ?? 0, weights[2] ?? 0, weights[3] ?? 0]);
        ShaderManager.Instance.setUniform('u_hasMask', mask ? 1 : 0);
        pass.setBindGroup(0, device.createBindGroup({
            label: 'wrinkleBlend:group0',
            layout: pipeline.layoutForGroup(0)!,
            entries: [base, wrinkled, mask ?? white].map((t, i) => ({ binding: i * 2, textureView: t.sampledView })),
        }));
        pass.setVertexBuffer(0, quad.vertexBuffer);
        pass.setIndexBuffer(quad.indexBuffer!, quad.indexFormat);
        pass.drawIndexed(quad.indexCount, 1, 0);
        pass.end();
        encoder.finish();
        target.generateMipmaps();
    }

    // Cached per output format, like the packer's: a WebGPU pipeline is a real object.
    private _pipeline(shader: ShaderProgram, format: TextureFormat): RenderPipeline {
        const existing = this._pipelines.get(format);
        if (existing) return existing;
        this._module ??= device.createShaderModule({
            label: 'wrinkleBlend', program: 'wrinkleBlend',
            stage: ShaderStage.VERTEX | ShaderStage.FRAGMENT,
            source: WrinkleBlendProgram.wgsl,
            entryPoints: WrinkleBlendProgram.entryPoints,
            resources: WrinkleBlendProgram.resources,
        });
        const pipeline = device.createRenderPipeline({
            label: 'wrinkleBlend',
            vertex: this._module, fragment: this._module,
            vertexLayouts: screenQuadLayout(shader.attributes),
            primitive: { topology: 'triangle-list', cullMode: 'none', frontFace: 'ccw' },
            colorTargets: [{ format }],
        });
        this._pipelines.set(format, pipeline);
        return pipeline;
    }

    // Registers the program on first use, so a project without wrinkles pays nothing.
    private _ensureShader(): ShaderProgram {
        const existing = ShaderManager.Instance.find('wrinkleBlend');
        if (existing) return existing;
        const shader = device.createShaderProgram({ label: 'wrinkleBlend', ...WrinkleBlendProgram });
        ShaderManager.Instance.addShader('wrinkleBlend', shader);
        return shader;
    }

    // The screen quad, its V paired as the backend's (see TexturePacker `_ensureQuad`).
    private _ensureQuad(): Mesh {
        if (this._quad) return this._quad;
        const quad = new Mesh();
        const v0 = device.capabilities.conventions.originTopLeft ? 1 : 0;
        const v1 = 1 - v0;
        quad.create([-1, -1, 0, 0, v0,  1, -1, 0, 1, v0,
                      1,  1, 0, 1, v1, -1,  1, 0, 0, v1], 12, [0, 1, 2, 0, 2, 3]);
        this._quad = quad;
        return quad;
    }

    private _ensureWhite(): Texture {
        if (this._white) return this._white;
        const t = new Texture({ mipMap: false });
        t.createFromData(new Uint8Array([255, 255, 255, 255]), 1, 1);
        return this._white = t;
    }
}
