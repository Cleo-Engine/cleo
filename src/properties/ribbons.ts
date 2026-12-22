// The Line's, the Trail's and the Shape 2D's declared properties (see declare.ts), documented in
// docs/studio/lines-trails-shapes.md. A width's curve and a colour's gradient have editors of their own in Studio's
// cards (features/ribbons/), as neither is a property type.

import { CollisionLayer, CollisionMask, Color, Vec2, Vec3 } from '../core/scripting/fieldTypes';
import { Texture } from '../graphics/texture';
import { Choice, Integer } from '../core/properties/types';
import { LineNode } from '../core/scene/nodes/lineNode';
import { TrailNode } from '../core/scene/nodes/trailNode';
import { DrawnShape2DNode, DRAWN_SHAPE_2D_FORMS } from '../core/scene/nodes/drawnShape2DNode';
import type { RibbonNode } from '../core/scene/nodes/ribbonNode';
import { assetIdAccess, declareProperties, type PropertyDeclaration, type SectionDeclaration } from './declare';

const DOCS = 'studio/lines-trails-shapes';
const BLEND = Choice(['alpha', 'additive'], ['Alpha', 'Additive']);

/** The width rows a Line and a Trail share. `blade`: a trail whose width is its blade's. */
const width = (when?: (n: any) => boolean): PropertyDeclaration<RibbonNode>[] => [
    { key: 'width', label: 'Width', type: Number, min: 0, step: 0.05, when },
    { key: 'widthUnits', label: 'Width in', type: Choice(['world', 'pixels'], ['World units', 'Pixels']), when },
];
/** The Look card a Line and a Trail share. */
const look: SectionDeclaration<RibbonNode> = { title: 'Look', props: [
    { key: 'color', label: 'Colour', type: Color },
    { key: 'opacity', label: 'Opacity', type: Number, min: 0, max: 1, step: 0.01 },
    { key: 'intensity', label: 'Brightness', type: Number, min: 0, step: 0.1 },
    { key: 'blend', label: 'Blending', type: BLEND },
    { key: 'softness', label: 'Soft edges', type: Number, min: 0, max: 1, step: 0.01 },
    { key: 'textureId', label: 'Texture', type: Texture, ...assetIdAccess('texture', 'textureId') },
    { key: 'textureMode', label: 'Texture fit', type: Choice(['stretch', 'tile'], ['Stretch', 'Tile']), when: n => !!n.textureId },
    { key: 'tileLength', label: 'Tile length', type: Number, min: 0.001, step: 0.1, when: n => !!n.textureId && n.textureMode === 'tile' },
    { key: 'textureScroll', label: 'Texture scroll', type: Number, step: 0.1, when: n => !!n.textureId },
    { key: 'sortingOrder', label: 'Sorting order', type: Number, step: 1 },
    { key: 'onTop', label: 'Draw on top', type: Boolean },
] };

declareProperties(LineNode, 'Line', [
    { title: '', props: [
        ...width(),
        { key: 'smooth', label: 'Smooth', type: Boolean },
        { key: 'closed', label: 'Closed', type: Boolean },
        { key: 'join', label: 'Corners', type: Choice(['round', 'miter', 'bevel'], ['Round', 'Sharp', 'Cut']) },
        { key: 'cap', label: 'Ends', type: Choice(['butt', 'square', 'round'], ['Flat', 'Square', 'Round']), when: n => !n.closed },
        { key: 'facing', label: 'Facing', type: Choice(['camera', 'flat'], ['Camera', 'Flat']) },
        { key: 'dash', label: 'Dash', type: Number, min: 0, step: 0.05 },
        { key: 'gap', label: 'Gap', type: Number, min: 0, step: 0.05, when: n => n.dash > 0 },
        { key: 'dashOffset', label: 'Dash offset', type: Number, step: 0.05, when: n => n.dash > 0 },
    ] },
    look as SectionDeclaration<LineNode>,
], { docs: DOCS, section: 'line' });

