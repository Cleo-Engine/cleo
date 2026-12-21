// The Point Cloud and Gaussian Splats nodes' declared properties (see declare.ts), documented on the point cloud and
// splat pages (docs/studio/point-clouds.md, splats.md). Studio draws each node's asset picker, and a cloud's classes
// and gradient, in a card of its own (features/scans/); these are the rows.

import { Vec3 } from '../core/scripting/fieldTypes';
import { Choice } from '../core/properties/types';
import { PointCloudNode, POINT_COLOR_MODES } from '../core/scene/nodes/pointCloudNode';
import { SPLAT_COLOURS, SplatNode } from '../core/scene/nodes/splatNode';
import { declareProperties } from './declare';

const COLOR_LABELS = ['Scan colour', 'Intensity', 'Height', 'Class'];
const adaptive = (n: PointCloudNode) => n.sizeMode === 'adaptive';
const tenths = (v: number) => v.toFixed(1);
/** A count of points: 2.0 M, 400 k. */
const points = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1)} M` : `${Math.round(v / 1e3)} k`);

declareProperties(PointCloudNode, 'Point Cloud', [
    { title: 'Look', props: [
        { key: 'colorMode', label: 'Colour by', type: Choice([...POINT_COLOR_MODES], COLOR_LABELS) },
        { key: 'elevationAuto', label: 'Height range from bounds', type: Boolean, when: n => n.colorMode === 'elevation' },
        { key: 'elevationMin', label: 'Height from (m)', type: Number, step: 0.1, when: n => n.colorMode === 'elevation' && !n.elevationAuto },
        { key: 'elevationMax', label: 'Height to (m)', type: Number, step: 0.1, when: n => n.colorMode === 'elevation' && !n.elevationAuto },
        { key: 'brightness', label: 'Brightness', type: Number, min: 0, max: 10, step: 0.05 },
        { key: 'shape', label: 'Shape', type: Choice(['round', 'square'], ['Round', 'Square']) },
        { key: 'sizeMode', label: 'Size', type: Choice(['adaptive', 'fixed'], ['Adaptive', 'Fixed']) },
        { key: 'pointSize', label: 'Point size (px)', type: Number, min: 0.1, max: 64, step: 0.1, readout: tenths, when: n => !adaptive(n) },
        { key: 'pointSize', label: 'Size scale', type: Number, min: 0.1, max: 8, step: 0.05, when: adaptive },
        { key: 'minPointSize', label: 'Smallest (px)', type: Number, min: 0.5, max: 64, step: 0.5, readout: tenths, when: adaptive },
        { key: 'maxPointSize', label: 'Largest (px)', type: Number, min: 0.5, max: 128, step: 0.5, readout: tenths, when: adaptive },
        { key: 'edlStrength', label: 'Eye-dome lighting', type: Number, min: 0, max: 4, step: 0.05 },
        { key: 'edlRadius', label: 'Eye-dome radius (px)', type: Number, min: 0.5, max: 4, step: 0.1, readout: tenths, when: n => n.edlStrength > 0 },
    ] },
    { title: 'Detail', props: [
        { key: 'pointBudget', label: 'Point budget', type: Number, min: 1000, max: 50_000_000, step: 100_000, readout: points },
        { key: 'detail', label: 'Detail', type: Number, min: 0.05, max: 8, step: 0.05 },
    ] },
    { title: 'Crop', props: [
        { key: 'cropEnabled', label: 'Crop', type: Boolean },
        { key: 'cropMin', label: 'Crop from', type: Vec3, step: 0.1, when: n => n.cropEnabled },
        { key: 'cropMax', label: 'Crop to', type: Vec3, step: 0.1, when: n => n.cropEnabled },
    ] },
], { kind: 'component', docs: 'studio/point-clouds', section: 'the-point-cloud-card' });

declareProperties(SplatNode, 'Gaussian Splats', [
    { title: 'Look', props: [
        { key: 'colours', label: 'Colours', type: Choice([...SPLAT_COLOURS], ['Exact', 'In the scene\'s light']) },
        { key: 'brightness', label: 'Brightness', type: Number, min: 0, max: 10, step: 0.05 },
        { key: 'splatScale', label: 'Splat scale', type: Number, min: 0.01, max: 10, step: 0.01 },
        { key: 'shDegree', label: 'View-dependent colour', type: Number, min: 0, max: 3, step: 1, readout: v => v.toFixed(0) },
        { key: 'minOpacity', label: 'Least opacity', type: Number, min: 0, max: 1, step: 0.01 },
    ] },
    { title: 'Detail', props: [
        { key: 'splatBudget', label: 'Splat budget', type: Number, min: 10_000, max: 20_000_000, step: 100_000, readout: points },
        { key: 'detail', label: 'Detail', type: Number, min: 0.05, max: 8, step: 0.05 },
    ] },
    { title: 'Crop', props: [
        { key: 'cropEnabled', label: 'Crop', type: Boolean },
        { key: 'cropMin', label: 'Crop from', type: Vec3, step: 0.1, when: n => n.cropEnabled },
        { key: 'cropMax', label: 'Crop to', type: Vec3, step: 0.1, when: n => n.cropEnabled },
    ] },
], { kind: 'component', docs: 'studio/splats', section: 'the-gaussian-splats-card' });
