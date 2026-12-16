// The UI nodes' declared properties (see declare.ts), documented on the UI page (docs/studio/ui.md): every
// element's Anchor & Rect and Appearance, and each type's own fields, which its Element card shows (a root's:
// Canvas). UI colours are sRGB 0..1 RGBA, which is what a colour's editor reads and writes as they are.

import { ActionName, ColorAlpha, NodeName, Vec2, Vec4 } from '../core/scripting/fieldTypes';
import { Choice, Integer } from '../core/properties/types';
import { Node } from '../core/scene/nodes/node';
import { Texture } from '../graphics/texture';
import { UINode } from '../core/scene/nodes/ui/uiNode';
import { UIRootNode } from '../core/scene/nodes/ui/uiRoot';
import { UITextNode, UIImageNode } from '../core/scene/nodes/ui/uiContent';
import { UIStackNode, UISpacerNode, UIGridNode, UIScrollNode, UIListNode } from '../core/scene/nodes/ui/uiContainers';
import { UIButtonNode, UIProgressBarNode, UISliderNode, UIToggleNode, UITextInputNode, UIKeyCaptureNode } from '../core/scene/nodes/ui/uiWidgets';
import { assetIdAccess, declareProperties, nodeIdAccess, type PropertyDeclaration } from './declare';

const DOCS = 'studio/ui';

// ----- Anchor & Rect, Appearance: every element -----

/**
 * One side of the rect on one axis: an inset from that edge on a stretched axis, else a position or a size. On a
 * pinned axis the position is where the PIVOT sits, from the anchor (an anchored position): with the pivot at the
 * centre, `0` centres the element on its anchor. A new size keeps the pivot where it is. The stored offsets are the
 * rect's corners either way, so nothing saved changes meaning.
 */
function rectEdge(axis: 0 | 1, far: boolean): PropertyDeclaration<UINode> {
    const stretched = (n: UINode) => n.anchorMin[axis] !== n.anchorMax[axis];
    const names = axis === 0 ? (far ? ['Right', 'Width'] : ['Left', 'Pos X']) : (far ? ['Bottom', 'Height'] : ['Top', 'Pos Y']);
    const with2 = (v: [number, number], x: number): [number, number] => (axis === 0 ? [x, v[1]] : [v[0], x]);
    const size = (n: UINode) => n.offsetMax[axis] - n.offsetMin[axis];
    return {
        key: `rect.${axis ? 'y' : 'x'}${far ? 1 : 0}`, type: Number,
        label: n => (stretched(n) ? names[0] : names[1]),
        get: n => stretched(n) ? (far ? n.offsetMax[axis] : n.offsetMin[axis])
            : far ? size(n) : n.offsetMin[axis] + n.pivot[axis] * size(n),
        set: (n, v) => {
            const x = Number(v);
            if (stretched(n)) {
                if (far) n.offsetMax = with2(n.offsetMax, x); else n.offsetMin = with2(n.offsetMin, x);
                return;
            }
            const pivot = n.offsetMin[axis] + n.pivot[axis] * size(n);
            const w = far ? Math.max(0, x) : size(n);
            const min = far ? pivot - n.pivot[axis] * w : x - n.pivot[axis] * w;
            n.offsetMin = with2(n.offsetMin, min);
            n.offsetMax = with2(n.offsetMax, min + w);
        },
    };
}

/** Only shown on an element a Column, Row or Grid lays out: where it is in the flow is the container's. */
const inFlow = (n: UINode) => (n.parent instanceof UIStackNode || n.parent instanceof UIGridNode) && !(n instanceof UIRootNode);
const inStack = (n: UINode) => n.parent instanceof UIStackNode && !n.ignoreLayout;

