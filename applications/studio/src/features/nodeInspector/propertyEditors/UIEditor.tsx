import { useEffect, useState } from 'react';
import { UINode, UIRootNode, UIStackNode, UIGridNode, declarationOf } from 'cleo';
import { offsetsKeepingRect } from '../../../utils/uiWrap';
import Collapsable from '@cleo/app-kit/ui/Collapsable';
import { UI_ICONS, CanvasIcon } from '../../sceneInspector/uiIcons';
import { TransformIcon, AppearanceIcon, FocusIcon, ScreenStackIcon } from '../sectionIcons';
import { ACTIVE_TINT, DocScope } from '@cleo/app-kit/ui';
import { useEventBus } from '../../EventBusContext';
import { DeclaredSection } from '../../properties/DeclaredSections';
import { useCleoEngine } from '../../EngineContext';
import { uiAuthoring, useUIAuthoring } from '../../gameUi/uiAuthoring';
import type { UIForcedState } from '../../gameUi/uiSync';
import { SegmentedControl } from '@cleo/app-kit/ui';

/** The looks the inspector can force on an element while it is authored: what it shows, never what it saves. */
const LOOKS: { value: UIForcedState | 'none'; label: string }[] = [
    { value: 'none', label: 'Live' },
    { value: 'hover', label: 'Hover' },
    { value: 'pressed', label: 'Pressed' },
    { value: 'focused', label: 'Focused' },
    { value: 'disabled', label: 'Disabled' },
];

/** Preview state: a button shown hovered, pressed, focused or disabled in UI mode, to tune its colours. Never saved. */
function PreviewState({ node }: { node: UINode }) {
    const { editorMode, isPlayMode } = useCleoEngine();
    const authoring = useUIAuthoring();
    if (isPlayMode || editorMode !== 'ui') return null;
    const looks = node.nodeType === 'uiButton' ? LOOKS : LOOKS.filter(l => l.value === 'none' || l.value === 'focused');
    const value = authoring.forced.get(node.id) ?? 'none';
    return (
        <div className='flex items-center gap-2 px-1 pt-2' title='How it is shown in UI mode only: what the game shows is unchanged'>
            <span className='w-24 shrink-0 text-ui-sm text-muted'>Preview state</span>
            <SegmentedControl<UIForcedState | 'none'> size='sm' value={value} options={looks}
                onChange={v => uiAuthoring.setForced(node.id, v === 'none' ? null : v)} />
        </div>
    );
}

/**
 * The inspector for every UI element type: each type's own fields (its Element card, a root's Canvas), and the
 * Anchor & Rect and Appearance every element shares, all declared (src/properties/ui.ts). The anchors' grid of
 * presets is the card's own.
 */

/** Re-render this panel whenever the node changes, including from a script or an undo. */
function useNodeVersion(node: UINode): () => void {
    const eventEmitter = useEventBus();
    const [, setTick] = useState(0);
    const bump = () => setTick(t => t + 1);
    useEffect(() => {
        const onChanged = () => setTick(t => t + 1);
        eventEmitter.on('SCENE_CHANGED', onChanged);
        return () => { eventEmitter.off('SCENE_CHANGED', onChanged); };
    }, [eventEmitter]);
    return bump;
}

