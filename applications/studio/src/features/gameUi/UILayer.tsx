import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioManager, CleoEngine } from 'cleo';
import type { Scene, SceneChange, UINode } from 'cleo';
import { UIBinding, UIRegistry, syncUI, type UIEditorView } from './uiSync';
import { GAME_UI_FONT, isUI } from './uiTypes';
import { clearCompositeCaptures } from './uiComposite';
import { changeTouchesUI } from './uiChanges';

/**
 * The UI, rendered as DOM over the WebGL canvas.
 *
 * Shared verbatim between the Studio viewport and the published player, so it must take everything as
 * props and read no React context: the player bundle has no `EngineContext`, and
 * `vite.player.config.ts` forbids anything editor-only from being reachable from its entry.
 *
 * Structure comes from the scene's UI nodes; geometry and content are written imperatively once per frame
 * by {@link syncUI}.
 */

export interface UILayerProps {
    /**
     * The scene to render UI from. A function, not a `Scene`: `App.loadScene` replaces `engine.scene`
     * wholesale, so a captured reference would paint a scene that is no longer running.
     */
    getScene: () => Scene | null;
    /** Whether widgets accept input. False in Studio while authoring. */
    interactive: boolean;
    /**
     * Editor hook: called when an element is clicked while not interactive. Its presence is also what
     * makes every element clickable for selection. `mods` says whether Ctrl/Cmd (toggle) or Shift (add) was held.
     */
    onSelect?: (nodeId: string | null, mods?: UISelectMods) => void;
    /** Editor hook: ids that must be shown even when hidden — the selection and its ancestors. */
    forceVisibleIds?: ReadonlySet<string>;
    /** Editor hook: the currently selected node, outlined. */
    selectedId?: string | null;
    /**
     * Editor hook: preview the pointer while authoring. Interactive elements light up and press as in the application,
     * and a click neither selects nor presses: no handler runs.
     */
    preview?: boolean;
    /** Editor hook: what Studio hides, locks or forces while authoring (uiSync.ts). */
    editorView?: UIEditorView | null;
}

/** The modifier keys of a selecting click. */
export interface UISelectMods { toggle: boolean; add: boolean }

/** Base style every UI box starts from. Everything else is written by the sync pass. */
const BOX_STYLE: React.CSSProperties = {
    position: 'absolute',
    boxSizing: 'border-box',
    margin: 0,
    // Overwritten on the first sync; present so a fresh element cannot flash at the wrong size.
    left: 0, top: 0, width: 0, height: 0,
};

