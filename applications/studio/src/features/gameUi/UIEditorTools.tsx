import { useCallback, useEffect, useRef, useState } from 'react';
import { Node, UINode, UIRootNode } from 'cleo';
import { beginAltGuard, endAltGuard, isSnap } from '@cleo/app-kit/gizmo/gizmoKeys';
import { useCleoEngine } from '../EngineContext';
import { copyLockApplies, isLockedInCopy } from '../../utils/copyEditing';
import { actionTargets, subscribePanelSelection } from '../sceneInspector/panelSelection';
import { GRIPS, resizable, solveUIDrag, type Grip, type UIDrag } from './uiDragSolve';
import { guidesOf, measureBetween, touchedGuides, unionBox, type Box, type Measure } from './uiSelectionOps';
import { UI_ELEMENT_SELECTOR } from './uiPick';

/**
 * Direct manipulation of the selected UI elements: drag to move, eight grips to resize one, and a box round several
 * that moves them together. The arithmetic is in uiDragSolve.ts and uiSelectionOps.ts. Alt snaps edges and centres to
 * the parent's and to the siblings', drawing the guides it lands on, as Alt snaps the 3D gizmo; a plain drag is free.
 * Holding Alt without a drag measures: the gaps from the selection to the element under the cursor, or to its parent.
 * A drag is bracketed by GIZMO_DRAG_START and GIZMO_DRAG_END, so it undoes in one step however long it pauses.
 */

const GRIP_SIZE = 8;

/** The root that owns this element's coordinate space, and therefore its scale. */
export function rootOf(node: Node): UIRootNode | null {
    for (let n: Node | null = node; n; n = n.parent) if (n instanceof UIRootNode) return n as UIRootNode;
    return null;
}

const boxOf = (r: { x: number; y: number; width: number; height: number }): Box => ({ x: r.x, y: r.y, width: r.width, height: r.height });

interface Drag extends UIDrag {
    lastX: number;
    lastY: number;
    /** Every element the drag moves, with its offsets at the start (one for a grip drag). */
    moved: { node: UINode; min: [number, number]; max: [number, number] }[];
    /** Reference units to the tools' pixels, on each axis: x = ox + rx * k. */
    ox: number;
    oy: number;
    k: number;
    /** The guides' extent on screen, for drawing them across the root. */
    extent: Box;
}

