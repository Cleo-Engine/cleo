import { vec3 } from 'gl-matrix';
import { Camera } from '../../core/camera';
import { WIDE_FACES, wideFacesNeeded, wideShape, type WideLens, type WideShape } from '../../core/wideProjection';
import { device } from '../rhi/deviceHandle';
import { ShaderManager } from '../systems/shaderManager';
import type { Texture } from '../texture';
import type { DepthStencilState } from '../rhi/types';
import type { FrameTargets } from './frameTargets';
import { displayExposure, type FrameView } from './frameView';
import type { PassEncoder } from './passEncoder';
import type { BindGroupCache } from './bindGroups';
import type { PipelineCache } from './pipelineCache';
import { WideResolveProgram } from './programs';

/** Texels each view reaches past its 90 degrees, so filtering at a seam reads the scene and not the view's edge. */
const BORDER = 2;
const JOIN_DEPTH: DepthStencilState = { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'always' };

/**
 * A Wide Camera's views (Camera.wide): which of the six directions its picture needs, the camera each is drawn through,
 * and the pass that writes one's pixels into the picture (wideResolve.wgsl). The renderer draws the scene through them
 * (Renderer._renderWideView).
 */
export class WideView {
    private readonly _shaderManager = ShaderManager.Instance;
    /** The camera every view is drawn through, turned for each. */
    private readonly _face = new Camera({ type: 'perspective' });
    private readonly _eye = vec3.create();
    private readonly _up = vec3.create();
    private _shape: WideShape = wideShape({ projection: 'fisheye', mapping: 'equidistant', frame: 'circle', angle: 180, verticalAngle: 0,
                                            faceSize: 1024, background: [0, 0, 0] }, 1);
    private _faces: number[] = [];
    private _facesFor = '';

    constructor(private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache) {}

    /** The faces a picture of `lens` at `aspect` needs, the one ahead first. */
    public faces(lens: Readonly<WideLens>, aspect: number): readonly number[] {
        this._shape = wideShape(lens, aspect);
        const s = this._shape, key = `${s.kind}|${s.mapping}|${s.half}|${s.extent}|${s.aspect}`;
        if (key !== this._facesFor) { this._faces = wideFacesNeeded(s); this._facesFor = key; }
        return this._faces;
    }

    /** The camera for one face of `camera`, `size` pixels on a side: its place, planes, layers and light. */
    public faceCamera(camera: Camera, index: number, size: number): Camera {
        const face = this._face, axes = WIDE_FACES[index], v = camera.viewMatrix;
        face.near = camera.near;
        face.far = camera.far;
        face.fov = 2 * Math.atan(this._reach(size)) * 180 / Math.PI;
        face.resize(size, size);
        face.renderMask = camera.renderMask;
        face.lightMask = camera.lightMask;
        face.bakedLighting = camera.bakedLighting;
        face.skyLighting = camera.skyLighting;
        face.viewmodelDepth = camera.viewmodelDepth;
        // The view matrix's rows are the camera's axes in the world.
        const world = (out: vec3, a: readonly [number, number, number]) => vec3.set(out,
            v[0] * a[0] + v[1] * a[1] + v[2] * a[2], v[4] * a[0] + v[5] * a[1] + v[6] * a[2], v[8] * a[0] + v[9] * a[1] + v[10] * a[2]);
        face.position = camera.position;
        face.eye = vec3.add(this._eye, camera.position, world(this._eye, axes.forward));
        face.up = world(this._up, axes.up);
        return face;
    }

    /** Write one face's pixels into the scene buffer. `first`: clear it, and fill what no direction reaches. */
    public join(camera: Camera, index: number, size: number, color: Texture, depth: Texture, first: boolean): void {
        const lens = camera.wide!, s = this._shape, axes = WIDE_FACES[index], set = this._shaderManager;
        const pass = this._passes.beginFullscreenPass(this._targets.scene.renderTarget, 'wideResolve', first, [0, 0, 0, 0], first);
        const pipeline = this._pipelines.fullscreen('wideResolve', WideResolveProgram, undefined, JOIN_DEPTH);
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [color, depth]));
        set.setUniform('u_wideShape', [s.kind, s.mapping, s.half, s.extent]);
        set.setUniform('u_widePicture', [s.aspect, device.capabilities.conventions.originTopLeft ? -1 : 1, camera.near, camera.far]);
        set.setUniform('u_wideForward', [...axes.forward, index]);
        set.setUniform('u_wideRight', [...axes.right, 1 / this._reach(size)]);
        set.setUniform('u_wideUp', [...axes.up, first ? 1 : 0]);
        // The colour as set, whatever the exposure the scene is shown at.
        const shown = 1 / Math.max(1e-6, displayExposure(this._view));
        set.setUniform('u_wideBackground', [...lens.background.map(c => c * shown), 0]);
        this._passes.drawFullscreenAndEnd(pass);
    }

    /** The tangent of half a face's angle: 1 for 90 degrees, and the border past it. */
    private _reach(size: number): number { return size / (size - 2 * BORDER); }
}