/** One UI node's element, plus its children. Registers itself in the binding registry for the sync pass. */
function UIElementView({ node, registry, onSelect, interactive, selectedId, forceVisibleIds, preview }: {
    node: UINode;
    registry: UIRegistry;
    onSelect?: (nodeId: string | null, mods?: UISelectMods) => void;
    interactive: boolean;
    selectedId?: string | null;
    forceVisibleIds?: ReadonlySet<string>;
    preview?: boolean;
}) {
    const boxRef = useRef<HTMLDivElement | null>(null);
    const labelRef = useRef<HTMLSpanElement | null>(null);
    const imageRef = useRef<HTMLImageElement | null>(null);
    const fillRef = useRef<HTMLDivElement | null>(null);
    const knobRef = useRef<HTMLDivElement | null>(null);
    const inputRef = useRef<HTMLInputElement | null>(null);
    const mediaRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
        if (!boxRef.current) return;
        const binding: UIBinding = {
            node,
            box: boxRef.current,
            label: labelRef.current,
            image: imageRef.current,
            fill: fillRef.current,
            knob: knobRef.current,
            input: inputRef.current,
            media: mediaRef.current,
            // -1 so the first sync always writes: the node's versions may be past 0 by the time React
            // commits.
            lastLayout: -1,
            lastRevision: -1,
        };
        registry.set(node.id, binding);
        return () => { registry.delete(node.id); };
    }, [node, registry]);

    const selected = selectedId === node.id;
    const forced = forceVisibleIds?.has(node.id) ?? false;

    // stopPropagation so the click lands on the innermost element, not every ancestor in turn.
    const handleClick = useCallback((e: React.MouseEvent) => {
        if (preview && !interactive) { e.stopPropagation(); e.preventDefault(); return; }
        if (onSelect && !interactive) {
            e.stopPropagation();
            e.preventDefault();
            onSelect(node.id, { toggle: e.ctrlKey || e.metaKey, add: e.shiftKey });
            return;
        }
        if (!interactive) return;
        if (isUI(node, 'uiButton')) { e.stopPropagation(); node.press(); }
        else if (isUI(node, 'uiToggle')) { e.stopPropagation(); node.toggle(); }
        else if (isUI(node, 'uiKeyCapture')) { e.stopPropagation(); node.activate(); }
    }, [node, onSelect, interactive, preview]);

    // Where the pointer is, for a button's hover and pressed colours: reported to the node, which owns the state.
    // While the application runs, and in Studio's preview of the pointer; otherwise a click selects. Enter and leave do
    // not bubble, so each element hears its own.
    const pointing = interactive || (!!preview && node.interactive);
    /** Its style's sound for a moment (the pointer reaching it, a press), in the application only. */
    const sound = useCallback((moment: 'hover' | 'press') => {
        if (!interactive || !node.interactive || (node as { disabled?: boolean }).disabled) return;
        const id = node.styleBehaviour.sounds[moment];
        if (id) AudioManager.Instance.playAt(id, null);
    }, [node, interactive]);
    const handlePointerEnter = useCallback(() => {
        if (pointing) { node.setPointerState(true, node.held); sound('hover'); }
    }, [node, pointing, sound]);
    const handlePointerLeave = useCallback(() => {
        if (pointing) node.setPointerState(false, false);
    }, [node, pointing]);
    const handlePointerUp = useCallback(() => {
        if (pointing) node.setPointerState(node.hovered, false);
    }, [node, pointing]);

    // A Scroll scrolls under the wheel while the application runs: the page's pixels into the Canvas's reference units.
    // An inner Scroll at its end lets the wheel on to the one round it.
    const handleWheel = useCallback((e: React.WheelEvent) => {
        if (!interactive || !(isUI(node, 'uiScroll') || isUI(node, 'uiList'))) return;
        let k = 1;
        for (let n: any = node.parent; n; n = n.parent) if (isUI(n, 'uiRoot')) { k = n.scaleFactor > 0 ? n.scaleFactor : 1; break; }
        const before = [...node.scroll];
        node.scrollBy(e.deltaX / k, e.deltaY / k);
        if (node.scroll[0] !== before[0] || node.scroll[1] !== before[1]) e.stopPropagation();
    }, [node, interactive]);

    // Pointer capture keeps a slider drag tracking when the cursor leaves the thin track.
    const handlePointerDown = useCallback((e: React.PointerEvent) => {
        // Held only on the innermost element the press landed in: pointerdown bubbles, and the panel a button
        // sits in is not being pressed.
        if (pointing && e.button === 0 && (e.target as Element).closest?.('[data-ui-id]') === e.currentTarget) {
            node.setPointerState(true, true);
            sound('press');
        }
        if (!interactive || !(isUI(node, 'uiSlider'))) return;
        e.stopPropagation();
        const el = e.currentTarget as HTMLElement;
        el.setPointerCapture(e.pointerId);
        const apply = (clientX: number, clientY: number) => {
            const box = el.getBoundingClientRect();
            const f = node.vertical
                ? 1 - (clientY - box.top) / Math.max(1, box.height)
                : (clientX - box.left) / Math.max(1, box.width);
            node.setValueFromFraction(f);
        };
        apply(e.clientX, e.clientY);
        const move = (ev: PointerEvent) => apply(ev.clientX, ev.clientY);
        const up = (ev: PointerEvent) => {
            el.releasePointerCapture(ev.pointerId);
            el.removeEventListener('pointermove', move);
            el.removeEventListener('pointerup', up);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
    }, [node, interactive, pointing, sound]);

    const editorOutline: React.CSSProperties = selected
        ? { outline: '1px solid #fff', outlineOffset: 0 }
        : forced
            ? { outline: '1px dashed rgba(255,255,255,0.6)', outlineOffset: 0 }
            : {};

    // The sync pass writes `display: none` from the node's own flag, so a forced-visible override has to
    // win here in the inline style.
    const forceStyle: React.CSSProperties = forced && !node.visible
        ? { display: 'block', opacity: 0.4 }
        : {};

    const children = node.uiChildren.map(child => (
        <UIElementView key={child.id} node={child} registry={registry} onSelect={onSelect}
            interactive={interactive} selectedId={selectedId} forceVisibleIds={forceVisibleIds} preview={preview} />
    ));

    const common = {
        ref: boxRef,
        'data-ui-id': node.id,
        style: { ...BOX_STYLE, ...editorOutline, ...forceStyle },
        onClick: handleClick,
        onPointerDown: handlePointerDown,
        onPointerUp: handlePointerUp,
        onPointerEnter: handlePointerEnter,
        onPointerLeave: handlePointerLeave,
        onWheel: handleWheel,
    } as any;

    if (isUI(node, 'uiImage'))
        return <div {...common}><img ref={imageRef} alt='' draggable={false} />{children}</div>;

    if (isUI(node, 'uiVideo'))
        return <div {...common}><div ref={mediaRef} />{children}</div>;

    if (isUI(node, 'uiText') || isUI(node, 'uiButton') || isUI(node, 'uiKeyCapture'))
        return <div {...common}><span ref={labelRef} />{children}</div>;

    if (isUI(node, 'uiToggle'))
        return <div {...common}><div ref={knobRef} /><span ref={labelRef} />{children}</div>;

    if (isUI(node, 'uiSlider'))
        return <div {...common}><div ref={fillRef} /><div ref={knobRef} />{children}</div>;

    if (isUI(node, 'uiTextInput'))
        return (
            <div {...common}>
                <input
                    ref={inputRef}
                    // Out of the page's Tab order: the focus model moves Tab through the menu instead.
                    tabIndex={-1}
                    onChange={e => interactive && node.setValueFromInput(e.target.value)}
                    onFocus={() => { if (interactive) node.setEditing(true); }}
                    onBlur={() => { if (interactive) node.setEditing(false); }}
                    onKeyDown={e => {
                        if (!interactive) return;
                        // Enter commits; in a navigated menu it also hands the keys back, so the arrows move on.
                        if (e.key === 'Enter') { node.submit(); if (node.focused) node.setEditing(false); }
                        else if (e.key === 'Escape') node.setEditing(false);
                    }}
                    // The engine owns the value; React must not also control it, or the caret jumps.
                    defaultValue={node.value}
                />
                {children}
            </div>
        );

    if (isUI(node, 'uiProgressBar'))
        return <div {...common}><div ref={fillRef} />{children}</div>;

    return <div {...common}>{children}</div>;
}

