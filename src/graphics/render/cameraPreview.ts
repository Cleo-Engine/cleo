import { mat4, vec3 } from 'gl-matrix';
import { enclosingFrustum } from '../../core/physicalCamera';
import type { Camera } from '../../core/camera';
import type { CameraNode } from '../../core/scene/nodes/cameraNode';
import { cascadeSphereFromCorners, cascadeSphereFromPerspective, type CascadeSphere } from '../shadowMath';

/**
 * Studio's camera preview card (Renderer.setCameraPreview): a small picture of what one camera shows, drawn beside it
 * in the viewport while it is selected. The renderer draws it after the editing view, as the application will draw that
 * camera (FrameView.feed), and puts it on the canvas where `place` says, in the same frame as Studio moves the card's
 * frame there, so the two never part while the view moves.
 */

/**
 * The editing view `place` lays the card out in: its size in CSS pixels and its unjittered view-projection.
 * @experimental
 */
export interface CameraPreviewView {
    readonly width: number;
    readonly height: number;
    readonly viewProj: ArrayLike<number>;
}

/**
 * What Studio asks the renderer for: which camera, how big a picture, and where it goes.
 * @experimental
 */
export interface CameraPreviewSpec {
    /** The camera shown: its lens, render and light layers, post chain, screen materials and focus target. */
    readonly camera: CameraNode;
    /** The picture's size in CSS pixels; the camera is drawn at this aspect. */
    readonly width: number;
    readonly height: number;
    /**
     * Where the picture's top-left goes in the editing view, in CSS pixels from that view's top-left, or null to draw
     * nothing this frame. Called once a frame, during the frame, with the matrices it was drawn with: move the card's
     * frame here too.
     */
    place(view: CameraPreviewView): { x: number; y: number } | null;
}

/**
 * The card's picture is drawn this many times larger than it shows (at most the frame's own size), with a mip chain the
 * blit reads down from: a straight resize of a frame five times wider flickers on every thin line.
 */
export const CAMERA_PREVIEW_SUPERSAMPLE = 4;

/**
 * The size the card's picture is drawn at for a card of `width` x `height`, the frame being `renderWidth` x
 * `renderHeight`: up to {@link CAMERA_PREVIEW_SUPERSAMPLE} times the card, never past the frame, never under the card.
 */
export function cameraPreviewTargetSize(width: number, height: number, renderWidth: number, renderHeight: number): [number, number] {
    const w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    const scale = Math.max(1, Math.min(CAMERA_PREVIEW_SUPERSAMPLE, renderWidth / w, renderHeight / h));
    return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

const _corners = Array.from({ length: 8 }, () => vec3.create());
const _proj = mat4.create();
const _inv = mat4.create();
const _forward = vec3.create();

/**
 * The sphere the card's one shadow layer is fit round: the part of `camera`'s view, at `aspect`, that shadows reach
 * (`reach` metres, at most its far plane), as a cascade is fit round its slice.
 */
export function cameraPreviewShadowSphere(camera: Camera, aspect: number, reach: number, out: CascadeSphere): CascadeSphere {
    const far = Math.max(camera.near + 0.01, Math.min(camera.far, reach));
    const v = camera.viewMatrix;
    if (camera.type === 'perspective') {
        // Forward is the negated third row of the view matrix (it is the inverse rotation).
        vec3.set(_forward, -v[2], -v[6], -v[10]);
        // A lens shift's frustum, as the centred one that holds it.
        const [sx, sy] = camera.projectionShift;
        const fitted = enclosingFrustum(camera.fov, aspect, sx, sy);
        return cascadeSphereFromPerspective(camera.near, far, fitted.fovY * Math.PI / 180, fitted.aspect, camera.position, _forward, out);
    }
    // Orthographic: the slice is a box, so take its corners, its sides widened by the aspect as the lens widens them.
    mat4.ortho(_proj, camera.left * aspect, camera.right * aspect, camera.bottom, camera.top, camera.near, far);
    mat4.multiply(_inv, _proj, v);
    mat4.invert(_inv, _inv);
    let i = 0;
    for (let x = 0; x < 2; x++)
        for (let y = 0; y < 2; y++)
            for (let z = 0; z < 2; z++) vec3.transformMat4(_corners[i], vec3.set(_corners[i++], 2 * x - 1, 2 * y - 1, 2 * z - 1), _inv);
    return cascadeSphereFromCorners(_corners, out);
}