// Two cards' sections: the anchors' grid of presets stays the Anchor & Rect card's own.
declareProperties(UINode, 'Appearance', [
    // A root's rect is the viewport's, or its projection's.
    { title: 'Anchors and rectangles', when: n => !(n instanceof UIRootNode), props: [
        rectEdge(0, false), rectEdge(0, true), rectEdge(1, false), rectEdge(1, true),
        { key: 'anchorMin', label: 'Anchor min', type: Vec2, min: 0, max: 1, step: 0.05 },
        { key: 'anchorMax', label: 'Anchor max', type: Vec2, min: 0, max: 1, step: 0.05 },
        { key: 'pivot', type: Vec2, min: 0, max: 1, step: 0.05 },
        { key: 'rotationDeg', label: 'Rotation', type: Number },
        { key: 'scale2d', label: 'Scale', type: Vec2, step: 0.1 },
        { key: 'sizing', type: Choice(['fixed', 'content'], ['Fixed', 'Fit content']) },
    ] },
    { title: '', props: [
        { key: 'tint', label: 'Color', type: ColorAlpha },
        { key: 'opacity', type: Number, min: 0, max: 1, step: 0.01 },
        { key: 'zOrder', label: 'Z order', type: Integer },
        { key: 'interactive', type: Boolean },
        { key: 'clip', label: 'Clip children', type: Boolean },
        { key: 'borderRadius', label: 'Corner radius', type: Number, min: 0 },
        { key: 'borderWidth', label: 'Border width', type: Number, min: 0 },
        { key: 'borderColor', label: 'Border color', type: ColorAlpha },
        ...(['top left', 'top right', 'bottom right', 'bottom left'] as const).map((corner, i): PropertyDeclaration<UINode> => ({
            key: `cornerRadii.${i}`, label: `Corner ${corner}`, type: Number, min: 0,
            get: n => n.cornerRadii[i],
            set: (n, v) => { const c = [...n.cornerRadii] as [number, number, number, number]; c[i] = Math.max(0, Number(v) || 0); n.cornerRadii = c; },
        })),
        { key: 'gradientColor', label: 'Gradient color', type: ColorAlpha },
        { key: 'gradientAngle', label: 'Gradient angle', type: Number, step: 15, when: n => n.gradientColor[3] > 0 },
        { key: 'shadowColor', label: 'Shadow color', type: ColorAlpha },
        { key: 'shadowOffset', label: 'Shadow offset', type: Vec2, step: 1, when: n => n.shadowColor[3] > 0 },
        { key: 'shadowBlur', label: 'Shadow blur', type: Number, min: 0, when: n => n.shadowColor[3] > 0 },
        { key: 'shadowSpread', label: 'Shadow spread', type: Number, when: n => n.shadowColor[3] > 0 },
        // One row per side, named, rather than a Vec4's X Y Z W.
        ...(['left', 'top', 'right', 'bottom'] as const).map((side, i): PropertyDeclaration<UINode> => ({
            key: `padding.${i}`, label: `Pad ${side}`, type: Number, min: 0,
            get: n => n.padding[i],
            set: (n, v) => { const p = [...n.padding] as [number, number, number, number]; p[i] = Math.max(0, Number(v) || 0); n.padding = p; },
        })),
    ] },
    // Its own card: how it sits in the Column, Row or Grid it is in.
    { title: 'Layout', when: inFlow, props: [
        { key: 'ignoreLayout', label: 'Ignore layout', type: Boolean },
        { key: 'grow', type: Number, min: 0, step: 0.5, when: inStack },
        { key: 'shrink', type: Number, min: 0, step: 0.5, when: inStack },
        { key: 'basis', type: Number, min: -1, step: 1, when: inStack },
        { key: 'minSize', label: 'Min size', type: Vec2, min: 0, step: 1, when: inStack },
        { key: 'maxSize', label: 'Max size', type: Vec2, min: 0, step: 1, when: inStack },
        { key: 'alignSelf', label: 'Align self', type: Choice(['auto', 'start', 'center', 'end', 'stretch'], ['Auto', 'Start', 'Center', 'End', 'Stretch']), when: inStack },
        ...(['left', 'top', 'right', 'bottom'] as const).map((side, i): PropertyDeclaration<UINode> => ({
            key: `margin.${i}`, label: `Margin ${side}`, type: Number, when: inStack,
            get: n => n.margin[i],
            set: (n, v) => { const m = [...n.margin] as [number, number, number, number]; m[i] = Number(v) || 0; n.margin = m; },
        })),
    ] },
    // Its own card in the inspector. Not on a root: a menu's root holds its focus, it does not take it.
    { title: 'Focus', when: n => !(n instanceof UIRootNode), props: [
        { key: 'focusMode', label: 'Focusable', type: Choice(['auto', 'always', 'never'], ['Auto', 'Always', 'Never']) },
        ...([['focusUp', 'Up'], ['focusDown', 'Down'], ['focusLeft', 'Left'], ['focusRight', 'Right'], ['focusNext', 'Next'], ['focusPrevious', 'Previous']] as const)
            .map(([key, label]): PropertyDeclaration<UINode> => ({ key, label, type: NodeName, when: n => n.focusMode !== 'never' })),
    ] },
], { docs: DOCS, section: 'appearance' });

// ----- Each type's own fields -----

const screen = (n: UIRootNode) => n.space !== 'world';

