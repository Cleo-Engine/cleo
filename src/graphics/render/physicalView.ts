// The physical camera a view is drawn through (core/scene/nodes/physicalCameraNode.ts), and what its body and lens
// ask of the passes: the exposure, the depth of field and its bokeh, the shutter's motion blur, the lens's
// vignetting, the sensor's noise and the white balance. Every pass asks `viewPhysicalCamera` rather than the scene,
// so the camera preview card (`FrameView.feed`) is drawn through its own camera as the application is through its.

import type { FrameView } from './frameView';
import type { PhysicalCameraNode } from '../../core/scene/nodes/physicalCameraNode';
import { isPhysicalCamera } from '../../core/scene/nodes/nodeType';
import {
    apertureShape, cocScalePixels, maxCocPixels, NOISE_REDUCTION_SCALE, sensorNoiseSigma, shutterFraction,
} from '../../core/physicalCamera';
import { whiteBalanceGains } from '../colorTemperature';

/**
 * The physical camera the view being drawn is drawn through, or null: the camera preview card's camera, else the
 * scene's active camera (not in a split viewport's preview pane, which shows the editing view's look). Null while a
 * probe or GI capture draws through cameras of its own.
 */
export function viewPhysicalCamera(view: Pick<FrameView, 'feed' | 'preview' | 'scene' | 'camera' | 'capturing'>): PhysicalCameraNode | null {
    if (view.capturing) return null;
    const node = view.feed ?? (view.preview ? null : view.scene?.activeCamera ?? null);
    if (!isPhysicalCamera(node)) return null;
    return !view.camera || node.camera === view.camera ? node : null;
}

/** The camera's focus distance, metres, for a resolved target distance (or none): never nearer than the lens focuses. */
export function physicalFocus(camera: PhysicalCameraNode, targetDistance: number | null): number {
    const d = targetDistance !== null && targetDistance > 0.01 ? targetDistance : camera.focusDistance;
    return Math.max(camera.minimumFocusDistance, d);
}

/** What the depth-of-field passes upload for the lens (see dofCoc.wgsl): metres of focal length, pixels of blur. */
export interface PhysicalDofUniforms {
    focal: number;
    scale: number;
}

/** The lens's depth-of-field uniforms on a picture `heightPx` tall. */
export function physicalDofUniforms(camera: PhysicalCameraNode, heightPx: number): PhysicalDofUniforms {
    const frame = camera.camera.lensFrame!;
    return {
        focal: camera.focalLength / 1000,
        scale: cocScalePixels(camera.focalLength, camera.aperture, frame.filmHeight, heightPx),
    };
}

/**
 * Whether anything between the camera's near and far planes can be blurred by half a pixel or more, focused at
 * `focus` metres: below that the depth of field has nothing to draw. A real lens always has depth of field; this
 * only skips the passes when it would not show.
 */
export function physicalDofVisible(camera: PhysicalCameraNode, focus: number, heightPx: number): boolean {
    const frame = camera.camera.lensFrame!;
    const cam = camera.camera;
    return maxCocPixels(cam.near, cam.far, focus, camera.focalLength, camera.aperture, frame.filmHeight, heightPx) >= 0.5;
}

/** The bokeh gather's iris uniforms: [blades, arc radius, arc centre offset], and the anamorphic squeeze. */
export function physicalIris(camera: PhysicalCameraNode | null): { aperture: [number, number, number]; squeeze: number } {
    if (!camera) return { aperture: [0, 1, 0], squeeze: 1 };
    const shape = apertureShape(camera.bladeCount, camera.roundedBlades, camera.aperture, camera.apertureWidest);
    return { aperture: [shape.blades, shape.arcRadius, shape.centerOffset], squeeze: camera.squeeze };
}

/** How much of a frame's motion the shutter is open for: the motion blur's intensity. */
export function physicalShutter(camera: PhysicalCameraNode, frameSeconds: number): number {
    return shutterFraction(camera.shutterSpeed, frameSeconds);
}

/**
 * The film grain pass's uniforms for the sensor's noise, on a picture of `width` x `height` pixels. The noise the
 * hash draws spreads uniformly over +/-0.5 (a standard deviation of 1/sqrt(12)), so the intensity is the sensor's
 * sigma over that.
 */
export function physicalNoise(camera: PhysicalCameraNode, width: number, height: number): { intensity: number; colored: number } {
    const frame = camera.camera.lensFrame!;
    const sigma = sensorNoiseSigma(camera.iso, frame.filmWidth, frame.filmHeight, width * height, camera.noiseReduction);
    return { intensity: sigma * Math.sqrt(12), colored: NOISE_REDUCTION_SCALE[camera.noiseReduction].chroma };
}

/** Below this the sensor's noise is under a hundredth of a code value at its strongest: not worth a pass. */
export const NOISE_VISIBLE = 0.004;

/** The white balance gains the display resolves apply: the camera's, or none. */
export function physicalWhiteBalance(camera: PhysicalCameraNode | null): [number, number, number] {
    return camera ? whiteBalanceGains(camera.whiteBalance) : [1, 1, 1];
}