export default function UIEditorTools({ viewScale = 1 }: { viewScale?: number }) {
    const { editorScene, eventEmitter, selectedNode, editorMode, editingTemplate } = useCleoEngine();
    const [, setTick] = useState(0);
    const dragRef = useRef<Drag | null>(null);
    const [guides, setGuides] = useState<{ x: number[]; y: number[]; extent: Box } | null>(null);
    const [measure, setMeasure] = useState<{ lines: Measure[]; k: number } | null>(null);

    // The selection set changes without a SELECT_NODE when the primary stays.
    useEffect(() => subscribePanelSelection(() => setTick(t => t + 1)), []);

    const movable = (n: Node | null | undefined): n is UINode =>
        n instanceof UINode && !(n instanceof UIRootNode)
        && !(copyLockApplies(editorMode, editingTemplate) && isLockedInCopy(n));
    // Roots are excluded: a screen root is the viewport, a world root keeps the ordinary 3D gizmo. So is the inside of a
    // placed template copy, which is its template's to change (the inspector shows it read-only). An element under
    // another selected one moves with it.
    const picked = actionTargets(selectedNode).map(id => editorScene?.getNodeById(id)).filter(movable);
    const targets = picked.filter(n => !picked.some(o => o !== n && n.isDescendantOf(o)));
    const primary = targets.find(t => t.id === selectedNode) ?? targets[targets.length - 1] ?? null;
    const single = targets.length === 1 ? targets[0] : null;
    // Grips only on an element they can resize: one fitting its content takes its size from it.
    const sized = single && resizable(single) ? single : null;
    const targetKey = targets.map(t => t.id).join('|');

    // The handles read `screenRect`, which the layout pass rewrites every frame.
    useEffect(() => {
        if (!targets.length) return;
        let raf = 0;
        let lastKey = '';
        const tick = () => {
            // Re-render only when a rect actually moved: an unconditional setState here re-renders every frame.
            const key = targets.map(t => { const r = t.screenRect; return `${r.x},${r.y},${r.width},${r.height}`; }).join(';');
            if (key !== lastKey) { lastKey = key; setTick(t => t + 1); }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetKey]);

    const onPointerDown = useCallback((e: React.PointerEvent, grip: Grip | null) => {
        if (!primary || !targets.length) return;
        e.stopPropagation();
        e.preventDefault();

        const root = rootOf(primary);
        const rootScale = root && root.scaleFactor > 0 ? root.scaleFactor : 1;
        // Screen pixels per reference unit: the root's scale, times the frame's on screen.
        const scale = rootScale * viewScale;
        const parent = primary.parent instanceof UINode ? primary.parent : null;
        const pr = parent ? parent.rect : root ? root.rect : { x: 0, y: 0, width: 0, height: 0 };
        // One element is resized by its grips; several move as one box, the union of their rects. The guides are the
        // parent's edges and centre and those of the siblings that do not move.
        if (grip && !sized) grip = null;
        const moving = grip && single ? [single] : targets;
        const box = unionBox(moving.map(t => boxOf(t.rect)))!;
        const still = (parent ? parent.uiChildren : []).filter(c => !moving.includes(c) && c.resolvedVisible);
        const lines = guidesOf([boxOf(pr), ...still.map(c => boxOf(c.rect))]);
        const k = rootScale;
        const sr = primary.screenRect;
        const rr = root ? root.screenRect : sr;

        dragRef.current = {
            grip: grip && single ? grip : null,
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            // A grip drag solves the element's own offsets; a body drag solves a move, applied to each element.
            offsetMin: grip && single ? [...single.offsetMin] as [number, number] : [0, 0],
            offsetMax: grip && single ? [...single.offsetMax] as [number, number] : [0, 0],
            scale,
            guidesX: lines.x,
            guidesY: lines.y,
            rectX: box.x,
            rectY: box.y,
            rectW: box.width,
            rectH: box.height,
            moved: moving.map(node => ({ node, min: [...node.offsetMin] as [number, number], max: [...node.offsetMax] as [number, number] })),
            ox: sr.x - primary.rect.x * k,
            oy: sr.y - primary.rect.y * k,
            k,
            extent: boxOf(rr),
        };

        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        // Alt is the snap key, so keep it from handing the keyboard to the browser's menu on Windows.
        beginAltGuard();
        setMeasure(null);
        // The drag's start: HistoryContext keeps the edit open until the end, whatever pauses it.
        eventEmitter.emit('GIZMO_DRAG_START', { axis: grip?.key ?? 'move', nodeId: primary.id });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetKey, primary, single, sized, eventEmitter, viewScale]);

    /** Apply the drag for the pointer at (x, y), snapping while Alt is held, and show what it snapped to. */
    const apply = useCallback((x: number, y: number, snap: boolean) => {
        const drag = dragRef.current;
        if (!drag) return;
        drag.lastX = x;
        drag.lastY = y;
        const { offsetMin, offsetMax } = solveUIDrag(drag, x, y, snap);
        if (drag.grip) {
            const node = drag.moved[0].node;
            node.offsetMin = offsetMin;
            node.offsetMax = offsetMax;
        } else {
            for (const m of drag.moved) {
                m.node.offsetMin = [m.min[0] + offsetMin[0], m.min[1] + offsetMin[1]];
                m.node.offsetMax = [m.max[0] + offsetMin[0], m.max[1] + offsetMin[1]];
            }
        }
        if (!snap) { setGuides(null); return; }
        // Where the moved box is now, in reference units, and the guides its edges and centre sit on.
        const dx0 = drag.grip ? 0 : offsetMin[0], dy0 = drag.grip ? 0 : offsetMin[1];
        const moved: Box = drag.grip
            ? {
                x: drag.rectX + (offsetMin[0] - drag.offsetMin[0]), y: drag.rectY + (offsetMin[1] - drag.offsetMin[1]),
                width: drag.rectW + (offsetMax[0] - drag.offsetMax[0]) - (offsetMin[0] - drag.offsetMin[0]),
                height: drag.rectH + (offsetMax[1] - drag.offsetMax[1]) - (offsetMin[1] - drag.offsetMin[1]),
            }
            : { x: drag.rectX + dx0, y: drag.rectY + dy0, width: drag.rectW, height: drag.rectH };
        const hit = touchedGuides(moved, { x: drag.guidesX, y: drag.guidesY });
        setGuides({ x: hit.x.map(g => drag.ox + g * drag.k), y: hit.y.map(g => drag.oy + g * drag.k), extent: drag.extent });
    }, []);

    const onPointerMove = useCallback((e: React.PointerEvent) => {
        if (!dragRef.current) return;
        e.stopPropagation();
        apply(e.clientX, e.clientY, isSnap(e));
    }, [apply]);

    /** End a drag: once, whether the pointer came up, was cancelled, or the tools went away mid-drag. */
    const finish = useCallback(() => {
        const drag = dragRef.current;
        if (!drag) return;
        dragRef.current = null;
        setGuides(null);
        endAltGuard();
        // HistoryContext brackets a drag on this event, so the whole drag undoes in one step.
        eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: drag.moved[0]?.node.id ?? null });
    }, [eventEmitter]);

    const onPointerUp = useCallback((e: React.PointerEvent) => {
        if (!dragRef.current) return;
        try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already gone */ }
        finish();
    }, [finish]);

    // Pressing or letting go of Alt mid-drag snaps or frees the element where the pointer is, as on the 3D gizmo. With
    // no drag, Alt held measures from the selection to what the pointer is over.
    const pointer = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => {
        const measureAt = (alt: boolean) => {
            const p = pointer.current;
            if (!alt || !primary || dragRef.current || !p) { setMeasure(null); return; }
            const hit = document.elementFromPoint(p.x, p.y)?.closest(UI_ELEMENT_SELECTOR)?.getAttribute('data-ui-id');
            const over = hit ? editorScene?.getNodeById(hit) : null;
            const other = over instanceof UINode && over !== primary && !primary.isDescendantOf(over) ? over
                : primary.parent instanceof UINode ? primary.parent : null;
            if (!other) { setMeasure(null); return; }
            const root = rootOf(primary);
            const k = (root && root.scaleFactor > 0 ? root.scaleFactor : 1);
            setMeasure({ lines: measureBetween(boxOf(primary.screenRect), boxOf(other.screenRect)), k });
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== 'Alt') return;
            const drag = dragRef.current;
            if (drag) apply(drag.lastX, drag.lastY, isSnap(e));
            else measureAt(e.type === 'keydown');
        };
        const onMove = (e: PointerEvent) => {
            pointer.current = { x: e.clientX, y: e.clientY };
            if (e.altKey && !dragRef.current) measureAt(true);
            else if (!e.altKey) setMeasure(m => m ? null : m);
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKey);
        window.addEventListener('pointermove', onMove);
        return () => {
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('keyup', onKey);
            window.removeEventListener('pointermove', onMove);
        };
    }, [apply, primary, editorScene]);

    // Unmounted mid-drag (the mode changed, the node went away): the drag still ends, or the history would wait on it.
    useEffect(() => () => finish(), [finish]);

    if (!targets.length) return null;

    const line = 1 / viewScale;
    const gripSize = GRIP_SIZE / viewScale;
    const half = gripSize / 2;
    const group = single ? null : unionBox(targets.map(t => boxOf(t.screenRect)));
    const frame = single ? boxOf(single.screenRect) : group!;

    return (
        <div data-cleo-overlay className='absolute inset-0 pointer-events-none'>
            {/* Each selected element of a group, outlined; the box round them all is what moves. */}
            {!single && targets.map(t => {
                const r = t.screenRect;
                return <div key={t.id} className='absolute outline outline-node-ui/70'
                    style={{ left: r.x, top: r.y, width: r.width, height: r.height, outlineWidth: line }} />;
            })}
            <div
                className='absolute outline outline-node-ui'
                style={{
                    left: frame.x, top: frame.y, width: frame.width, height: frame.height, outlineWidth: line,
                    outlineStyle: single ? 'solid' : 'dashed',
                    // Only the frame is hittable, so a click on empty space reaches the UI layer below.
                    pointerEvents: 'auto',
                    cursor: 'move',
                }}
                onPointerDown={e => onPointerDown(e, null)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
            />
            {sized && GRIPS.map(grip => {
                const rect = sized.screenRect;
                const gx = grip.x === 'min' ? rect.x : grip.x === 'max' ? rect.x + rect.width : rect.x + rect.width / 2;
                const gy = grip.y === 'min' ? rect.y : grip.y === 'max' ? rect.y + rect.height : rect.y + rect.height / 2;
                return (
                    <div
                        key={grip.key}
                        className='absolute rounded-[1px] border border-fg bg-node-ui'
                        style={{
                            left: gx - half, top: gy - half, width: gripSize, height: gripSize, borderWidth: line,
                            pointerEvents: 'auto', cursor: grip.cursor,
                        }}
                        onPointerDown={e => onPointerDown(e, grip)}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerUp}
                    />
                );
            })}
            {/* The guides an Alt drag landed on, across the root. */}
            {guides && guides.x.map(x => <div key={`gx${x}`} data-ui-guide className='absolute bg-accent'
                style={{ left: x - line / 2, top: guides.extent.y, width: line, height: guides.extent.height }} />)}
            {guides && guides.y.map(y => <div key={`gy${y}`} data-ui-guide className='absolute bg-accent'
                style={{ top: y - line / 2, left: guides.extent.x, height: line, width: guides.extent.width }} />)}
            {/* Alt held: the gaps to what the pointer is over, in the UI's reference pixels. */}
            {measure && measure.lines.map((m, i) => {
                const horizontal = m.y1 === m.y2;
                return (
                    <div key={`m${i}`} data-ui-measure>
                        <div className='absolute bg-warning'
                            style={horizontal
                                ? { left: Math.min(m.x1, m.x2), top: m.y1 - line / 2, width: Math.abs(m.x2 - m.x1), height: line }
                                : { left: m.x1 - line / 2, top: Math.min(m.y1, m.y2), width: line, height: Math.abs(m.y2 - m.y1) }} />
                        <div className='absolute rounded-sm bg-warning px-1 text-ui-2xs text-bg tabular-nums whitespace-nowrap'
                            style={{ left: (m.x1 + m.x2) / 2, top: (m.y1 + m.y2) / 2, transform: `translate(-50%, -50%) scale(${line})` }}>
                            {Math.round(m.length / measure.k)}
                        </div>
                    </div>
                );
            })}
        </div>
    );
}
