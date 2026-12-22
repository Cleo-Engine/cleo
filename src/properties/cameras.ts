// The cameras' declared properties (see declare.ts): Camera, Physical Camera and Camera Rig.

import { Vec3, CollisionMask, Color, RenderLayerMask } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { Node } from '../core/scene/nodes/node';
import { CameraNode, CAMERA_OUTPUT_UPDATES } from '../core/scene/nodes/cameraNode';
import { CameraRigNode } from '../core/scene/nodes/cameraRigNode';
import { PhysicalCameraNode } from '../core/scene/nodes/physicalCameraNode';
import { WideCameraNode, WIDE_FACE_SIZES } from '../core/scene/nodes/wideCameraNode';
import { FISHEYE_FRAMES, FISHEYE_MAPPINGS, WIDE_PROJECTIONS } from '../core/wideProjection';
import { GATE_FITS, NOISE_REDUCTIONS, SENSOR_FORMATS } from '../core/physicalCamera';
import { Texture } from '../graphics/texture';
import { TextureManager } from '../graphics/systems/textureManager';
import { assetIdAccess, declareProperties, nodeIdAccess } from './declare';

/** The nearest Camera Rig above a camera, if any: the rig drives its transform, and maybe its FOV. */
export function rigOfCamera(node: Node): CameraRigNode | null {
    for (let n = node.parent; n; n = n.parent) if (n instanceof CameraRigNode) return n;
    return null;
}

const perspective = (n: CameraNode) => n.camera.type === 'perspective';
const ortho = (n: CameraNode) => n.camera.type === 'orthographic';
/** Not the node itself, nor what is under it: a camera focusing on its own rig's child, a rig following its camera. */
const outside = <T extends Node>(n: T, candidate: Node) => candidate !== n && !candidate.isDescendantOf(n);

/** What a camera draws and is lit by (src/core/renderLayers.ts), and how much baked and sky light it sees. */
const LAYER_ROWS = [
    { key: 'renderMask', label: 'Renders', type: RenderLayerMask },
    { key: 'lightMask', label: 'Lit by', type: RenderLayerMask, divider: true },
    { key: 'bakedLighting', label: 'Baked Lighting', type: Number, min: 0, max: 1, step: 0.01 },
    { key: 'skyLighting', label: 'Sky Lighting', type: Number, min: 0, max: 1, step: 0.01 },
];

/** Where a camera draws, and when: every kind of camera's. */
export const OUTPUT_ROWS = [
    { key: 'output', label: 'Render To', type: Texture, acceptsAsset: (id: string) => !!TextureManager.Instance.renderTexture(id),
      ...assetIdAccess<CameraNode>('texture', 'output') },
    { key: 'outputUpdate', label: 'Update', when: (n: CameraNode) => !!n.output,
      type: Choice([...CAMERA_OUTPUT_UPDATES], ['While it is seen', 'Every frame', 'Every few frames', 'Only from a script']) },
    { key: 'outputInterval', label: 'Every (frames)', type: Number, min: 1, max: 120, step: 1,
      when: (n: CameraNode) => !!n.output && n.outputUpdate === 'interval' },
];

declareProperties(CameraNode, 'Camera', [
    { title: '', props: [
        { key: 'camera.type', label: 'Type', type: Choice(['perspective', 'orthographic'], ['Perspective', 'Orthographic']) },
        { key: 'camera.fov', label: 'Field of View', type: Number, min: 1, max: 179, step: 1,
          when: n => perspective(n) && !rigOfCamera(n)?.fovEnabled },
        { key: 'camera.viewmodelFov', label: 'Viewmodel FOV', type: Number, min: 0, max: 120, step: 1, when: perspective },
        { key: 'camera.near', label: 'Near', type: Number },
        { key: 'camera.far', label: 'Far', type: Number, divider: true },
        { key: 'focusTargetId', label: 'Focus Target', type: Node, accepts: outside, ...nodeIdAccess<CameraNode>('focusTargetId') },
        { key: 'camera.left', label: 'Left', type: Number, when: ortho },
        { key: 'camera.right', label: 'Right', type: Number, when: ortho },
        { key: 'camera.bottom', label: 'Bottom', type: Number, when: ortho },
        { key: 'camera.top', label: 'Top', type: Number, when: ortho },
    ] },
    // What this camera draws and is lit by (src/core/renderLayers.ts), and how much baked and sky light it sees.
    { title: 'Layers', props: LAYER_ROWS },
    { title: 'Output', props: OUTPUT_ROWS },
], 'camera');