/**
 * A number per scene, for keys and effect dependencies that must change when the scene does. Not the scene:
 * React keeps a render's hook dependencies, its effect closures and its previous fiber (the alternate) after
 * the render, so a Scene held in any of them outlives a `App.loadScene` — and with it every mesh array of
 * the scene that was left. A WeakMap holds no scene.
 */
const sceneSerials = new WeakMap<Scene, number>();
let nextSceneSerial = 1;
function sceneSerial(scene: Scene | null | undefined): number {
    if (!scene) return 0;
    let serial = sceneSerials.get(scene);
    if (serial === undefined) { serial = nextSceneSerial++; sceneSerials.set(scene, serial); }
    return serial;
}

/**
 * The scene's top-level UI roots. A screen root nested in other UI is rendered by its parent's subtree walk;
 * a world root is always rendered here, wherever it sits in the tree.
 */
function topLevelRoots(scene: Scene | null): UINode[] {
    if (!scene) return [];
    return Array.from(scene.uiRoots).filter(root => root.isTopLevelRoot);
}

/**
 * The per-frame sync, registered after mount so it runs after the engine's own rAF has solved this frame's
 * layout. A hook of its own, not inline in UILayer: the loop's closure lives as long as the layer does, and
 * V8 gives every closure made in one call the same scope — inline, it kept whatever scene UILayer's FIRST
 * render saw for the rest of the session.
 */