/** The nine pins plus the four stretch modes, as anchorMin/anchorMax pairs. */
const ANCHOR_PRESETS: { key: string, title: string, min: [number, number], max: [number, number] }[] = [
    { key: 'tl', title: 'Top left', min: [0, 0], max: [0, 0] },
    { key: 'tc', title: 'Top center', min: [0.5, 0], max: [0.5, 0] },
    { key: 'tr', title: 'Top right', min: [1, 0], max: [1, 0] },
    { key: 'sh-t', title: 'Stretch horizontally, top', min: [0, 0], max: [1, 0] },
    { key: 'ml', title: 'Middle left', min: [0, 0.5], max: [0, 0.5] },
    { key: 'mc', title: 'Center', min: [0.5, 0.5], max: [0.5, 0.5] },
    { key: 'mr', title: 'Middle right', min: [1, 0.5], max: [1, 0.5] },
    { key: 'sh-m', title: 'Stretch horizontally, middle', min: [0, 0.5], max: [1, 0.5] },
    { key: 'bl', title: 'Bottom left', min: [0, 1], max: [0, 1] },
    { key: 'bc', title: 'Bottom center', min: [0.5, 1], max: [0.5, 1] },
    { key: 'br', title: 'Bottom right', min: [1, 1], max: [1, 1] },
    { key: 'sh-b', title: 'Stretch horizontally, bottom', min: [0, 1], max: [1, 1] },
    { key: 'sv-l', title: 'Stretch vertically, left', min: [0, 0], max: [0, 1] },
    { key: 'sv-c', title: 'Stretch vertically, center', min: [0.5, 0], max: [0.5, 1] },
    { key: 'sv-r', title: 'Stretch vertically, right', min: [1, 0], max: [1, 1] },
    { key: 'fill', title: 'Stretch both', min: [0, 0], max: [1, 1] },
];

/** A tiny diagram of what each preset does, so the grid is readable without hovering every cell. */
function AnchorGlyph({ min, max }: { min: [number, number], max: [number, number] }) {
    const stretchX = min[0] !== max[0];
    const stretchY = min[1] !== max[1];
    const x = stretchX ? 3 : 3 + min[0] * 12;
    const y = stretchY ? 3 : 3 + min[1] * 12;
    const w = stretchX ? 12 : 3;
    const h = stretchY ? 12 : 3;
    return (
        <svg viewBox="0 0 18 18" width="18" height="18">
            <rect x="1" y="1" width="16" height="16" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.35" />
            <rect x={x} y={y} width={w} height={h} rx="0.8" fill="currentColor" />
        </svg>
    );
}

/**
 * Apply an anchor preset. The element stays where it is on screen (its offsets compensate, as Unity's presets do), unless
 * `move` puts it at the new anchors: stretched axes fill the parent, pinned ones sit on the anchor. `pivot` also sets
 * the pivot to the preset's point (the middle of a stretched axis).
 */
export function applyAnchorPreset(node: UINode, min: readonly [number, number], max: readonly [number, number],
    opts: { pivot: boolean; move: boolean }): void {
    const parent = node.parent instanceof UINode ? node.parent.rect : null;
    const rect = { x: node.rect.x, y: node.rect.y, width: node.rect.width, height: node.rect.height };
    const pivot: [number, number] = opts.pivot
        ? [min[0] === max[0] ? min[0] : 0.5, min[1] === max[1] ? min[1] : 0.5]
        : [...node.pivot] as [number, number];
    node.anchorMin = [...min] as [number, number];
    node.anchorMax = [...max] as [number, number];
    if (opts.pivot) node.pivot = pivot;
    if (opts.move) {
        const offMin: [number, number] = [0, 0], offMax: [number, number] = [0, 0];
        for (const a of [0, 1] as const) {
            const size = a === 0 ? rect.width : rect.height;
            // A stretched axis fills the parent; a pinned one puts the pivot on the anchor.
            if (min[a] !== max[a]) { offMin[a] = 0; offMax[a] = 0; }
            else { offMin[a] = -pivot[a] * size; offMax[a] = offMin[a] + size; }
        }
        node.offsetMin = offMin;
        node.offsetMax = offMax;
        return;
    }
    if (!parent) return;
    const kept = offsetsKeepingRect(rect, min, max, parent);
    node.offsetMin = kept.min;
    node.offsetMax = kept.max;
}

