import { useCallback, useEffect, useRef, useState } from 'react';
import { Node, UINode, UIRootNode } from 'cleo';
import { beginAltGuard, endAltGuard, isSnap } from '@cleo/app-kit/gizmo/gizmoKeys';
import { useCleoEngine } from '../EngineContext';
import { copyLockApplies, isLockedInCopy } from '../../utils/copyEditing';
import { GRIPS, solveUIDrag, type Grip, type UIDrag } from './uiDragSolve';

/**
 * Direct manipulation for the selected UI element: drag to move, eight grips to resize. The arithmetic is in
 * uiDragSolve.ts. Alt snaps edges to the parent's edges and centre, as Alt snaps the 3D gizmo; a plain drag is free.
 * A drag is bracketed by GIZMO_DRAG_START and GIZMO_DRAG_END, so it undoes in one step however long it pauses.
 */

const GRIP_SIZE = 8;

/** The root that owns this element's coordinate space, and therefore its scale. */
function rootOf(node: UINode): UIRootNode | null {
    for (let n: Node | null = node; n; n = n.parent) if (n instanceof UIRootNode) return n as UIRootNode;
    return null;
}

export default function UIEditorTools() {
    const { editorScene, eventEmitter, selectedNode, editorMode, editingTemplate } = useCleoEngine();
    const [, setTick] = useState(0);
    // The drag, plus where the pointer last was, so pressing or letting go of Alt mid-drag re-solves in place.
    const dragRef = useRef<(UIDrag & { lastX: number; lastY: number }) | null>(null);

    const node = selectedNode ? editorScene?.getNodeById(selectedNode) : null;
    // Roots are excluded: a screen root is the viewport, a world root keeps the ordinary 3D gizmo. So is the inside
    // of a placed template copy, which is its template's to change (the inspector shows it read-only).
    const target = node instanceof UINode && !(node instanceof UIRootNode)
        && !(copyLockApplies(editorMode, editingTemplate) && isLockedInCopy(node)) ? node : null;

    // The handles read `screenRect`, which the layout pass rewrites every frame.
    useEffect(() => {
        if (!target) return;
        let raf = 0;
        let lastKey = '';
        const tick = () => {
            // Re-render only when the rect actually moved: an unconditional setState here re-renders
            // every frame for the whole session.
            const r = target.screenRect;
            const key = `${r.x},${r.y},${r.width},${r.height}`;
            if (key !== lastKey) { lastKey = key; setTick(t => t + 1); }
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [target]);

    const onPointerDown = useCallback((e: React.PointerEvent, grip: Grip | null) => {
        if (!target) return;
        e.stopPropagation();
        e.preventDefault();

        const root = rootOf(target);
        const scale = root && root.scaleFactor > 0 ? root.scaleFactor : 1;
        const parent = target.parent instanceof UINode ? target.parent : null;
        const pr = parent ? parent.rect : root ? root.rect : { x: 0, y: 0, width: 0, height: 0 };

        dragRef.current = {
            grip,
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            offsetMin: [...target.offsetMin] as [number, number],
            offsetMax: [...target.offsetMax] as [number, number],
            scale,
            // Guides live in the same absolute reference space as the rects.
            guidesX: [pr.x, pr.x + pr.width / 2, pr.x + pr.width],
            guidesY: [pr.y, pr.y + pr.height / 2, pr.y + pr.height],
            rectX: target.rect.x,
            rectY: target.rect.y,
            rectW: target.rect.width,
            rectH: target.rect.height,
        };

        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        // Alt is the snap key, so keep it from handing the keyboard to the browser's menu on Windows.
        beginAltGuard();
        // The drag's start: HistoryContext keeps the edit open until the end, whatever pauses it.
        eventEmitter.emit('GIZMO_DRAG_START', { axis: grip?.key ?? 'move', nodeId: target.id });
    }, [target, eventEmitter]);

    /** Apply the drag for the pointer at (x, y), snapping while Alt is held. */
    const apply = useCallback((x: number, y: number, snap: boolean) => {
        const drag = dragRef.current;
        if (!drag || !target) return;
        drag.lastX = x;
        drag.lastY = y;
        const { offsetMin, offsetMax } = solveUIDrag(drag, x, y, snap);
        target.offsetMin = offsetMin;
        target.offsetMax = offsetMax;
    }, [target]);

    const onPointerMove = useCallback((e: React.PointerEvent) => {
        if (!dragRef.current || !target) return;
        e.stopPropagation();
        apply(e.clientX, e.clientY, isSnap(e));
    }, [target, apply]);

    /** End a drag: once, whether the pointer came up, was cancelled, or the tools went away mid-drag. */
    const finish = useCallback(() => {
        if (!dragRef.current) return;
        dragRef.current = null;
        endAltGuard();
        // HistoryContext brackets a drag on this event, so the whole drag undoes in one step.
        eventEmitter.emit('GIZMO_DRAG_END', { axis: null, nodeId: target?.id ?? null });
    }, [eventEmitter, target]);

    const onPointerUp = useCallback((e: React.PointerEvent) => {
        if (!dragRef.current) return;
        try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch { /* already gone */ }
        finish();
    }, [finish]);

    // Pressing or letting go of Alt mid-drag snaps or frees the element where the pointer is, as on the 3D gizmo.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const drag = dragRef.current;
            if (!drag || e.key !== 'Alt') return;
            apply(drag.lastX, drag.lastY, isSnap(e));
        };
        window.addEventListener('keydown', onKey);
        window.addEventListener('keyup', onKey);
        return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKey); };
    }, [apply]);

    // Unmounted mid-drag (the mode changed, the node went away): the drag still ends, or the history would wait on it.
    useEffect(() => () => finish(), [finish]);

    if (!target) return null;

    const rect = target.screenRect;
    const half = GRIP_SIZE / 2;

    return (
        <div data-cleo-overlay className='absolute inset-0 pointer-events-none'>
            <div
                className='absolute outline outline-1 outline-node-ui'
                style={{
                    left: rect.x, top: rect.y, width: rect.width, height: rect.height,
                    // Only the frame is hittable, so a click on empty space reaches the UI layer below.
                    pointerEvents: 'auto',
                    cursor: 'move',
                }}
                onPointerDown={e => onPointerDown(e, null)}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
            />
            {GRIPS.map(grip => {
                const gx = grip.x === 'min' ? rect.x : grip.x === 'max' ? rect.x + rect.width : rect.x + rect.width / 2;
                const gy = grip.y === 'min' ? rect.y : grip.y === 'max' ? rect.y + rect.height : rect.y + rect.height / 2;
                return (
                    <div
                        key={grip.key}
                        className='absolute rounded-[1px] border border-fg bg-node-ui'
                        style={{
                            left: gx - half, top: gy - half, width: GRIP_SIZE, height: GRIP_SIZE,
                            pointerEvents: 'auto', cursor: grip.cursor,
                        }}
                        onPointerDown={e => onPointerDown(e, grip)}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onPointerCancel={onPointerUp}
                    />
                );
            })}
        </div>
    );
}
