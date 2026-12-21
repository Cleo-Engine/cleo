// The Volume Scan node's declared properties (see declare.ts), documented on the volume scan page
// (docs/studio/volume-scans.md). Studio draws the asset picker, the presets, the transfer function and the labels'
// list in a card of its own (features/volumeScans/); these are the rows.

import { Color, Vec3 } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { VolumeScanNode } from '../core/scene/nodes/volumeScanNode';
import { VOLUME_COLOURS, VOLUME_MODES } from '../volumeScans/look';
import { declareProperties } from './declare';

/** A share across the scan, as a percentage. */
const across = (v: number) => `${Math.round(v * 100)} %`;
/** A value in the node's scan's unit. */
const inUnit = (n: VolumeScanNode) => (n.header?.unit ? ` (${n.header.unit})` : '');

declareProperties(VolumeScanNode, 'Volume Scan', [
    // The scans themselves are picked in the card (Animate beside the asset): these are its cadence.
    { title: 'Sequence', when: n => n.animate, props: [
        { key: 'scansPerSecond', label: 'Scans a second', type: Number, min: 0.01, max: 120, step: 0.5 },
        { key: 'sequenceLoop', label: 'Loop', type: Boolean },
    ] },
    { title: 'Look', props: [
        { key: 'mode', label: 'Draw as', type: Choice([...VOLUME_MODES], ['Tissue', 'Brightest', 'Surface']) },
        { key: 'colours', label: 'Colours', type: Choice([...VOLUME_COLOURS], ['Exact', 'In the scene\'s light']) },
        { key: 'volumeShown', label: 'Show the scan', type: Boolean },
        { key: 'windowFromAsset', label: 'Window from the scan', type: Boolean },
        { key: 'windowCentre', label: n => `Window centre${inUnit(n)}`, type: Number, step: 1, when: n => !n.windowFromAsset },
        { key: 'windowWidth', label: n => `Window width${inUnit(n)}`, type: Number, min: 1, step: 1, when: n => !n.windowFromAsset },
        { key: 'density', label: 'Density', type: Number, min: 0, max: 10, step: 0.05, when: n => n.mode === 'tissue' },
        { key: 'brightness', label: 'Brightness', type: Number, min: 0, max: 4, step: 0.05 },
        { key: 'shading', label: 'Shading', type: Boolean, when: n => n.mode !== 'brightest' },
        { key: 'quality', label: 'Quality', type: Number, min: 0.25, max: 4, step: 0.05 },
    ] },
    { title: 'Surface', when: n => n.mode === 'surface', props: [
        { key: 'isoFromAsset', label: 'Level from the scan', type: Boolean },
        { key: 'isoValue', label: n => `Surface level${inUnit(n)}`, type: Number, step: 1, when: n => !n.isoFromAsset },
        { key: 'isoColour', label: 'Surface colour', type: Color },
    ] },
    { title: 'Labels', when: n => !!n.header?.hasLabels, props: [
        { key: 'labelsShown', label: 'Show labels', type: Boolean },
        { key: 'labelOpacity', label: 'Label colour', type: Number, min: 0, max: 1, step: 0.01, when: n => n.labelsShown },
        { key: 'unlabelledShown', label: 'Show unlabelled', type: Boolean, when: n => n.labelsShown },
    ] },
    { title: 'Slices', props: [
        { key: 'sagittalShown', label: 'Sagittal', type: Boolean },
        { key: 'sagittal', label: 'Sagittal at', type: Number, min: 0, max: 1, step: 0.005, readout: across, when: n => n.sagittalShown },
        { key: 'coronalShown', label: 'Coronal', type: Boolean },
        { key: 'coronal', label: 'Coronal at', type: Number, min: 0, max: 1, step: 0.005, readout: across, when: n => n.coronalShown },
        { key: 'axialShown', label: 'Axial', type: Boolean },
        { key: 'axial', label: 'Axial at', type: Number, min: 0, max: 1, step: 0.005, readout: across, when: n => n.axialShown },
        { key: 'sliceOpacity', label: 'Slice opacity', type: Number, min: 0, max: 1, step: 0.01,
          when: n => n.sagittalShown || n.coronalShown || n.axialShown },
    ] },
    { title: 'Clip box', props: [
        { key: 'cropEnabled', label: 'Clip', type: Boolean },
        { key: 'cropMin', label: 'Clip from', type: Vec3, step: 0.005, when: n => n.cropEnabled },
        { key: 'cropMax', label: 'Clip to', type: Vec3, step: 0.005, when: n => n.cropEnabled },
    ] },
], { kind: 'component', docs: 'studio/volume-scans', section: 'the-volume-scan-card' });
