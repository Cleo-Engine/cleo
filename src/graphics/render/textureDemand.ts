// How large each streamed texture is drawn this frame, for the texture streamer (graphics/streaming/textureStreamer.ts):
// per model in the view, the screen pixels one uv unit covers there, told to the streamer for every texture its
// materials name. The streamer turns it into the level whose texels match the screen's pixels.
//
// A mesh's uv density is its surface area per uv area (Unity's "UV distribution metric"): measured once per mesh, from
// its triangles, as the linear size one uv unit spans on the object, then scaled by the node's world scale and divided
// by the material's tiling. A box or triplanar projection spans its `uvWorldSize` per repeat instead. The model is
// measured at the point of its bounding sphere nearest the camera, so a large model nearby asks for its finest.

import { vec3, type mat4 } from 'gl-matrix';
import type { Geometry } from '../../core/geometry';
import type { Frustum } from '../../core/frustum';
import type { ModelNode } from '../../core/scene/nodes/modelNode';
import { TextureManager } from '../systems/textureManager';

/** The nearest a model is measured at: closer than this, it is measured as if this far (no level is finer than 0). */
const NEAREST = 0.05;

/** Each mesh's measured span (object units per uv unit), by the positions array it was measured from. */
const spans = new WeakMap<Geometry, { positions: Float32Array; uvs: Float32Array; span: number }>();

/**
 * The linear size one uv unit spans on `geometry`, in its own units: the square root of its surface area over its uv
 * area. 0 for a mesh with no uvs, or whose uvs cover no area.
 */
export function uvSpan(geometry: Geometry): number {
    const positions = geometry.positions, uvs = geometry.uvs;
    const hit = spans.get(geometry);
    if (hit && hit.positions === positions && hit.uvs === uvs) return hit.span;
    let area = 0, uvArea = 0;
    const indices = geometry.indices;
    const count = indices.length ? indices.length : positions.length / 3;
    const at = (i: number) => (indices.length ? indices[i] : i);
    if (uvs.length >= (positions.length / 3) * 2) {
        for (let i = 0; i + 2 < count; i += 3) {
            const a = at(i), b = at(i + 1), c = at(i + 2);
            const ax = positions[b * 3] - positions[a * 3], ay = positions[b * 3 + 1] - positions[a * 3 + 1], az = positions[b * 3 + 2] - positions[a * 3 + 2];
            const bx = positions[c * 3] - positions[a * 3], by = positions[c * 3 + 1] - positions[a * 3 + 1], bz = positions[c * 3 + 2] - positions[a * 3 + 2];
            const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
            area += Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
            const ux = uvs[b * 2] - uvs[a * 2], uy = uvs[b * 2 + 1] - uvs[a * 2 + 1];
            const vx = uvs[c * 2] - uvs[a * 2], vy = uvs[c * 2 + 1] - uvs[a * 2 + 1];
            uvArea += Math.abs(ux * vy - uy * vx) / 2;
        }
    }
    const span = uvArea > 1e-12 ? Math.sqrt(area / uvArea) : 0;
    spans.set(geometry, { positions, uvs, span });
    return span;
}

/** The largest scale along any axis of a world matrix. */
function maxScale(m: mat4): number {
    const x = Math.hypot(m[0], m[1], m[2]), y = Math.hypot(m[4], m[5], m[6]), z = Math.hypot(m[8], m[9], m[10]);
    return Math.max(x, y, z);
}

/** What one frame's measure needs of the view. */
export interface DemandView {
    frustum: Frustum;
    /** Where distances are measured from (the camera, or its LOD eye). */
    eye: vec3;
    /** The unjittered projection: perspective when its [15] is 0. */
    projection: mat4;
    /** The rendered image's height in pixels. */
    heightPx: number;
    frame: number;
}

/**
 * Tell the streamer how large each streamed texture of `models` is drawn: the models in the view's frustum, visible,
 * each measured at its nearest point. Cheap when nothing streams.
 */
export function measureTextureDemand(models: Iterable<ModelNode>, view: DemandView): void {
    const textures = TextureManager.Instance;
    const streamer = textures.streamer;
    if (!streamer.size) return;
    const p = view.projection;
    const perspective = p[15] === 0;
    // Pixels per world unit at distance d: heightPx / (2 d tan(fov/2)) = heightPx * p[5] / (2 d); orthographic: no d.
    const pixelsPerUnit = (d: number) => (view.heightPx * p[5]) / (2 * (perspective ? Math.max(NEAREST, d) : 1));
    for (const node of models) {
        if (!node.visible) continue;
        const sphere = node.getBoundingSphere();
        if (!view.frustum.intersectsSphere(sphere.center[0], sphere.center[1], sphere.center[2], sphere.radius)) continue;
        const ppu = pixelsPerUnit(vec3.distance(view.eye, sphere.center) - sphere.radius);
        const model = node.model;
        const meshSpan = uvSpan(model.geometry) * maxScale(node.worldTransform);
        for (const material of model.materials) {
            if (!material.textures.size) continue;
            const projected = (material.properties.get('uvProjection') as number | undefined) ?? 0;
            const tiling = material.properties.get('uvTransform') as number[] | undefined;
            const repeats = tiling ? Math.max(Math.abs(tiling[0]), Math.abs(tiling[1]), 1e-3) : 1;
            const span = projected ? ((material.properties.get('uvWorldSize') as number | undefined) ?? 1) : meshSpan;
            if (!(span > 0)) continue;
            const uvPixels = (ppu * span) / repeats;
            for (const id of material.textures.values()) {
                const texture = textures.getTexture(id);
                if (texture) streamer.want(texture, uvPixels, view.frame);
            }
        }
    }
}