function AnchorPicker({ node, onChange }: { node: UINode, onChange: () => void }) {
    const [setPivot, setSetPivot] = useState(false);
    const [move, setMove] = useState(false);
    const active = ANCHOR_PRESETS.find(p =>
        p.min[0] === node.anchorMin[0] && p.min[1] === node.anchorMin[1] &&
        p.max[0] === node.anchorMax[0] && p.max[1] === node.anchorMax[1]);
    const toggle = (on: boolean) => `flex items-center justify-center h-6 w-6 rounded-md border transition-colors ${
        on ? `${ACTIVE_TINT} border-transparent` : 'bg-control/60 border-transparent text-muted hover:bg-control-hover hover:text-fg'}`;

    return (
        <div className='flex items-start gap-1 p-1'>
            <div className='grid flex-1 grid-cols-4 gap-1'>
                {ANCHOR_PRESETS.map(preset => (
                    <button
                        key={preset.key}
                        type='button'
                        title={`${preset.title}${move ? ', and move it there' : ', keeping it where it is'}${setPivot ? '; the pivot too' : ''} (Shift: the pivot too, Alt: move it there)`}
                        className={`flex items-center justify-center h-7 rounded-md border transition-colors ${
                            active?.key === preset.key
                                ? `${ACTIVE_TINT} border-transparent`
                                : 'bg-control/60 border-transparent text-muted hover:bg-control-hover hover:text-fg'}`}
                        onClick={e => {
                            applyAnchorPreset(node, preset.min, preset.max, { pivot: setPivot || e.shiftKey, move: move || e.altKey });
                            onChange();
                        }}>
                        <AnchorGlyph min={preset.min} max={preset.max} />
                    </button>
                ))}
            </div>
            <div className='flex flex-col gap-1'>
                <button type='button' className={toggle(setPivot)} aria-pressed={setPivot}
                    title='A preset also sets the pivot to its point (Shift does this once)' onClick={() => setSetPivot(v => !v)}>
                    <PivotGlyph />
                </button>
                <button type='button' className={toggle(move)} aria-pressed={move}
                    title='A preset also moves the element to its anchors (Alt does this once); off, it stays where it is'
                    onClick={() => setMove(v => !v)}>
                    <MoveToAnchorGlyph />
                </button>
            </div>
        </div>
    );
}

const PivotGlyph = () => (
    <svg viewBox='0 0 18 18' width='14' height='14' fill='none' stroke='currentColor' strokeWidth='1.4'>
        <rect x='2.5' y='2.5' width='13' height='13' rx='1.5' opacity='0.4' /><circle cx='9' cy='9' r='2.2' fill='currentColor' />
    </svg>
);
const MoveToAnchorGlyph = () => (
    <svg viewBox='0 0 18 18' width='14' height='14' fill='none' stroke='currentColor' strokeWidth='1.4' strokeLinecap='round'>
        <rect x='2.5' y='2.5' width='13' height='13' rx='1.5' opacity='0.4' /><path d='M12.5 12.5L6 6M6 9.5V6h3.5' />
    </svg>
);

/** How the element is sized: its own size, its content's (Hug), or the room it is given (Fill). */
type SizeMode = 'fixed' | 'hug' | 'fill';

function sizeModeOf(node: UINode): SizeMode {
    if (node.sizing === 'content') return 'hug';
    const inStack = node.parent instanceof UIStackNode;
    if (inStack ? node.grow > 0 : node.anchorMin[0] === 0 && node.anchorMax[0] === 1 && node.anchorMin[1] === 0 && node.anchorMax[1] === 1) return 'fill';
    return 'fixed';
}

/** Set how the element is sized. Fill grows it along a Column or Row and stretches it across; elsewhere it fills the parent. */
export function applySizeMode(node: UINode, mode: SizeMode): void {
    const inStack = node.parent instanceof UIStackNode;
    node.sizing = mode === 'hug' ? 'content' : 'fixed';
    if (inStack) {
        node.grow = mode === 'fill' ? 1 : 0;
        if (mode === 'fill') node.alignSelf = 'stretch';
        else if (node.alignSelf === 'stretch') node.alignSelf = 'auto';
        return;
    }
    if (mode === 'fill') node.stretch(0, 0, 0, 0);
}

