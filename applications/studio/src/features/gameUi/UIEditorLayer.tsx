import { useEffect, useMemo, useRef, useState } from 'react';
import { Node, UINode, isUINodeType, setUISafeArea } from 'cleo';
import { useCleoEngine } from '../EngineContext';
import UILayer from './UILayer';
import UIEditorTools from './UIEditorTools';
import { useDebugVisibility } from '../DebugVisibilityContext';
import { usePaneView } from '../viewportPanes/paneView';
import { DRAG_OVER_EVENTS, DRAG_PASS_THROUGH_CSS, nextDragOver } from './uiEditorDrag';
import { useEditorPrefs } from '../options/editorPrefs';
import { framePreset, hasSafeArea, placeFrame, safeRect, zoomViewAt, type UIFramePreset } from './uiFrame';
import { setDrawnFrameScale, uiFrameStore, useUIFrameView } from './uiFrameStore';
import UIFrameToolbar from './UIFrameToolbar';
import { uiAuthoring, useUIAuthoring } from './uiAuthoring';
import type { UIEditorView } from './uiSync';
import type { UISelectMods } from './UILayer';
import { actionTargets, clickedSelection, selectSet } from '../sceneInspector/panelSelection';
import { isLocked } from '../../utils/nodeLock';
import UIPickList from './UIPickList';
import UIBreadcrumb from './UIBreadcrumb';

/**
 * Studio's wrapper around the shared {@link UILayer}. Everything editor-only must stay here, so the
 * layer the published player renders carries no selection state or authoring affordances. It adds two
 * behaviours: clicks select instead of activating (every element hit-testable), and a selected element is
 * shown even when hidden, along with its ancestors.
 */
/** The frame's safe area: shaded outside, dashed at its edge. Drawn under the grips, never hit. */
function SafeAreaOverlay({ frame, scale }: { frame: UIFramePreset; scale: number }) {
    const r = safeRect(frame);
    const line = 1 / Math.max(scale, 1e-3);
    return (
        <div data-ui-safe-area className='absolute inset-0 pointer-events-none overflow-hidden'>
            <div className='absolute' style={{
                left: r.x, top: r.y, width: r.width, height: r.height,
                outline: `${line}px dashed rgb(var(--warning) / 0.8)`,
                boxShadow: '0 0 0 100000px rgb(var(--warning) / 0.08)',
            }} />
        </div>
    );
}

/** Moves whenever the authoring view is rebuilt, so the layer re-writes what it shows. */
let editorViewVersion = 0;

/** Whether `node` is the node `rootId` or under it. */
function inSubtree(node: Node | null | undefined, rootId: string | null): boolean {
    for (let n = node ?? null; n; n = n.parent) if (n.id === rootId) return true;
    return false;
}

