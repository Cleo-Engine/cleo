import { useEffect, useMemo, useRef, useState } from 'react';
import { Node, UINode, isUINodeType } from 'cleo';
import { useCleoEngine } from '../EngineContext';
import UILayer from './UILayer';
import UIEditorTools from './UIEditorTools';
import { useDebugVisibility } from '../DebugVisibilityContext';
import { usePaneView } from '../viewportPanes/paneView';
import { DRAG_OVER_EVENTS, DRAG_PASS_THROUGH_CSS, nextDragOver } from './uiEditorDrag';

/**
 * Studio's wrapper around the shared {@link UILayer}. Everything editor-only must stay here, so the
 * layer the published player renders carries no selection state or authoring affordances. It adds two
 * behaviours: clicks select instead of activating (every element hit-testable), and a selected element is
 * shown even when hidden, along with its ancestors.
 */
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
    // `Game.loadScene` both swap the scene out from under us.
    const getScene = useMemo(() => () => instance?.scene ?? null, [instance]);

    const authoring = !isPlayMode;

    // In a template tab only the template's own nodes are picked: a widget template lays out on a preview Canvas of the
    // tab's, which is not part of it, so a click on the Canvas's empty area deselects as a click on nothing does.
    const onSelect = useMemo(
        () => (id: string | null) => {
            if (id && editingTemplate && !inSubtree(editorScene?.getNodeById(id), templateRootId)) id = null;
            eventEmitter.emit('SELECT_NODE', id);
        },
        [eventEmitter, editingTemplate, editorScene, templateRootId]);

    // The overlay's box must be measured here, not taken from the canvas: the UI's container is the
    // viewport panel, while `currentViewport` is the render-scaled internal size.
    useEffect(() => {
        const el = viewportRef.current;
        if (!el || !instance) return;
        const push = () => {
            const rect = el.getBoundingClientRect();
            // Written to whichever scene is live, so Play does not lay out against a stale viewport.
            instance.scene?.setUIViewport(rect.width, rect.height, window.devicePixelRatio || 1);
        };
        push();
        const observer = new ResizeObserver(push);
        observer.observe(el);
        return () => observer.disconnect();
    }, [instance, isPlayMode]);

    // Authoring affordances are `ui` mode only; other modes still render the UI, but inert.
    const picking = authoring && editorMode === 'ui';

    // While something is dragged over the page, the elements let the pointer through, so a drop over the HUD lands
    // on the viewport underneath and is placed by its handlers.
    const [dragOver, setDragOver] = useState(false);
    useEffect(() => {
        if (!picking) return;
        const on = (e: Event) => setDragOver(was => nextDragOver(was, e.type));
        for (const type of DRAG_OVER_EVENTS) window.addEventListener(type, on, true);
        return () => { for (const type of DRAG_OVER_EVENTS) window.removeEventListener(type, on, true); setDragOver(false); };
    }, [picking]);
    // Shown always in UI mode and in Play; elsewhere while authoring, only when the eye menu's Game UI
    // switch is on (off by default, so a HUD does not cover the scene being edited). The overlay box stays
    // mounted either way, so the UI viewport keeps being measured.
    const showUi = isPlayMode || editorMode === 'ui' || visibility.gameUi.editor;

    // In a split viewport the game UI lays out over the editing pane, the view its camera draws: the box
    // measured above is then the pane's, which is what `setUIViewport` must be told.
    const panes = usePaneView();
    const pane = panes.active ? panes.boxes[panes.focused] : undefined;
    const paneStyle = pane
        ? { left: pane.left, top: pane.top, width: pane.width, height: pane.height, right: 'auto', bottom: 'auto' }
        : undefined;

    return (
        <div ref={viewportRef} data-ui-editor-layer className='absolute inset-0 pointer-events-none' style={paneStyle}>
            {picking && dragOver && <style>{DRAG_PASS_THROUGH_CSS}</style>}
            {showUi && <UILayer
                getScene={getScene}
                interactive={isPlayMode}
                onSelect={picking ? onSelect : undefined}
                forceVisibleIds={picking ? forceVisibleIds : undefined}
                selectedId={picking ? selectedNode : null}
            />}
            {/* Above the layer, so a grip wins the pointer over the element underneath it. */}
            {picking && <UIEditorTools />}
        </div>
    );
}