// ---- Physical Camera ---------------------------------------------------------------------------------------

/** "12.3 m", or ∞. */
const metres = (m: number) => (!Number.isFinite(m) ? '∞' : m < 10 ? `${m.toFixed(2)} m` : `${m.toFixed(1)} m`);
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}`;

declareProperties<PhysicalCameraNode>(PhysicalCameraNode, 'Physical Camera', [
    { title: 'Sensor', props: [
        { key: 'sensorFormat', label: 'Sensor', type: Choice([...SENSOR_FORMATS.map(f => f.id), 'custom'],
            [...SENSOR_FORMATS.map(f => `${f.label} (${f.width} × ${f.height} mm)`), 'Custom']) },
        { key: 'sensorWidth', label: 'Sensor Width', type: Number, min: 1, max: 100, step: 0.01, scale: 'log', unit: 'mm' },
        { key: 'sensorHeight', label: 'Sensor Height', type: Number, min: 1, max: 100, step: 0.01, scale: 'log', unit: 'mm' },
        { key: 'gateFit', label: 'Gate Fit', type: Choice([...GATE_FITS], ['Fill (crop to the screen)', 'Overscan (whole sensor)', 'Horizontal', 'Vertical']) },
    ] },
    { title: 'Lens', props: [
        { key: 'focalLength', label: 'Focal Length', type: Number, min: 4, max: 1200, step: 0.1, scale: 'log', unit: 'mm' },
        { key: 'fieldOfView', label: 'Field of View', type: String, readonly: true, divider: true,
          get: n => { const [h, v] = n.fieldOfView; return `${h.toFixed(1)}° × ${v.toFixed(1)}°`; } },
        { key: 'apertureWidest', label: 'Widest Aperture', type: Number, min: 0.7, max: 32, step: 0.01, scale: 'log', unit: 'fstop' },
        { key: 'apertureNarrowest', label: 'Narrowest Aperture', type: Number, min: 0.7, max: 64, step: 0.01, scale: 'log', unit: 'fstop' },
        { key: 'minimumFocusDistance', label: 'Minimum Focus', type: Number, min: 0.01, max: 10, step: 0.01, scale: 'log', unit: 'm' },
        { key: 'bladeCount', label: 'Aperture Blades', type: Number, min: 3, max: 16, step: 1, readout: v => String(Math.round(v)) },
        { key: 'roundedBlades', label: 'Rounded Blades', type: Boolean },
        { key: 'squeeze', label: 'Anamorphic Squeeze', type: Number, min: 1, max: 2, step: 0.01, readout: v => `${v.toFixed(2)}×`, divider: true },
        { key: 'shiftX', label: 'Shift X', type: Number, min: -24, max: 24, step: 0.1, unit: 'mm' },
        { key: 'shiftY', label: 'Shift Y', type: Number, min: -24, max: 24, step: 0.1, unit: 'mm' },
    ] },
    { title: 'Focus', props: [
        { key: 'focusDistance', label: 'Focus Distance', type: Number, min: n => n.minimumFocusDistance, max: 1000, step: 0.01, scale: 'log', unit: 'm' },
        { key: 'focusTargetId', label: 'Focus Target', type: Node, accepts: outside, ...nodeIdAccess<PhysicalCameraNode>('focusTargetId') },
        { key: 'depthOfField', label: 'Depth of Field', type: String, readonly: true,
          get: n => { const d = n.depthOfField; return `${metres(d.near)} – ${metres(d.far)}`; } },
        { key: 'hyperfocalDistance', label: 'Hyperfocal Distance', type: String, readonly: true, get: n => metres(n.hyperfocalDistance) },
    ] },
    { title: 'Exposure', props: [
        { key: 'aperture', label: 'Aperture', type: Number, min: n => n.apertureWidest, max: n => n.apertureNarrowest, step: 0.01, scale: 'log', unit: 'fstop' },
        { key: 'shutterSpeed', label: 'Shutter Speed', type: Number, min: 1 / 8000, max: 30, step: 0.000001, scale: 'log', unit: 'shutter' },
        { key: 'iso', label: 'ISO', type: Number, min: 50, max: 102400, step: 1, scale: 'log', unit: 'iso' },
        { key: 'ndFilter', label: 'ND Filter', type: Number, min: 0, max: 15, step: 0.1, unit: 'stops', divider: true },
        { key: 'ev100', label: 'EV100', type: String, readonly: true, get: n => n.ev100.toFixed(2) },
        { key: 'exposureLevel', label: 'Light Meter', type: String, readonly: true,
          get: n => Number.isFinite(n.meteredEv100) ? `EV ${n.meteredEv100.toFixed(1)} (${signed(n.exposureLevel)} stops)` : '—' },
    ] },
    { title: 'Processing', props: [
        { key: 'whiteBalance', label: 'White Balance', type: Number, min: 2500, max: 10000, step: 50, unit: 'kelvin' },
        { key: 'vignettingCorrection', label: 'Vignetting Correction', type: Boolean },
        { key: 'noiseReduction', label: 'Noise Reduction', type: Choice([...NOISE_REDUCTIONS], ['Off', 'Low', 'Standard', 'High']) },
    ] },
    // Not the camera's: the planes the renderer draws between.
    { title: 'Clipping', props: [
        { key: 'camera.near', label: 'Near', type: Number },
        { key: 'camera.far', label: 'Far', type: Number },
    ] },
    { title: 'Layers', props: LAYER_ROWS },
    { title: 'Output', props: OUTPUT_ROWS },
], { kind: 'camera', replaces: [CameraNode] });

// ---- Wide Camera -------------------------------------------------------------------------------------------

const fisheye = (n: WideCameraNode) => n.projection === 'fisheye';

declareProperties<WideCameraNode>(WideCameraNode, 'Wide Camera', [
    { title: 'Lens', props: [
        { key: 'projection', label: 'Projection', type: Choice([...WIDE_PROJECTIONS], ['Fisheye', 'Panoramic', '360°']) },
        { key: 'mapping', label: 'Mapping', type: Choice([...FISHEYE_MAPPINGS], ['Even angles', 'Even areas', 'Keep shapes']), when: fisheye },
        { key: 'frame', label: 'Frame', type: Choice([...FISHEYE_FRAMES], ['Whole circle', 'Fill the picture']), when: fisheye },
        { key: 'angle', label: 'Angle', type: Number, min: 10, max: 360, step: 1, when: n => n.projection !== 'spherical' },
        { key: 'verticalAngle', label: 'Vertical Angle', type: Number, min: 0, max: 170, step: 1,
          readout: v => (v > 0 ? `${Math.round(v)}` : 'Auto'), when: n => n.projection === 'panoramic' },
        { key: 'background', label: 'Background', type: Color, when: n => fisheye(n) && n.frame === 'circle' },
        { key: 'faceSize', label: 'Face Size', type: Choice(WIDE_FACE_SIZES.map(String), WIDE_FACE_SIZES.map(s => `${s} px`)),
          get: n => String(n.faceSize), set: (n, v) => { n.faceSize = Number(v); } },
    ] },
    { title: 'Clipping', props: [
        { key: 'camera.near', label: 'Near', type: Number },
        { key: 'camera.far', label: 'Far', type: Number },
    ] },
    { title: 'Layers', props: LAYER_ROWS },
    { title: 'Output', props: OUTPUT_ROWS },
], { kind: 'camera', replaces: [CameraNode] });

const yawLimited = (n: CameraRigNode) => isFinite(n.yawMin) || isFinite(n.yawMax);

declareProperties(CameraRigNode, 'Camera Rig', [
    { title: 'Follow (drives position)', props: [
        { key: 'followId', label: 'Follow Target', type: Node, accepts: outside, ...nodeIdAccess<CameraRigNode>('followId') },
        { key: 'followOffset', label: 'Offset (Y = Height)', type: Vec3, step: 0.05 },
        { key: 'followSpace', label: 'Offset Space', type: Choice(['world', 'targetYaw', 'targetFull'], ['World', "Target's heading", "Target's full rotation"]) },
        { key: 'followDamping', label: 'Damping (seconds)', type: Vec3, step: 0.01 },
        { key: 'followDampingSpace', label: 'Damping Axes', type: Choice(['world', 'rig'], ['World', 'Rig (behind / side / up)']) },
    ] },
    { title: 'Aim (drives rotation)', props: [
        { key: 'aimMode', label: 'Aim Mode', type: Choice(['orbit', 'lookAt', 'none'], ['Orbit (script-driven)', 'Look At target', 'None (authored rotation)']) },
        { key: 'lookAtId', label: 'Look At Target', type: Node, accepts: outside, when: n => n.aimMode === 'lookAt', ...nodeIdAccess<CameraRigNode>('lookAtId') },
        { key: 'lookAtOffset', label: 'Look At Offset', type: Vec3, step: 0.05, when: n => n.aimMode === 'lookAt' },
        { key: 'aimDamping', label: 'Aim Damping', type: Number, min: 0, max: 2, step: 0.01, when: n => n.aimMode === 'lookAt' },
        { key: 'yaw', type: Number, min: -180, max: 180, step: 0.5, readout: v => v.toFixed(1), when: n => n.aimMode !== 'none' },
        // A locked pitch (min = max) still needs a slider with some width to draw.
        { key: 'pitch', type: Number, min: n => n.pitchMin, max: n => Math.max(n.pitchMax, n.pitchMin + 1), step: 0.5,
          readout: v => v.toFixed(1), when: n => n.aimMode !== 'none' },
        { key: 'yawSensitivity', type: Number, min: 0.01, max: 2, step: 0.01, when: n => n.aimMode === 'orbit' },
        { key: 'pitchSensitivity', type: Number, min: 0.01, max: 2, step: 0.01, when: n => n.aimMode === 'orbit' },
        { key: 'invertPitch', type: Boolean, when: n => n.aimMode === 'orbit' },
        // Full ranges on both ends: a locked view (Top-Down's 60 / 60) is a limit pair on one side.
        { key: 'pitchMin', type: Number, min: -89, max: 89, step: 1, readout: v => v.toFixed(0) },
        { key: 'pitchMax', type: Number, min: -89, max: 89, step: 1, readout: v => v.toFixed(0) },
        // Infinity is not a slider value: an unlimited yaw is the switch off.
        { key: 'yawLimited', label: 'Limit Yaw', type: Boolean, get: yawLimited,
          set: (n, on) => { n.yawMin = on ? -180 : -Infinity; n.yawMax = on ? 180 : Infinity; } },
        { key: 'yawMin', type: Number, min: -180, max: 180, step: 1, readout: v => v.toFixed(0), when: yawLimited },
        { key: 'yawMax', type: Number, min: -180, max: 180, step: 1, readout: v => v.toFixed(0), when: yawLimited },
    ] },
    { title: 'Spring Arm', props: [
        { key: 'armLength', type: Number, min: 0, max: 30, step: 0.1 },
        { key: 'socketOffset', type: Vec3, step: 0.05 },
    ] },
    { title: 'Field of View', props: [
        { key: 'fovEnabled', label: 'Rig Controls FOV', type: Boolean },
        { key: 'fov', label: 'FOV', type: Number, min: 20, max: 120, step: 0.5, readout: v => v.toFixed(1), when: n => n.fovEnabled },
        { key: 'fovDamping', label: 'FOV Damping', type: Number, min: 0, max: 2, step: 0.01, when: n => n.fovEnabled },
    ] },
    { title: 'Collision', props: [
        { key: 'collisionEnabled', label: 'Handle Obstruction', type: Boolean },
        { key: 'collisionLayers', label: 'Blocked by', type: CollisionMask, when: n => n.collisionEnabled },
        { key: 'seeThroughLayers', label: 'See through', type: CollisionMask, when: n => n.collisionEnabled },
        { key: 'collisionRadius', label: 'Probe Radius', type: Number, min: 0, max: 2, step: 0.01, when: n => n.collisionEnabled },
        { key: 'collisionMinRatio', label: 'Min Arm Ratio', type: Number, min: 0, max: 0.9, step: 0.01, when: n => n.collisionEnabled },
        { key: 'collisionPullTime', label: 'Pull In Time', type: Number, min: 0, max: 1, step: 0.01, when: n => n.collisionEnabled },
        { key: 'collisionReturnTime', label: 'Return Time', type: Number, min: 0, max: 2, step: 0.01, when: n => n.collisionEnabled },
        { key: 'ditherRadius', label: 'Hole Radius', type: Number, min: 0.1, max: 4, step: 0.05, when: n => n.collisionEnabled && n.seeThroughLayers !== 0 },
        { key: 'ditherStrength', label: 'Hole Strength', type: Number, min: 0, max: 1, step: 0.01, when: n => n.collisionEnabled && n.seeThroughLayers !== 0 },
    ] },
    { title: 'Shake', props: [
        { key: 'shakePositionAmplitude', label: 'Position Amplitude', type: Vec3, step: 0.01 },
        { key: 'shakeRotationAmplitude', label: 'Rotation Amplitude (deg)', type: Vec3, step: 0.1 },
        { key: 'shakeFrequency', label: 'Frequency (Hz)', type: Number, min: 1, max: 60, step: 0.5, readout: v => v.toFixed(1) },
        { key: 'shakeDecay', label: 'Decay (per second)', type: Number, min: 0.1, max: 5, step: 0.05 },
    ] },
]);