export default function UIEditorLayer() {
    const { instance, editorScene, eventEmitter, isPlayMode, editorMode, selectedNode, editingTemplate, templateRootId } = useCleoEngine();
    const { visibility } = useDebugVisibility();
    const viewportRef = useRef<HTMLDivElement | null>(null);

    /**
     * The selected UI node plus every UI ancestor. The chain is required: the DOM is nested, so a hidden
     * ancestor's `display: none` hides the selected descendant whatever is written on the descendant.
     */
    const forceVisibleIds = useMemo(() => {
        const ids = new Set<string>();
        if (isPlayMode || !selectedNode || !editorScene) return ids;
        const node = editorScene.getNodeById(selectedNode);
        if (!node || !isUINodeType(node.nodeType)) return ids;
        for (let n: Node | null = node; n && isUINodeType(n.nodeType); n = n.parent) ids.add(n.id);
        return ids;
    }, [selectedNode, editorScene, isPlayMode]);

    // Must read the engine's current scene through a function, not `editorScene`: entering Play and
    // `App.loadScene` both swap the scene out from under us.
    const getScene = useMemo(() => () => instance?.scene ?? null, [instance]);

    const authoring = !isPlayMode;

    // In a template tab only the template's own nodes are picked: a widget template lays out on a preview Canvas of the
    // tab's, which is not part of it, so a click on the Canvas's empty area deselects as a click on nothing does.
    // Ctrl/Cmd toggles the element in or out of the selection and Shift adds it, as in the 3D view and the Scene panel.
    const onSelect = useMemo(
        () => (id: string | null, mods?: UISelectMods) => {
            if (id && editingTemplate && !inSubtree(editorScene?.getNodeById(id), templateRootId)) id = null;
            if (id && (mods?.toggle || mods?.add)) {
                const next = clickedSelection(actionTargets(selectedNode), id, mods.toggle ? 'toggle' : 'add');
                selectSet(eventEmitter, next.ids, next.primary);
                return;
            }
            eventEmitter.emit('SELECT_NODE', id);
        },
        [eventEmitter, editingTemplate, editorScene, templateRootId, selectedNode]);

    // Authoring affordances are `ui` mode only; other modes still render the UI, but inert.
    const picking = authoring && editorMode === 'ui';

    // What Studio hides, forces and previews while authoring (uiAuthoring.ts), and what is locked against picking (the
    // node's Lock in viewport, on it or above it). A new document starts clean.
    const authoringState = useUIAuthoring();
    useEffect(() => { uiAuthoring.reset(); }, [editorScene]);
    const [lockTick, setLockTick] = useState(0);
    useEffect(() => {
        let frame = 0;
        const onChanged = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; setLockTick(t => t + 1); }); };
        eventEmitter.on('SCENE_CHANGED', onChanged);
        return () => { cancelAnimationFrame(frame); eventEmitter.off('SCENE_CHANGED', onChanged); };
    }, [eventEmitter]);
    const locked = useMemo(() => {
        const ids = new Set<string>();
        if (!picking || !editorScene) return ids;
        for (const node of editorScene.uiNodes) if (isLocked(node)) ids.add(node.id);
        return ids;
    }, [picking, editorScene, lockTick]);
    const lockKey = [...locked].join('|');
    const editorView = useMemo<UIEditorView | null>(() => picking ? {
        hidden: authoringState.hidden, locked, forced: authoringState.forced, preview: authoringState.preview,
        version: ++editorViewVersion,
    } : null, [picking, authoringState, lockKey]);
    const previewing = picking && authoringState.preview;

    // UI mode's device frame: the UI is laid out for that screen, drawn scaled into the panel. Never in Play, which
    // lays out for the application's own view, and never outside UI mode, where the UI shows as the application would
    // over the scene.
    const prefs = useEditorPrefs();
    const frame: UIFramePreset | null = picking ? framePreset(prefs.uiFrame) : null;
    const view = useUIFrameView();
    const [panel, setPanel] = useState({ width: 0, height: 0 });

    // The overlay's box must be measured here, not taken from the canvas: the UI's container is the
    // viewport panel, while `currentViewport` is the render-scaled internal size.
    useEffect(() => {
        const el = viewportRef.current;
        if (!el || !instance) return;
        const push = () => {
            const rect = el.getBoundingClientRect();
            setPanel(was => was.width === rect.width && was.height === rect.height ? was : { width: rect.width, height: rect.height });
            // Written to whichever scene is live, so Play does not lay out against a stale viewport. With a frame, the
            // UI is laid out for the frame's screen instead of the panel.
            if (frame) instance.scene?.setUIViewport(frame.width, frame.height, frame.dpr);
            else instance.scene?.setUIViewport(rect.width, rect.height, window.devicePixelRatio || 1);
        };
        push();
        const observer = new ResizeObserver(push);
        observer.observe(el);
        return () => observer.disconnect();
    }, [instance, isPlayMode, frame]);

    // The frame's safe area is the screen's while it is authored for it, so a Canvas inside the safe area shows where
    // it would sit; anywhere else (Play in the viewport, no frame) the viewport has none.
    useEffect(() => {
        const s = frame?.safe ?? [0, 0, 0, 0];
        setUISafeArea(s[0], s[1], s[2], s[3]);
        return () => setUISafeArea(0, 0, 0, 0);
    }, [frame]);

    const placement = frame && panel.width > 0 ? placeFrame(panel.width, panel.height, frame, view) : null;
    useEffect(() => { setDrawnFrameScale(placement?.scale ?? 1); }, [placement?.scale]);

    // Ctrl+wheel zooms the frame about the cursor, and the middle button drags it, while the pointer is over the
    // panel. Captured on the window, ahead of the viewport's camera, which would otherwise dolly and pan the scene.
    useEffect(() => {
        const el = viewportRef.current;
        if (!frame || !el) return;
        const inside = (e: MouseEvent) => {
            const r = el.getBoundingClientRect();
            return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom ? r : null;
        };
        const onWheel = (e: WheelEvent) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            const r = inside(e);
            if (!r) return;
            e.preventDefault();
            e.stopPropagation();
            const factor = Math.exp(-e.deltaY * 0.0015);
            uiFrameStore.set(zoomViewAt(r.width, r.height, frame, uiFrameStore.getSnapshot(), factor, e.clientX - r.left, e.clientY - r.top));
        };
        let panFrom: { x: number; y: number; panX: number; panY: number } | null = null;
        const onDown = (e: PointerEvent) => {
            if (e.button !== 1 || !inside(e)) return;
            e.preventDefault();
            e.stopPropagation();
            const v = uiFrameStore.getSnapshot();
            panFrom = { x: e.clientX, y: e.clientY, panX: v.panX, panY: v.panY };
        };
        const onMove = (e: PointerEvent) => {
            if (!panFrom) return;
            e.stopPropagation();
            uiFrameStore.set({ ...uiFrameStore.getSnapshot(), panX: panFrom.panX + e.clientX - panFrom.x, panY: panFrom.panY + e.clientY - panFrom.y });
        };
        const onUp = (e: PointerEvent) => { if (panFrom && e.button === 1) { panFrom = null; e.stopPropagation(); } };
        window.addEventListener('wheel', onWheel, { capture: true, passive: false });
        window.addEventListener('pointerdown', onDown, true);
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        return () => {
            window.removeEventListener('wheel', onWheel, { capture: true } as EventListenerOptions);
            window.removeEventListener('pointerdown', onDown, true);
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
        };
    }, [frame]);

    // While something is dragged over the page, the elements let the pointer through, so a drop over the HUD lands
    // on the viewport underneath and is placed by its handlers.
    const [dragOver, setDragOver] = useState(false);
    useEffect(() => {
        if (!picking) return;
        const on = (e: Event) => setDragOver(was => nextDragOver(was, e.type));
        for (const type of DRAG_OVER_EVENTS) window.addEventListener(type, on, true);
        return () => { for (const type of DRAG_OVER_EVENTS) window.removeEventListener(type, on, true); setDragOver(false); };
    }, [picking]);
    // Shown always in UI mode and in Play; elsewhere while authoring, only when the eye menu's UI
    // switch is on (off by default, so a HUD does not cover the scene being edited). The overlay box stays
    // mounted either way, so the UI viewport keeps being measured.
    const showUi = isPlayMode || editorMode === 'ui' || visibility.gameUi.editor;

    // In a split viewport the UI lays out over the editing pane, the view its camera draws: the box
    // measured above is then the pane's, which is what `setUIViewport` must be told.
    const panes = usePaneView();
    const pane = panes.active ? panes.boxes[panes.focused] : undefined;
    const paneStyle = pane
        ? { left: pane.left, top: pane.top, width: pane.width, height: pane.height, right: 'auto', bottom: 'auto' }
        : undefined;

    const layer = showUi && <UILayer
        getScene={getScene}
        interactive={isPlayMode}
        onSelect={picking && !previewing ? onSelect : undefined}
        forceVisibleIds={picking ? forceVisibleIds : undefined}
        selectedId={picking && !previewing ? selectedNode : null}
        preview={previewing}
        editorView={editorView}
    />;
    // Above the layer, so a grip wins the pointer over the element underneath it. None while the pointer is previewed.
    const tools = picking && !previewing && <UIEditorTools viewScale={placement?.scale ?? 1} />;

    return (
        <div ref={viewportRef} data-ui-editor-layer className='absolute inset-0 pointer-events-none' style={paneStyle}>
            {picking && dragOver && <style>{DRAG_PASS_THROUGH_CSS}</style>}
            {frame && placement ? (
                <div
                    data-ui-frame={frame.id}
                    className='absolute pointer-events-none outline outline-1 outline-border'
                    style={{
                        left: placement.left, top: placement.top, width: frame.width, height: frame.height,
                        transform: `scale(${placement.scale})`, transformOrigin: '0 0',
                        // What lies outside the screen is dimmed: the scene shows through, the frame's edge is plain.
                        boxShadow: '0 0 0 100000px rgb(var(--scrim) / 0.45)',
                    }}
                >
                    {layer}
                    {prefs.uiSafeArea && hasSafeArea(frame) && <SafeAreaOverlay frame={frame} scale={placement.scale} />}
                    {tools}
                </div>
            ) : <>{layer}{tools}</>}
            {picking && <UIFrameToolbar frame={frame} />}
            {picking && <UIBreadcrumb />}
            {picking && !previewing && <UIPickList layerRef={viewportRef} onPick={id => onSelect(id)} />}
        </div>
    );
}