declareProperties(UIRootNode, 'Canvas', [
    { title: '', props: [
        { key: 'space', type: Choice(['screen', 'world'], ['Screen', 'World']) },
        { key: 'referenceResolution', label: 'Reference size', type: Vec2, min: 1, step: 1 },
        { key: 'scaleMode', label: 'Scale mode', type: Choice(['scaleWithScreen', 'constantPixel', 'constantPhysical'], ['Scale with screen', 'Constant pixel', 'Constant physical']), when: screen },
        { key: 'matchWidthOrHeight', label: 'Match', type: Number, min: 0, max: 1, step: 0.05, when: n => screen(n) && n.scaleMode === 'scaleWithScreen' },
        { key: 'uiTargetId', label: 'Follow', type: Node, when: n => !screen(n), ...nodeIdAccess('uiTargetId') },
        { key: 'referenceDistance', label: 'Reference distance', type: Number, min: 0.01, step: 0.5, when: n => !screen(n) },
        { key: 'minScale', label: 'Min scale', type: Number, min: 0, step: 0.05, when: n => !screen(n) },
        { key: 'maxScale', label: 'Max scale', type: Number, min: 0, step: 0.5, when: n => !screen(n) },
        { key: 'referenceDpr', label: 'Reference DPR', type: Number, min: 0.5, step: 0.25, when: n => screen(n) && n.scaleMode === 'constantPhysical' },
        { key: 'billboard', type: Boolean, when: n => !screen(n) },
        { key: 'pivot', type: Vec2, min: 0, max: 1, step: 0.05, when: n => !screen(n) },
        { key: 'clampToScreen', label: 'Clamp to screen', type: Boolean, when: n => !screen(n) },
        { key: 'hideBehindCamera', label: 'Hide behind camera', type: Boolean, when: n => !screen(n) },
        { key: 'depthComposite', label: 'Hidden by the world', type: Boolean, when: n => !screen(n) },
        { key: 'focusWrap', label: 'Wrap focus', type: Boolean, when: screen },
        { key: 'respectSafeArea', label: 'Inside safe area', type: Boolean, when: screen },
    ] },
    // Its own card in the inspector: how it behaves opened as a screen (UI.screens.push).
    { title: 'Screen stack', when: screen, props: [
        { key: 'pausesGame', label: 'Pauses application', type: Boolean },
        { key: 'blocksGameInput', label: 'Blocks application input', type: Boolean },
        { key: 'freesCursor', label: 'Frees cursor', type: Boolean },
        { key: 'blocksBelow', label: 'Blocks below', type: Boolean },
        { key: 'closeOnCancel', label: 'Close on Cancel', type: Boolean },
        { key: 'initialFocus', label: 'Initial focus', type: NodeName },
    ] },
], { docs: DOCS, section: 'canvases' });

/** An element type's own fields, documented under its heading of Element types. */
function element<N extends UINode>(Class: abstract new (...args: any[]) => N, section: string, props: PropertyDeclaration<N>[]): void {
    declareProperties(Class, 'Element', [{ title: '', props }], { docs: DOCS, section });
}

element(UITextNode, 'text', [
    { key: 'text', type: String, multiline: true },
    { key: 'fontSize', label: 'Font size', type: Number, min: 1 },
    { key: 'fontFamily', label: 'Font family', type: String },
    { key: 'fontWeight', label: 'Weight', type: Number, min: 100, max: 900, step: 100, readout: v => v.toFixed(0) },
    { key: 'align', type: Choice(['left', 'center', 'right'], ['Left', 'Center', 'Right']) },
    { key: 'vAlign', label: 'Vertical', type: Choice(['top', 'middle', 'bottom'], ['Top', 'Middle', 'Bottom']) },
    { key: 'wrap', type: Boolean },
    { key: 'lineHeight', label: 'Line height', type: Number, min: 0, step: 0.1 },
    { key: 'letterSpacing', label: 'Letter spacing', type: Number, min: -0.5, max: 2, step: 0.05 },
    { key: 'textKey', label: 'Text key', type: String },
    { key: 'richText', label: 'Rich text', type: Boolean },
    { key: 'overflow', type: Choice(['visible', 'clip', 'ellipsis'], ['Visible', 'Clip', 'Ellipsis']) },
    { key: 'maxLines', label: 'Max lines', type: Integer, min: 0 },
    { key: 'shrinkToFit', label: 'Shrink to fit', type: Boolean },
    { key: 'minFontSize', label: 'Min font size', type: Number, min: 1, when: (n: UITextNode) => n.shrinkToFit },
    { key: 'announce', type: Boolean },
]);

