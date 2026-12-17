import type { Gradient } from "../../math";
import { definePresets, type Preset } from "../../presets";
import type { VolumeMode } from "../../../volumeScans/look";

/** The fields a Volume Scan preset sets: how the scan looks, never which scan, its clip box, slices or labels. */
export interface VolumeScanLook {
    mode: VolumeMode;
    windowFromAsset: boolean;
    windowCentre: number;
    windowWidth: number;
    transfer: Gradient;
    density: number;
    brightness: number;
    shading: boolean;
    isoFromAsset: boolean;
    isoValue: number;
    isoColour: [number, number, number];
}

/** One-click looks for VolumeScanNode. CT looks are in Hounsfield units; the MRI and Brightest ones use the scan's own window. */
export type VolumeScanPreset = Preset<VolumeScanLook>;

/** A gradient from colour keys and opacity keys (opacity per millimetre). */
const g = (color: [number, number, number, number][], alpha: [number, number][]): Gradient => ({
    color: color.map(([t, r, gr, b]) => ({ t, c: [r, gr, b] as [number, number, number] })),
    alpha: alpha.map(([t, a]) => ({ t, a })),
});

const BONE = g([[0, 0.55, 0.32, 0.2], [0.35, 0.85, 0.7, 0.5], [1, 1, 0.97, 0.9]], [[0, 0], [0.22, 0], [0.31, 0.15], [0.56, 0.6], [1, 0.9]]);
const SOFT_TISSUE = g([[0, 0.3, 0.06, 0.04], [0.45, 0.72, 0.28, 0.2], [0.75, 0.9, 0.62, 0.48], [1, 1, 0.96, 0.9]],
    [[0, 0], [0.15, 0], [0.42, 0.02], [0.6, 0.06], [0.78, 0.3], [1, 0.7]]);
const LUNGS = g([[0, 0.25, 0.2, 0.2], [0.3, 0.85, 0.55, 0.55], [0.75, 0.75, 0.25, 0.2], [1, 1, 0.95, 0.9]],
    [[0, 0], [0.24, 0], [0.32, 0.01], [0.57, 0.04], [0.75, 0.15], [1, 0.4]]);
const VESSELS = g([[0, 0.4, 0.02, 0.02], [0.45, 0.85, 0.1, 0.08], [0.75, 1, 0.6, 0.5], [1, 1, 1, 0.95]],
    [[0, 0], [0.25, 0], [0.5, 0.25], [0.75, 0.6], [1, 0.9]]);
const SKIN = g([[0, 0.6, 0.35, 0.28], [0.5, 0.88, 0.62, 0.5], [1, 0.95, 0.82, 0.72]], [[0, 0], [0.33, 0], [0.6, 0.45], [1, 0.8]]);
const MRI = g([[0, 0.2, 0.16, 0.14], [0.5, 0.65, 0.55, 0.5], [1, 1, 0.97, 0.93]], [[0, 0], [0.15, 0], [0.5, 0.06], [1, 0.3]]);

const BASE: VolumeScanLook = {
    mode: 'tissue', windowFromAsset: false, windowCentre: 40, windowWidth: 400, transfer: SOFT_TISSUE, density: 1,
    brightness: 1, shading: true, isoFromAsset: false, isoValue: 300, isoColour: [0.85, 0.78, 0.66],
};

export const VOLUME_SCAN_PRESETS: VolumeScanPreset[] = definePresets(BASE, [
    ['ctBone', 'CT Bone', 'The skeleton, see-through: soft tissue clear, bone from ivory to white.',
        { windowCentre: 600, windowWidth: 1600, transfer: BONE }],
    ['ctSoftTissue', 'CT Soft Tissue', 'Organs and muscle faintly red, fat clear, bone and contrast bright.',
        { windowCentre: 40, windowWidth: 400, transfer: SOFT_TISSUE }],
    ['ctLungs', 'CT Lungs', 'The air in the lungs clear, their tissue and vessels faint pink, the rest darker.',
        { windowCentre: -600, windowWidth: 1500, transfer: LUNGS, density: 1.5 }],
    ['ctVessels', 'CT Vessels', 'For a scan with contrast: the vessels red to white, soft tissue clear.',
        { windowCentre: 300, windowWidth: 600, transfer: VESSELS }],
    ['ctSkin', 'CT Skin', 'The body\'s outside: skin as a soft, lit surface.',
        { windowCentre: -200, windowWidth: 600, transfer: SKIN }],
    ['ctBoneSurface', 'CT Bone Surface', 'The bone\'s surface, solid and lit.',
        { mode: 'surface', windowCentre: 600, windowWidth: 1600, isoValue: 300, isoColour: [0.85, 0.78, 0.66] }],
    ['mri', 'MRI', 'For an MRI: the scan\'s own window, its brighter tissue showing through the darker.',
        { windowFromAsset: true, transfer: MRI, isoFromAsset: true }],
    ['brightest', 'Brightest (MIP)', 'The brightest value along each view in grey, over the scan\'s own window.',
        { mode: 'brightest', windowFromAsset: true, isoFromAsset: true, shading: false }],
    ['angiography', 'CT Angiography', 'For a scan with contrast: the brightest along each view, vessels and bone white.',
        { mode: 'brightest', windowCentre: 300, windowWidth: 700, shading: false }],
]);