function SizePicker({ node, onChange }: { node: UINode, onChange: () => void }) {
    const value = sizeModeOf(node);
    return (
        <div className='flex items-center gap-2 px-1 pb-1' title='Fixed: the size set below. Hug: the size of its content. Fill: the room it is given.'>
            <span className='w-24 shrink-0 text-ui-sm text-muted'>Size</span>
            <SegmentedControl<SizeMode> size='sm' value={value}
                options={[{ value: 'fixed', label: 'Fixed' }, { value: 'hug', label: 'Hug' }, { value: 'fill', label: 'Fill' }]}
                onChange={v => { applySizeMode(node, v); onChange(); }} />
        </div>
    );
}

export default function UIEditor({ node }: { node: UINode }) {
    const bump = useNodeVersion(node);

    // A root's rect comes from the viewport or its projection, so anchor/offset do not apply to it.
    const isRoot = node instanceof UIRootNode;
    const TypeIcon = UI_ICONS[node.nodeType] ?? CanvasIcon;

    // Each type's fields are documented under its own heading of the UI page (a panel has none of its own).
    const own = declarationOf(node);
    const payload = own && own.title !== 'Appearance' ? own : null;
    const payloadDoc = payload ? `${payload.docs}#${payload.docsSection}` : 'studio/ui#element-types';
    const focusable = node.nodeType === 'uiButton' || node.acceptsFocus;
    const body = <div className='w-full p-2'>
        {payload && <DeclaredSection node={node} title='' />}
        {focusable && <PreviewState node={node} />}
    </div>;
    // A panel has no fields of its own: its look is the Appearance card's, so it shows no empty Element card.
    const showPayload = isRoot || !!payload || focusable;

    // Documented on the UI page. The payload card is two literal titles rather than one chosen by type, so
    // each names its own docs entry.
    return (
        <DocScope page='studio/ui'>
            {isRoot
                ? <Collapsable title='Canvas' doc='studio/ui#canvases' icon={<TypeIcon />} persistKey='ui-payload'>{body}</Collapsable>
                : showPayload && <Collapsable title='Element' doc={payloadDoc} icon={<TypeIcon />} persistKey='ui-payload'>{body}</Collapsable>}

            {isRoot && node.space !== 'world' && (
                <Collapsable title='Screen stack' doc='studio/ui#screen-stack' icon={<ScreenStackIcon />} persistKey='ui-screen'>
                    <div className='w-full p-2'><DeclaredSection node={node} of={UIRootNode} title='Screen stack' bare /></div>
                </Collapsable>
            )}

            {!isRoot && (
                <Collapsable title='Anchor & Rect' doc='studio/ui#anchors-and-rectangles' icon={<TransformIcon />} persistKey='ui-rect'>
                    <div className='w-full p-2'>
                        <AnchorPicker node={node} onChange={bump} />
                        <SizePicker node={node} onChange={bump} />
                        <DeclaredSection node={node} of={UINode} title='Anchors and rectangles' bare />
                    </div>
                </Collapsable>
            )}

            {!isRoot && (node.parent instanceof UIStackNode || node.parent instanceof UIGridNode) && (
                <Collapsable title='Layout' doc='studio/ui#layout' icon={<TransformIcon />} persistKey='ui-layout'>
                    <div className='w-full p-2'><DeclaredSection node={node} of={UINode} title='Layout' bare /></div>
                </Collapsable>
            )}

            <Collapsable title='Appearance' icon={<AppearanceIcon />} persistKey='ui-appearance'>
                <div className='w-full p-2'><DeclaredSection node={node} of={UINode} title='' /></div>
            </Collapsable>

            {!isRoot && (
                <Collapsable title='Focus' doc='studio/ui#focus' icon={<FocusIcon />} persistKey='ui-focus'>
                    <div className='w-full p-2'><DeclaredSection node={node} of={UINode} title='Focus' bare /></div>
                </Collapsable>
            )}
        </DocScope>
    );
}