element(UIImageNode, 'image', [
    { key: 'textureId', label: 'Texture', type: Texture, ...assetIdAccess('texture', 'textureId') },
    { key: 'fit', type: Choice(['fill', 'contain', 'cover', 'tile'], ['Fill', 'Contain', 'Cover', 'Tile']) },
    { key: 'uvRect', label: 'UV rect', type: Vec4, min: 0, max: 1, step: 0.01 },
    { key: 'slice', type: Vec4, min: 0, step: 1 },
]);

element(UIButtonNode, 'button', [
    { key: 'label', type: String },
    { key: 'disabled', type: Boolean },
    { key: 'hoverTint', label: 'Hover color', type: ColorAlpha },
    { key: 'pressedTint', label: 'Pressed color', type: ColorAlpha },
    { key: 'disabledTint', label: 'Disabled color', type: ColorAlpha },
]);

element(UIStackNode, 'column-and-row', [
    { key: 'direction', type: Choice(['column', 'row'], ['Column', 'Row']) },
    { key: 'gap', type: Number },
    { key: 'justify', type: Choice(['start', 'center', 'end', 'spaceBetween', 'spaceAround'], ['Start', 'Center', 'End', 'Space between', 'Space around']) },
    { key: 'align', type: Choice(['stretch', 'start', 'center', 'end'], ['Stretch', 'Start', 'Center', 'End']) },
    { key: 'reverse', type: Boolean },
    { key: 'wrap', type: Boolean },
]);

element(UISpacerNode, 'spacer', [
    { key: 'flex', type: Number, min: 0, step: 0.5 },
]);

element(UIGridNode, 'grid', [
    { key: 'columns', type: Integer, min: 0 },
    { key: 'cellSize', label: 'Cell size', type: Vec2, min: 1, step: 1 },
    { key: 'spacing', type: Vec2, min: 0, step: 1 },
]);

element(UIListNode, 'list', [
    { key: 'itemTemplate', label: 'Item template', type: String },
    { key: 'direction', type: Choice(['column', 'row'], ['Column', 'Row']) },
    { key: 'gap', type: Number, min: 0 },
    { key: 'vertical', label: 'Scroll down', type: Boolean },
    { key: 'horizontal', label: 'Scroll across', type: Boolean },
]);

element(UIScrollNode, 'scroll', [
    { key: 'vertical', label: 'Scroll down', type: Boolean },
    { key: 'horizontal', label: 'Scroll across', type: Boolean },
]);

element(UIProgressBarNode, 'progress', [
    { key: 'min', type: Number },
    { key: 'max', type: Number },
    { key: 'value', type: Number },
    { key: 'fillTint', label: 'Fill color', type: ColorAlpha },
    { key: 'direction', type: Choice(['ltr', 'rtl', 'btt', 'ttb'], ['Left to right', 'Right to left', 'Bottom to top', 'Top to bottom']) },
    { key: 'smoothing', type: Number, min: 0, step: 0.05 },
]);

element(UISliderNode, 'slider', [
    { key: 'min', type: Number },
    { key: 'max', type: Number },
    { key: 'step', type: Number, min: 0, step: 0.1 },
    { key: 'value', type: Number },
    { key: 'vertical', type: Boolean },
    { key: 'fillTint', label: 'Fill color', type: ColorAlpha },
    { key: 'handleTint', label: 'Handle color', type: ColorAlpha },
]);

element(UIToggleNode, 'toggle', [
    { key: 'label', type: String },
    { key: 'checked', type: Boolean },
    { key: 'onTint', label: 'On color', type: ColorAlpha },
    { key: 'offTint', label: 'Off color', type: ColorAlpha },
]);

element(UITextInputNode, 'text-input', [
    { key: 'value', type: String },
    { key: 'placeholder', type: String },
    { key: 'maxLength', label: 'Max length', type: Integer, min: 0 },
    { key: 'fontSize', label: 'Font size', type: Number, min: 1 },
    { key: 'password', type: Boolean },
    { key: 'readOnly', label: 'Read only', type: Boolean },
]);

element(UIKeyCaptureNode, 'key-capture', [
    { key: 'action', type: ActionName },
    { key: 'part', type: Choice(['', 'up', 'down', 'left', 'right', 'positive', 'negative', 'x', 'y'],
        ['Whole', 'Up', 'Down', 'Left', 'Right', 'Positive', 'Negative', 'X', 'Y']) },
    { key: 'device', type: Choice(['keyboard', 'gamepad'], ['Keyboard', 'Gamepad']) },
    { key: 'slot', type: Integer, min: 0 },
    { key: 'prompt', type: String },
    { key: 'fontSize', label: 'Font size', type: Number, min: 1 },
]);