const blade = (n: TrailNode) => n.shape === 'blade';
declareProperties(TrailNode, 'Trail', [
    { title: '', props: [
        { key: 'emitting', label: 'Emitting', type: Boolean },
        { key: 'shape', label: 'Shape', type: Choice(['ribbon', 'blade'], ['Ribbon', 'Blade']) },
        ...width(n => n.shape !== 'blade'),
        { key: 'base', label: 'Blade base', type: Vec3, step: 0.05, when: blade },
        { key: 'tip', label: 'Blade tip', type: Vec3, step: 0.05, when: blade },
        { key: 'lifetime', label: 'Lifetime', type: Number, min: 0.01, step: 0.05, unit: 's' },
        { key: 'maxLength', label: 'Max length', type: Number, min: 0, step: 0.5 },
        { key: 'minDistance', label: 'Point spacing', type: Number, min: 0.001, step: 0.01 },
        { key: 'smoothing', label: 'Smoothing', type: Integer, min: 0, max: 8, step: 1 },
        { key: 'breakDistance', label: 'Break distance', type: Number, min: 0, step: 0.5 },
    ] },
    look as SectionDeclaration<TrailNode>,
], { docs: DOCS, section: 'trail' });

const textured = (n: DrawnShape2DNode) => n.fill && !!n.textureId;
const solid = (n: DrawnShape2DNode) => n.solid !== 'none';
declareProperties<DrawnShape2DNode>(DrawnShape2DNode, 'Shape 2D', [
    { title: '', props: [
        { key: 'form', label: 'Shape', type: Choice([...DRAWN_SHAPE_2D_FORMS],
            ['Rectangle', 'Rounded Rectangle', 'Ellipse', 'Capsule', 'Ring', 'Star', 'Regular Polygon', 'Free Polygon']) },
        { key: 'size', label: 'Size', type: Vec2, min: 0, step: 0.1, when: n => n.form !== 'polygon' },
        { key: 'cornerRadius', label: 'Corner radius', type: Number, min: 0, step: 0.05, when: n => n.form === 'roundedRectangle' },
        { key: 'sides', label: 'Sides', type: Integer, min: 3, max: 64, step: 1, when: n => n.form === 'star' || n.form === 'regular' },
        { key: 'innerRadius', label: 'Inner size', type: Number, min: 0, max: 0.99, step: 0.01, when: n => n.form === 'ring' || n.form === 'star' },
    ] },
    { title: 'Fill and outline', props: [
        { key: 'fill', label: 'Fill', type: Boolean },
        { key: 'color', label: 'Colour', type: Color, when: n => n.fill },
        { key: 'gradientType', label: 'Gradient type', type: Choice(['linear', 'radial'], ['Linear', 'Radial']), when: n => n.fill && !!n.gradient },
        { key: 'gradientAngle', label: 'Gradient angle (°)', type: Number, step: 5, when: n => n.fill && !!n.gradient && n.gradientType === 'linear' },
        { key: 'textureId', label: 'Texture', type: Texture, ...assetIdAccess('texture', 'textureId'), when: n => n.fill },
        { key: 'textureMode', label: 'Texture fit', type: Choice(['stretch', 'tile'], ['Stretch', 'Tile']), when: textured },
        { key: 'tileSize', label: 'Tile size', type: Number, min: 0.001, step: 0.1, when: n => textured(n) && n.textureMode === 'tile' },
        { key: 'outlineWidth', label: 'Outline width', type: Number, min: 0, step: 0.01 },
        { key: 'outlineColor', label: 'Outline colour', type: Color, when: n => n.outlineWidth > 0 },
        { key: 'opacity', label: 'Opacity', type: Number, min: 0, max: 1, step: 0.01 },
        { key: 'intensity', label: 'Brightness', type: Number, min: 0, step: 0.1 },
        { key: 'blend', label: 'Blending', type: BLEND },
        { key: 'sortingOrder', label: 'Sorting order', type: Number, step: 1 },
        { key: 'lit', label: 'Lit', type: Boolean },
        { key: 'shadowIntensity', label: 'Shadow intensity', type: Number, min: 0, max: 1, step: 0.05, when: n => n.lit },
    ] },
    { title: 'Collision', props: [
        { key: 'solid', label: 'Solid', type: Choice(['none', 'solid', 'oneWay'], ['No', 'Solid', 'One-way']) },
        { key: 'layer', label: 'Collision layer', type: CollisionLayer, when: solid },
        { key: 'mask', label: 'Collides with', type: CollisionMask, when: solid },
    ] },
], { docs: DOCS, section: 'shape-2d' });