function useSyncLoop(registry: UIRegistry, interactive: boolean, editorPick: boolean, view: React.MutableRefObject<UIEditorView | null>): void {
    useEffect(() => {
        let raf = 0;
        let forceNext = true;
        const tick = () => {
            syncUI(registry, interactive, forceNext, editorPick, view.current);
            forceNext = false;
            raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(raf);
            // The application's layer going (Play stopping): the world panels it drew into the frame go with it.
            if (interactive) clearCompositeCaptures();
        };
    }, [registry, interactive, editorPick, view]);
}

export default function UILayer({ getScene, interactive, onSelect, forceVisibleIds, selectedId, preview, editorView = null }: UILayerProps) {
    const registry = useMemo<UIRegistry>(() => new Map(), []);
    // Editor picking: clicks select instead of activating, and every element becomes hit-testable. Not while the pointer
    // is previewed: then only what the application would hear is hit.
    const editorPick = !!onSelect && !interactive && !preview;
    const viewRef = useRef<UIEditorView | null>(editorView);
    viewRef.current = editorView;
    // Bumped to force React to rebuild the element tree; the actual tree is read from the scene.
    const [structureTick, setStructureTick] = useState(0);

    // Read afresh every render and held by nothing React keeps: no closure here may name the scene or its
    // roots (see sceneSerial). The roots are computed per render rather than memoized, since a memo keeps
    // its dependencies — the scene — and the scan is a handful of nodes.
    const serial = sceneSerial(getScene());
    const roots = topLevelRoots(getScene());
    const rootsKey = roots.map(root => root.id).join('|');
    // The serial this render drew, for the change filter below: a number, so the listener holds no scene.
    const renderedSerial = useRef(serial);
    renderedSerial.current = serial;

    // Structure only, and only what reaches the UI (uiChanges.ts): a transform or component change, or a
    // projectile spawned in Play, must not re-render here, or the imperative sync is pointless.
    useEffect(() => {
        // One re-render per frame at most, however many nodes a frame adds or removes.
        let frame = 0;
        const onChanged = (e?: SceneChange) => {
            if (!changeTouchesUI(e, renderedSerial.current, sceneSerial)) return;
            if (frame) return;
            frame = requestAnimationFrame(() => { frame = 0; setStructureTick(t => t + 1); });
        };
        CleoEngine.eventEmitter.on('SCENE_CHANGED', onChanged);
        return () => { cancelAnimationFrame(frame); CleoEngine.eventEmitter.off('SCENE_CHANGED', onChanged); };
    }, []);

    useSyncLoop(registry, interactive, editorPick, viewRef);

    // A structural change produces elements with no styles; force one full write immediately. So does a change of what
    // Studio hides, locks or forces.
    useEffect(() => { syncUI(registry, interactive, true, editorPick, viewRef.current); },
        [structureTick, registry, interactive, editorPick, serial, rootsKey, editorView?.version, preview]);

    // Tab and Shift+Tab inside a navigated menu move its focus, and stay in it: the page's own Tab order would leave
    // the application for whatever else the page holds.
    const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
        if (!interactive || e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
        const id = (e.target as Element).closest?.('[data-ui-id]')?.getAttribute('data-ui-id');
        const node = id ? registry.get(id)?.node : undefined;
        if (!node?.focused) return;
        e.preventDefault();
        node.moveFocus(e.shiftKey ? 'previous' : 'next');
    }, [interactive, registry]);

    return (
        <div
            data-cleo-overlay
            data-cleo-ui-layer
            onKeyDown={handleKeyDown}
            style={{
                position: 'absolute', inset: 0, overflow: 'hidden',
                // The text every element inherits, set here so it is the same wherever the layer is mounted.
                fontFamily: GAME_UI_FONT.family, fontSize: `${GAME_UI_FONT.size}px`, lineHeight: GAME_UI_FONT.lineHeight,
                // Click-through always: in Studio the elements take their own clicks, and empty space reaches the
                // viewport, whose camera moves there and whose click clears the selection.
                pointerEvents: 'none',
            }}
        >
            {/* Keyed by scene too: a new scene's root with an old one's id must mount afresh, not update the old
                element, whose previous fiber would keep the old node (and its scene) a render longer. */}
            {roots.map(root => (
                <UIElementView key={`${serial}:${root.id}`} node={root} registry={registry} onSelect={onSelect}
                    interactive={interactive} selectedId={selectedId} forceVisibleIds={forceVisibleIds} preview={preview} />
            ))}
        </div>
    );
}
