// The 2D cameras' and rooms' declared properties (see declare.ts). Documented with the rest of 2D
// (docs/studio/tilemap-2d.md).

import { Vec2 } from '../core/scripting/fieldTypes';
import { Camera2DNode } from '../core/scene/nodes/camera2DNode';
import { CameraNode } from '../core/scene/nodes/cameraNode';
import { Room2DNode } from '../core/scene/nodes/room2DNode';
import { ParallaxLayerNode } from '../core/scene/nodes/parallaxLayerNode';
import { Choice } from '../core/properties/types';
import { TRANSITION_EASINGS } from '../core/math';
import { OUTPUT_ROWS } from './cameras';
import { declareProperties } from './declare';

const DOCS = 'studio/tilemap-2d';

declareProperties<Camera2DNode>(Camera2DNode, 'Camera 2D', [
    { title: '', props: [
        { key: 'active', type: Boolean },
        { key: 'pixelsPerUnit', label: 'Pixels per unit', type: Number, min: 1, step: 1 },
        { key: 'referenceResolution', label: 'Reference resolution', type: Vec2, min: 1, step: 1 },
        { key: 'zoom', type: Number, min: 0.05, step: 0.25 },
        { key: 'pixelPerfect', label: 'Pixel perfect', type: Boolean },
        { key: 'followTarget', label: 'Follow', type: String },
        { key: 'followOffset', label: 'Follow offset', type: Vec2, step: 0.1 },
        { key: 'deadzone', label: 'Dead zone', type: Vec2, min: 0, step: 0.1 },
        { key: 'damping', type: Number, min: 0, step: 0.02 },
        { key: 'lookAhead', label: 'Look ahead', type: Number, min: 0, step: 0.25 },
        { key: 'confineToRooms', label: 'Confine to rooms', type: Boolean },
        { key: 'roomTransitionSeconds', label: 'Room transition', type: Number, min: 0, step: 0.05 },
    ] },
    { title: 'Output', props: OUTPUT_ROWS },
], { docs: DOCS, replaces: [CameraNode] });

declareProperties<Room2DNode>(Room2DNode, 'Room', [
    { title: '', props: [
        { key: 'size', type: Vec2, min: 0, step: 1 },
        { key: 'zone', type: String, divider: true },
        // The camera's zoom while the followed node is in the room, and how it gets there.
        { key: 'cameraZoomEnabled', label: 'Set camera zoom', type: Boolean },
        { key: 'cameraZoom', label: 'Camera zoom', type: Number, min: 0.05, step: 0.25, when: n => n.cameraZoomEnabled },
        { key: 'cameraZoomEasing', label: 'Zoom change', when: n => n.cameraZoomEnabled,
          type: Choice([...TRANSITION_EASINGS], ['Instant', 'Linear', 'Ease in', 'Ease out', 'Ease in and out']) },
        { key: 'cameraZoomSeconds', label: 'Zoom time', type: Number, min: 0, step: 0.05, unit: 's',
          when: n => n.cameraZoomEnabled && n.cameraZoomEasing !== 'instant' },
    ] },
], { docs: DOCS });

declareProperties(ParallaxLayerNode, 'Parallax Layer', [
    { title: '', props: [
        { key: 'parallax', type: Vec2, step: 0.05 },
        { key: 'repeatX', label: 'Repeat X', type: Boolean },
        { key: 'repeatY', label: 'Repeat Y', type: Boolean },
        { key: 'scroll', type: Vec2, step: 0.1 },
    ] },
], { docs: DOCS });
