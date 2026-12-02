import React, { useCallback, useEffect, useRef, useState } from "react";
import { useEngineViewport } from '@cleo/app-kit/engine/useEngineViewport';
import { useCleoEngine } from "./EngineContext";
import { Raycaster, Node, Vec, Logger, SequenceNode, ModelNode, LandscapeNode, allTerrainFoliageRules, foliageRuleKey } from "cleo";
import FoliageRulePopover, { type PlantTarget } from "./terrainMaterials/FoliageRulePopover";
import { stackMaterials } from "../utils/terrainAccess";
import { pickedByIcon } from "../utils/viewportPick";
import TransformGizmo from "./gizmo/TransformGizmo";
import CollisionGizmo from "./gizmo/CollisionGizmo";
import CollisionShapeMenu from "./gizmo/CollisionShapeMenu";
import BoxVolumeGizmo from "./gizmo/BoxVolumeGizmo";
import WaterGizmo from "./gizmo/WaterGizmo";
import { useCollisionShapeSelection } from "./gizmo/collisionSelection";
import SocketPreviews from "./sockets/SocketPreviews";
import SocketGizmo from "./sockets/SocketGizmo";
import PoseGizmo from "./rig/PoseGizmo";
import RagdollPreview from './rig/RagdollPreview';
import ReactionBench from './rig/reactions/ReactionBench';
import useGizmoShortcuts from "./gizmo/useGizmoShortcuts";
import type { TransformPatch } from "@cleo/app-kit/gizmo/gizmoDrag";
import { GizmoModeControls } from "@cleo/app-kit/gizmo/GizmoModeControls";
import LandscapeBrush from "./landscape/LandscapeBrush";
import ClothBrush from "./models/ClothBrush";
import ClothWeightOverlay from "./models/ClothWeightOverlay";
import LandscapeToolbar from "./landscape/LandscapeToolbar";
import TilemapBrush from "./tilemap/TilemapBrush";
import TilemapInspector from "./tilemap/TilemapInspector";
import DebugOverlay from "./logger/DebugOverlay";
import AnimationSkeletonTool from "./animation/AnimationSkeletonTool";
import AnimationPlayer from "./animation/AnimationPlayer";
import DebugVisibilityMenu from "./DebugVisibilityMenu";
import PlayFullscreenButton, { canPlayFullscreen } from "./PlayFullscreenButton";
import PreviewShapeSwitch from './PreviewShapeSwitch';
import DebugSkeletonOverlay from "./DebugSkeletonOverlay";
import DebugAnimationOverlay from "./DebugAnimationOverlay";
import { useStateMachine } from "./animation/StateMachineContext";
import { SegmentedControl, Select, useContextMenu } from "@cleo/app-kit/ui";
import { useSceneNodeActions } from "./sceneInspector/useSceneNodeActions";
import { setPanelSelection } from "./sceneInspector/panelSelection";
import { instantiateTemplate, templateInstanceRootOf, isWithinTemplateInstance } from "../utils/templates";
import { placeAt, placeModelAsset, materialDropTarget, applyDroppedMaterial, setSceneSky } from "./viewportPlacement";
import type { MaterialAsset } from "../utils/materials";
import { SOURCE_ASSET_MIME, decodeSourceDrag } from "./assetSources/dragPayload";
import { useSourceIngest, type IngestResult } from "./assetSources/useSourceIngest";
import { PLACE_SOURCE_ASSET, type SourceDragPayload } from "./assetSources/dragPayload";
import { toast } from "@cleo/app-kit/feedback/toastStore";
import { NEW_NODE_MIME, addItemTo, findAddItem } from "./sceneInspector/addCatalog";
import { captureViewport, releaseViewport } from "@cleo/app-kit/utils/pointerCapture";
import { GizmoMode, GizmoSpace, MODE_RENDERS_VIEWPORT, EditorMode } from "./EngineContext";
import { useSelection } from "./SelectionContext";
import { usePlayback } from "./PlaybackContext";
import { viewRectOf } from "@cleo/app-kit/engine/viewRect";
import { useViewportPanes } from "./viewportPanes/useViewportPanes";
import { PaneFrames, PaneLayoutSelect } from "./viewportPanes/ViewportPanes";
import { panesAllowed } from "./viewportPanes/paneState";

const GIZMO_HIDDEN_MODES: EditorMode[] = ['landscape', 'tilemap', 'options', 'material', 'terrainMaterial', 'particleSystem'];

export default function EngineViewport() {
    const { instance, editorScene, eventEmitter, editorMode, viewDimension, setViewDimension, isSceneReady,
            templateRootId, modelEditTargetId, templates, models, materials, animations, scripts,
            animationFieldTargetId, adoptRigController, inspectedScene, sequences, linkSequenceToNode,
            mainScene, openSceneId, activeTabId, linkMaterialToNode } = useCleoEngine();
    // An asset-source card dropped here is downloaded and imported first (features/assetSources), then placed.
    const ensureSourceAsset = useSourceIngest();
    // What a drop reads after its download: the state as it is then, not as it was when the drop began.
    const liveRef = useRef({ editorScene, editorMode, activeTabId, isPlayMode: false, models, materials, animations });
    const { selectedNode, isGizmoDragging, gizmoMode, setGizmoMode, gizmoSpace, setGizmoSpace } = useSelection();
    const { isPlayMode, isSimulating } = usePlayback();
    const { graphView, setGraphView } = useStateMachine();
    liveRef.current = { editorScene, editorMode, activeTabId, isPlayMode, models, materials, animations };

    // The animation state machine's graph covers the canvas, so viewport chrome (gizmo modes, 2D/3D,
    // the eye menu) has nothing to act on. The AI graphs need no equivalent: they live in their own
    // tab, whose mode is already MODE_RENDERS_VIEWPORT: false.
    const hideForGraph = editorMode === 'stateMachine' && graphView;
    // Viewport chrome only means something over a render: modes that replace the canvas with their own
    // full-panel editor (script, tileset) get none of it, and neither does the loading splash.
    const overRender = MODE_RENDERS_VIEWPORT[editorMode] && isSceneReady && !hideForGraph;
    // Modes whose viewport is a brush surface or a settings preview rather than a scene to arrange.
    const gizmoIrrelevant = GIZMO_HIDDEN_MODES.includes(editorMode);
    const showGizmoTools = overRender && !isPlayMode && !gizmoIrrelevant;
    // The gizmo itself is absent from two further modes, where the viewport picks something that is not a
    // transform: the UI editor drags DOM boxes, and animation mode picks joints (AnimationSkeletonTool).
    const showGizmo = overRender && !gizmoIrrelevant && editorMode !== 'ui'
      && editorMode !== 'stateMachine' && editorMode !== 'animation';
    // Keyed to the toolbar, not the gizmo: the letters must not fire where the buttons are not shown.
    useGizmoShortcuts(showGizmoTools);
    // Collision shapes are edited in place in the scene and template tabs (CollisionGizmo). While one of
    // the selected node's shapes is picked, the move/rotate gizmo is the SHAPE's, so the node's own steps
    // aside — but never on a read-only template instance, whose transform stays editable and whose
    // shapes are not.
    const collisionShapes = showGizmo && (editorMode === 'scene' || editorMode === 'template');
    const collisionSelection = useCollisionShapeSelection(eventEmitter);
    const selectedNodeObject = selectedNode && editorScene ? editorScene.getNodeById(selectedNode) : null;
    const editingShape = collisionShapes && !isPlayMode && !!collisionSelection && collisionSelection.nodeId === selectedNode
        && !(editorMode === 'scene' && isWithinTemplateInstance(selectedNodeObject));
    const viewportRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [dragStartPos, setDragStartPos] = useState<{ x: number; y: number } | null>(null);
    const wasDraggingRef = useRef(false);
    // The right-click menu on a node in the view: the Scene panel's (useSceneNodeActions).
    const nodeActions = useSceneNodeActions();
    const viewportMenu = useContextMenu('Node');
    // Landscape mode's right-click on a plant (FoliageRulePopover).
    const [plantTarget, setPlantTarget] = useState<PlantTarget | null>(null);
    const closePlant = useCallback(() => setPlantTarget(null), []);
    const openNodeMenuRef = useRef<(event: MouseEvent, id: string) => void>(() => {});
    openNodeMenuRef.current = (event, id) => viewportMenu.open(event, nodeActions.nodeEntries([id]));
    const isGizmoDraggingRef = useRef(false);
    const justFinishedGizmoDragRef = useRef(false);
    // The floating control is a VIEW toggle: it swaps the camera rig and nothing else. The scene's
    // authored dimension is edited in its own settings panel.
    const dimension = viewDimension;
 
    // Canvas hosting and resize-tracking are the app-kit's, shared with every app that embeds the engine.
    useEngineViewport(viewportRef, instance);

    // The split viewport (features/viewportPanes): an editing pane and preview panes over the open scene, in
    // the scene tab's scene mode, viewed in 3D, outside Play. The pane pointed at becomes the editing pane
    // before any handler below sees the event, so they all work through it as they always have.
    const panes = useViewportPanes({
        instance, viewportRef, mainScene, sceneKey: openSceneId, eventEmitter,
        allowed: panesAllowed({ editorMode, isPlayMode, viewDimension, isSceneReady }),
    });

    // Where the pointer is over the view, for the viewport icons crowded on one spot: their "+n" badge fans out
    // while the pointer is on it (Renderer.setEditorIconPointer), and folds back once it leaves.
    useEffect(() => {
        const viewport = viewportRef.current;
        if (!viewport || !instance) return;
        const leave = () => instance.renderer?.setEditorIconPointer(null);
        const move = (event: MouseEvent) => {
            const camera = instance.scene?.activeCamera?.camera;
            const rect = viewRectOf(instance, viewport);
            if (!camera || !rect) { leave(); return; }
            // The crowd glides open only while Studio's Animations switch is on (`<html data-cleo-motion>`).
            instance.renderer?.setEditorIconMotion(document.documentElement.dataset.cleoMotion !== 'off');
            instance.renderer?.setEditorIconPointer(camera, event.clientX - rect.left, event.clientY - rect.top);
        };
        viewport.addEventListener('mousemove', move);
        viewport.addEventListener('mouseleave', leave);
        return () => {
            viewport.removeEventListener('mousemove', move);
            viewport.removeEventListener('mouseleave', leave);
            leave();
        };
    }, [instance]);

    useEffect(() => {
        if (!viewportRef.current || !instance) return;

        // Clicks on floating viewport overlays (e.g. the 2D/3D control) bubble to these div-level
        // listeners; ignore them so they don't deselect nodes or start a drag.
        const inOverlay = (t: EventTarget | null) => !!(t as HTMLElement | null)?.closest?.('[data-cleo-overlay]');

        /**
         * The landscape or tilemap under a ray, or null — the click-selection fallback for the two node
         * types the generic raycaster skips. A tilemap only counts when the cell under the cursor holds a
         * tile: its plane is infinite, so any plane hit would make deselecting impossible in a 2D scene.
         */
        const pickGroundNode = (ray: { origin: Vec.vec3; direction: Vec.vec3 }): Node | null => {
            let best: Node | null = null;
            let bestDistance = Infinity;

            for (const landscape of Array.from(inspectedScene.landscapes) as any[]) {
                if (!landscape.visible) continue;
                const point = landscape.terrain?.raycast(ray.origin, ray.direction);
                if (!point) continue;
                const distance = Vec.vec3.distance(ray.origin as Vec.vec3, point);
                if (distance < bestDistance) { bestDistance = distance; best = landscape; }
            }

            for (const node of Array.from(inspectedScene.tilemaps) as any[]) {
                if (!node.visible) continue;
                const dz = ray.direction[2];
                if (Math.abs(dz) < 1e-6) continue;
                const t = (node.worldPosition[2] - ray.origin[2]) / dz;
                if (t <= 0 || t >= bestDistance) continue;
                const x = ray.origin[0] + ray.direction[0] * t;
                const y = ray.origin[1] + ray.direction[1] * t;
                node.tilemap.setOrigin(node.worldPosition);
                const [col, row] = node.tilemap.worldToCell(x, y);
                const painted = node.tilemap.layers.some((_: unknown, i: number) =>
                    node.tilemap.getTile(i, col, row) !== null);
                if (painted) { bestDistance = t; best = node; }
            }

            return best;
        };

        /**
         * The node a click at the pointer selects, null for empty space, undefined when there is no camera to
         * pick through. In scene mode a placed template instance behaves as one object: a hit on any of its
         * children is its root.
         */
        const pickAt = (event: MouseEvent): Node | null | undefined => {
            if (!instance.scene || !instance.scene.activeCamera) return undefined;
            // The view the active camera draws into: the editing pane of a split viewport.
            const rect = viewRectOf(instance, viewportRef.current)!;
            const camera = instance.scene.activeCamera.camera;
            const x = event.clientX - rect.left, y = event.clientY - rect.top;
            // In scene mode a placed template instance behaves as one object: a hit on any of its children is its root.
            const asPicked = (node: Node) => (editorMode === 'scene' ? (templateInstanceRootOf(node) ?? node) : node);
            // A viewport icon first: icons draw over the scene, so the one under the pointer is what was clicked. It is
            // how a volume, the sky, a light or a sound is picked (utils/viewportPick.ts). A crowd's "+n" badge picks
            // nothing and keeps the selection: it fans out under the pointer, and its icons are clicked then.
            const icon = instance.renderer.editorIconAt(x, y, camera);
            if (icon) return icon.owner ? asPicked(icon.owner) : undefined;
            const ray = Raycaster.screenToRay(x, y, rect.width, rect.height, camera);
            // Exclude gizmo nodes so a stray ray can never select the transform gizmo itself (the gizmo has its
            // own grab raycast in PositionGizmo), and the nodes picked only through their icons.
            const allNodes = Array.from(inspectedScene.nodes).filter(n => !(n as any).isGizmo && !pickedByIcon(n));
            const hits = Raycaster.raycast(ray, allNodes);
            if (hits.length > 0) return asPicked(hits[0].node);
            // Nothing ordinary was hit. Terrain and tilemaps are deliberately skipped by Raycaster.raycast (a
            // terrain has its own analytic picker; a tilemap's box spans everything it has ever painted), so they
            // get their own pass here.
            return pickGroundNode(ray);
        };

        /**
         * The plant under the pointer on any visible landscape (Terrain.pickFoliage, as the renderer draws it), and
         * the library landscape material its rule comes from; its popup opens there. Nothing when no plant is hit.
         */
        const openPlantAt = (event: MouseEvent) => {
            const cam = instance.scene?.activeCamera?.camera;
            if (!cam) return;
            const rect = viewRectOf(instance, viewportRef.current)!;
            const ray = Raycaster.screenToRay(event.clientX - rect.left, event.clientY - rect.top, rect.width, rect.height, cam);
            const sceneFoliageDistance = instance.renderer?.foliageCullDistance ?? 0;
            let best: { node: LandscapeNode; layerKey: string; distance: number } | null = null;
            for (const node of Array.from(editorScene.landscapes) as LandscapeNode[]) {
                if (!node.visible || !node.terrain) continue;
                const hit = node.terrain.pickFoliage(ray.origin, ray.direction, { sceneFoliageDistance });
                if (hit && (!best || hit.distance < best.distance)) best = { node, layerKey: hit.layer.key, distance: hit.distance };
            }
            if (!best) return;
            const owner = stackMaterials(best.node.terrain).find(e =>
                allTerrainFoliageRules(e.material).some(r => foliageRuleKey(r) === best!.layerKey));
            if (!owner) { toast.info("This plant's rule is no longer in its landscape material."); return; }
            setPlantTarget({ at: { x: event.clientX, y: event.clientY }, landscapeId: best.node.id, layerKey: best.layerKey, terrainMaterialId: owner.materialId });
        };

        /**
         * A right-click that did not drag (a right-drag pans): the node under the pointer is selected, as a click
         * would, and its menu opens (the Scene panel's, useSceneNodeActions). Windows sends `contextmenu` after
         * the button comes up, so a pan has set `wasDraggingRef` by then.
         */
        const handleContextMenu = (event: MouseEvent) => {
            event.preventDefault();
            if (inOverlay(event.target)) return;
            if (wasDraggingRef.current) { wasDraggingRef.current = false; setIsDragging(false); return; }
            if (isPlayMode && !isSimulating) return;
            // Landscape mode: a right-click on a plant opens its rule's quick popup (FoliageRulePopover).
            if (editorMode === 'landscape') { openPlantAt(event); return; }
            if (editorMode !== 'scene' && editorMode !== 'template') return;
            try {
                const picked = pickAt(event);
                if (!picked) return;
                eventEmitter.emit('SELECT_NODE', picked.id);
                setPanelSelection([picked.id]);
                openNodeMenuRef.current(event, picked.id);
            } catch (error) {
                console.error('Error during the viewport menu:', error);
            }
        };

        // Any button starts a potential drag: left orbits the camera, right pans, and both should end up
        // captured (see handleMouseMove).
        const handleMouseDown = (event: MouseEvent) => {
            if (inOverlay(event.target)) return;
            const rect = viewportRef.current!.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            setDragStartPos({ x, y });
            setIsDragging(false);
            wasDraggingRef.current = false;
        };

        const handleMouseMove = (event: MouseEvent) => {
            // The ref as well as the state: `isGizmoDragging` only arrives on the next render, but the
            // gizmo's grab and this move can land in the same frame, and a camera orbit that starts under
            // a gizmo drag steals the pointer lock from it.
            if (dragStartPos && !isGizmoDragging && !isGizmoDraggingRef.current) {
                const rect = viewportRef.current!.getBoundingClientRect();
                const x = event.clientX - rect.left;
                const y = event.clientY - rect.top;

                const deltaX = Math.abs(x - dragStartPos.x);
                const deltaY = Math.abs(y - dragStartPos.y);

                if (deltaX > 5 || deltaY > 5) {
                    setIsDragging(true);
                    wasDraggingRef.current = true;
                    // Capture the mouse so the orbit/pan can run without the cursor escaping the viewport.
                    // Capturing only once the 5px threshold trips means a plain click-to-select never hides
                    // the cursor. Client coordinates freeze here; `wasDraggingRef` still gates the click.
                    captureViewport(instance);
                }
            }
        };

        const handleMouseUp = () => {
            if (wasDraggingRef.current) releaseViewport();
            setDragStartPos(null);
            // Don't reset isDragging immediately - let click handler check it first
        };

        const handleClick = (event: MouseEvent) => {
            // Ignore clicks that land on a floating overlay (2D/3D control, etc.).
            if (inOverlay(event.target)) return;
            // Play has no selection; Simulate picks from the running scene (inspectedScene) to inspect it.
            if (isPlayMode && !isSimulating) return;
            // In landscape/tilemap/options modes the viewport is not a selection surface — options mode
            // renders live only so bindings and on-screen controls can be judged against the real scene, and it
            // hides the tree and Properties, so a selection there has nowhere to show. In material mode the
            // preview sphere stays selected (it drives the material inspector), so clicks must not change it.
            // Animation mode picks joints (see AnimationSkeletonTool), not the mesh, so mesh selection is off.
            // The particle tab's Properties is the effect stack, not a node inspector, so a pick would show nothing.
            if (editorMode === 'landscape' || editorMode === 'tilemap' || editorMode === 'ui' || editorMode === 'options' || editorMode === 'material' || editorMode === 'terrainMaterial' || editorMode === 'stateMachine' || editorMode === 'animation' || editorMode === 'rig' || editorMode === 'animationField' || editorMode === 'particleSystem') return;
            
            if (wasDraggingRef.current || isGizmoDraggingRef.current || justFinishedGizmoDragRef.current) {
                setIsDragging(false);
                wasDraggingRef.current = false;
                return;
            }

            try {
                const picked = pickAt(event);
                if (picked === undefined) return;
                // A click on genuinely empty space still deselects, which is how a selection is cleared.
                eventEmitter.emit('SELECT_NODE', picked?.id ?? null);
            } catch (error) {
                console.error('Error during node selection:', error);
            } finally {
                setIsDragging(false);
                wasDraggingRef.current = false;
            }
        };

        const viewport = viewportRef.current;
        viewport.addEventListener('mousedown', handleMouseDown, false);
        viewport.addEventListener('mousemove', handleMouseMove, false);
        viewport.addEventListener('click', handleClick, false);
        viewport.addEventListener('contextmenu', handleContextMenu, false);
        // On the window, so a button released outside the viewport still ends the drag and releases the
        // mouse capture instead of leaving the camera spinning.
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            viewport.removeEventListener('mousedown', handleMouseDown);
            viewport.removeEventListener('mousemove', handleMouseMove);
            viewport.removeEventListener('click', handleClick);
            viewport.removeEventListener('contextmenu', handleContextMenu);
            window.removeEventListener('mouseup', handleMouseUp);
        };
    }, [instance, editorScene, inspectedScene, eventEmitter, isDragging, isGizmoDragging, dragStartPos, isPlayMode, isSimulating, editorMode]);

    useEffect(() => {
        const handleGizmoDragStart = () => {
            isGizmoDraggingRef.current = true;
        };

        const handleGizmoDragEnd = () => {
            isGizmoDraggingRef.current = false;
            justFinishedGizmoDragRef.current = true;
            // Reset the flag after a short delay to allow the click event to be blocked
            setTimeout(() => {
                justFinishedGizmoDragRef.current = false;
            }, 100);
        };

        eventEmitter.on('GIZMO_DRAG_START', handleGizmoDragStart);
        eventEmitter.on('GIZMO_DRAG_END', handleGizmoDragEnd);

        return () => {
            eventEmitter.off('GIZMO_DRAG_START', handleGizmoDragStart);
            eventEmitter.off('GIZMO_DRAG_END', handleGizmoDragEnd);
        };
    }, [eventEmitter]);

    const handleTransformChange = (nodeId: string, patch: TransformPatch) => {
        if (!editorScene) return;

        const node = editorScene.getNodeById(nodeId);
        if (!node) return;
        if (patch.kind === 'position') node.setPosition(patch.local);
        else if (patch.kind === 'scale') node.setScale(patch.local);
        else {
            // Quaternions, not euler, so a drag can pass through the yaw +/-90 singularity. `setQuaternion`
            // deliberately skips the physics body that `setRotation` writes to, so push it explicitly.
            node.setQuaternion(patch.localQuat);
            node.body?.setQuaternion(patch.localQuat);
        }
    };

    // The world-space point under the cursor, used to place anything dropped into the viewport:
    // terrain → scene geometry → the ground plane → a fixed distance ahead when the ray hits the sky.
    const dropPointAt = (clientX: number, clientY: number): Vec.vec3 | null => dropHitAt(clientX, clientY)?.point ?? null;

    // dropPointAt, and the scene node under the cursor when the point is on one (with the triangle hit, for a
    // material dropped on one submesh of a model).
    const dropHitAt = (clientX: number, clientY: number): { point: Vec.vec3; node?: Node; triangle?: number } | null => {
        const cam = instance?.scene?.activeCamera?.camera;
        if (!cam || !viewportRef.current) return null;
        const rect = viewRectOf(instance, viewportRef.current)!;
        const ray = Raycaster.screenToRay(clientX - rect.left, clientY - rect.top, rect.width, rect.height, cam);

        for (const landscape of Array.from(editorScene.landscapes) as any[]) {
            const p = landscape.terrain?.raycast(ray.origin, ray.direction);
            if (p) return { point: p as Vec.vec3 };
        }

        // A tilemap's plane is the drop surface in a 2D scene, the way terrain is in a 3D one.
        for (const tn of Array.from(editorScene.tilemaps) as any[]) {
            const planeZ = tn.worldPosition[2];
            const dz = ray.direction[2];
            if (Math.abs(dz) < 1e-6) continue;
            const t = (planeZ - ray.origin[2]) / dz;
            if (t <= 0) continue;
            return { point: Vec.vec3.scaleAndAdd(Vec.vec3.create(), ray.origin, ray.direction, t) };
        }

        // Raycaster already skips the __editor__/__debug__ helpers; drop the gizmo too, as click-select does.
        // Surfaces only: a mesh (its triangles, or a skinned one's bounds). Anything else is picked by its bounding box,
        // so a group (the scene root included), a light or a camera would catch the drop on the face of a box nobody
        // sees, in mid-air; the ground plane below takes it instead.
        const hits = Raycaster.raycast(ray, Array.from(editorScene.nodes).filter(n => !(n as any).isGizmo))
            .filter(h => h.node instanceof ModelNode || h.triangle !== undefined);
        if (hits.length > 0) return { point: hits[0].point as Vec.vec3, node: hits[0].node, triangle: hits[0].triangle };

        // The fallback plane follows the RIG IN USE, not how the scene is authored: under the 2D camera
        // the world you are looking at lies on z = 0, so intersecting y = 0 would put every drop behind
        // the viewer — and that is true whether or not the scene calls itself 2D.
        const axis = viewDimension === '2D' ? 2 : 1;
        const t = -ray.origin[axis] / ray.direction[axis];
        const distance = (Number.isFinite(t) && t > 0) ? t : 10;
        return { point: Vec.vec3.scaleAndAdd(Vec.vec3.create(), ray.origin, ray.direction, distance) };
    };

    /**
     * Place what an asset source's download made, once it is in: a model at the drop point, a material on the
     * submesh it was dropped on, a sky as the scene's. The download can take a while, so Studio is checked
     * again first: the same tab, the drop's parent still there, not playing. When anything changed the asset
     * stays in the library and the user is told where.
     */
    const placeSourceResult = (result: IngestResult, drop: {
        tabId: string; parent: Node; point: Vec.vec3 | null; hit: { node?: Node; triangle?: number } | null;
    }) => {
        const live = liveRef.current;
        const scene = live.editorScene;
        const parentThere = drop.parent === scene.root || !!scene.getNodeById(drop.parent.id);
        const where = result.kind === 'model' ? 'the model library' : result.kind === 'material' ? 'the material library' : 'the Assets explorer';
        if (live.isPlayMode || live.activeTabId !== drop.tabId || !parentThere) {
            toast.info(`It is in ${where}: Studio moved on while it downloaded, so it was not placed.`);
            return;
        }
        if (result.kind === 'model') {
            const models = [...live.models, ...result.models.filter(m => !live.models.some(x => x.id === m.id))];
            const materials = [...live.materials, ...result.materials.filter(m => !live.materials.some(x => x.id === m.id))];
            let first: string | null = null;
            for (const asset of result.models) {
                const id = placeModelAsset({ editorScene: scene, editorMode: live.editorMode, eventEmitter, materials, models,
                    animations: live.animations, adoptRigController }, asset, drop.parent, drop.point);
                first ??= id;
            }
            if (first) eventEmitter.emit('SELECT_NODE', first);
            return;
        }
        if (result.kind === 'material') {
            const target = materialDropTarget(drop.hit?.node, drop.hit?.triangle);
            if (!target) { toast.info(`"${result.material.name}" is in the material library. Drop it on a model to apply it.`); return; }
            applyDroppedMaterial(target, result.material, eventEmitter, linkMaterialToNode);
            return;
        }
        if (live.editorMode !== 'scene') {
            toast.info(`"${result.name}" is in the Assets explorer. A sky can only be set on a scene: drop it there.`);
            return;
        }
        setSceneSky({ editorScene: scene, eventEmitter }, result.name, result.faces);
    };

    // In a template tab the editable subtree is rooted at the template root (a child of the scene root); drops must
    // parent there so they show in the hierarchy and save with the template. A model tab likewise parents drops
    // under the ACTIVE LOD level's root, which is refused unless that is level 0, the only one a save writes.
    const currentDropParent = (): Node => (editorMode === 'template' && templateRootId)
        ? (editorScene.getNodeById(templateRootId) ?? editorScene.root)
        : (editorMode === 'model' && modelEditTargetId)
            ? (editorScene.getNodeById(modelEditTargetId) ?? editorScene.root)
            : editorScene.root;

    // The asset-source browser's place button (PLACE_SOURCE_ASSET): what a drop does, aimed at the middle of the
    // view, and a material onto the selected model (every one of its submeshes) rather than the one under a cursor.
    const placeRequestRef = useRef<(payload: SourceDragPayload) => void>(() => {});
    placeRequestRef.current = (payload: SourceDragPayload) => {
        if (!editorScene || isPlayMode || editorMode === 'sequence') { Logger.warn('Stop the game to place assets', 'Studio'); return; }
        if (payload.kind === 'hdri' && editorMode !== 'scene') { Logger.warn('A sky can only be set on a scene: open a scene tab', 'Studio'); return; }
        const dropParent = currentDropParent();
        if (dropParent.isEditorOwned) { Logger.warn('LOD previews are read-only: switch to LOD 0 to add to this model', 'Studio'); return; }
        const rect = viewportRef.current ? viewRectOf(instance, viewportRef.current) : null;
        const hit = rect ? dropHitAt(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
        const selected = selectedNode ? editorScene.getNodeById(selectedNode) : null;
        const tabId = activeTabId;
        void ensureSourceAsset(payload).then(result => {
            if (!result) return;
            if (result.kind === 'material') {
                const first = materialDropTarget(selected, undefined);
                if (!first) { Logger.info(`"${result.material.name}" is in the material library. Select a model to apply it to.`, 'Studio'); return; }
                const count = Math.max(1, first.node.model.submeshes.length);
                // Every sub-mesh wears the ONE instance the first link makes, not one each.
                let wearing: MaterialAsset = result.material;
                for (let submesh = 0; submesh < count; submesh++)
                    wearing = applyDroppedMaterial({ node: first.node, submesh }, wearing, eventEmitter, linkMaterialToNode) ?? wearing;
                return;
            }
            placeSourceResult(result, { tabId, parent: dropParent, point: hit?.point ?? null, hit });
        });
    };
    useEffect(() => {
        const onPlace = (payload: SourceDragPayload) => placeRequestRef.current(payload);
        eventEmitter.on(PLACE_SOURCE_ASSET, onPlace);
        return () => { eventEmitter.off(PLACE_SOURCE_ASSET, onPlace); };
    }, [eventEmitter]);

    // Drop a template (Templates panel), a model (Assets panel) or a new node (the Scene panel's Add
    // section) into the viewport; it is instantiated under the cursor.
    const onViewportDragOver = (e: React.DragEvent) => {
        // Sequencer mode animates the open scene and adds nothing to it: every drop is refused there.
        if (editorMode === 'sequence') return;
        const types = Array.from(e.dataTransfer.types);
        if (types.includes('text/cleo-template') || types.includes('text/cleo-model') || types.includes(NEW_NODE_MIME)
            || types.includes('text/cleo-sequence') || types.includes('text/cleo-material') || types.includes(SOURCE_ASSET_MIME)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
        }
    };
    const onViewportDrop = (e: React.DragEvent) => {
        if (!editorScene) return;
        if (editorMode === 'sequence') {
            e.preventDefault();
            Logger.warn("Sequencer mode can't add to the scene: drop it from the scene tab", 'Studio');
            return;
        }

        const dropParent = currentDropParent();
        // A model tab's LOD levels 1..N are read-only previews of other assets: a save writes level 0 only,
        // and a drop under an editor-owned preview would be neither undoable nor saved.
        if (dropParent.isEditorOwned) {
            e.preventDefault();
            Logger.warn('LOD previews are read-only: switch to LOD 0 to add to this model', 'Studio');
            return;
        }
        // A drop lands in the pane it is aimed at: that pane becomes the editing one first.
        panes.focusPaneAt(e.clientX, e.clientY);
        const hit = dropHitAt(e.clientX, e.clientY);
        const point = hit?.point ?? null;

        // An asset-source card: download it (or reuse what the project has of it), import it (a model through the
        // import wizard), then place it where it was dropped, if Studio is still where it was.
        if (Array.from(e.dataTransfer.types).includes(SOURCE_ASSET_MIME)) {
            e.preventDefault();
            const payload = decodeSourceDrag(e.dataTransfer);
            if (!payload) return;
            if (payload.kind === 'hdri' && editorMode !== 'scene') {
                Logger.warn('A sky can only be set on a scene: drop it in a scene tab', 'Studio');
                return;
            }
            const drop = { tabId: activeTabId, parent: dropParent, point, hit };
            void ensureSourceAsset(payload).then(result => { if (result) placeSourceResult(result, drop); });
            return;
        }

        // A material asset dropped on a model links to the submesh under the cursor.
        const materialId = e.dataTransfer.getData('text/cleo-material');
        if (materialId) {
            e.preventDefault();
            const asset = materials.find(m => m.id === materialId);
            const target = materialDropTarget(hit?.node, hit?.triangle);
            if (!asset) return;
            if (!target) { Logger.info('Drop a material on a model to apply it', 'Studio'); return; }
            applyDroppedMaterial(target, asset, eventEmitter, linkMaterialToNode);
            return;
        }

        const newNodeId = e.dataTransfer.getData(NEW_NODE_MIME);
        if (newNodeId) {
            e.preventDefault();
            const item = findAddItem(newNodeId);
            if (!item) return;
            addItemTo(item, dropParent, { editorScene, eventEmitter })
                .then(node => {
                    // Sky/clouds fill the scene — a world position is meaningless for them.
                    if (point && item.placeable !== false) placeAt(node, point, dropParent);
                })
                .catch(err => console.error('Failed to add node:', err));
            return;
        }

        // A sequence asset dropped in the scene becomes a Sequence node playing it (a cinematic has no place in
        // the world, so the cursor's point is ignored).
        const sequenceId = e.dataTransfer.getData('text/cleo-sequence');
        if (sequenceId) {
            e.preventDefault();
            const asset = sequences.find(q => q.id === sequenceId);
            if (!asset) return;
            const node = new SequenceNode(asset.name);
            linkSequenceToNode(node, asset.id);
            dropParent.addChild(node);
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', node.id);
            return;
        }

        const modelId = e.dataTransfer.getData('text/cleo-model');
        if (modelId) {
            e.preventDefault();
            const asset = models.find(m => m.id === modelId);
            if (!asset) return;
            try {
                const newId = placeModelAsset({ editorScene, editorMode, eventEmitter, materials, models, animations, adoptRigController },
                    asset, dropParent, point);
                if (newId) eventEmitter.emit('SELECT_NODE', newId);
            } catch (err) {
                console.error('Failed to instantiate model:', err);
            }
            return;
        }

        const templateId = e.dataTransfer.getData('text/cleo-template');
        if (!templateId) return;
        e.preventDefault();
        const template = templates.find(t => t.id === templateId);
        if (!template) return;
        try {
            const newId = instantiateTemplate(template, dropParent, { scripts }, materials);
            const node = editorScene.getNodeById(newId);
            if (node && point) placeAt(node, point, dropParent);
            eventEmitter.emit('TEXTURES_CHANGED');
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', newId);
        } catch (err) {
            console.error('Failed to instantiate template:', err);
        }
    };

    return (
        <div ref={viewportRef} onDragOver={onViewportDragOver} onDrop={onViewportDrop}
             data-node-shortcuts
             onContextMenu={(e) => e.preventDefault()}>
            {viewportMenu.element}
            <FoliageRulePopover target={editorMode === 'landscape' ? plantTarget : null} onClose={closePlant} />
            {/* Logger.debug(...) toasts, bottom-left, in every editor mode. Self-expires after 10s. */}
            <DebugOverlay />
            {/* A frame and a header over each pane while the viewport is split. Renders nothing otherwise. */}
            {overRender && <PaneFrames panes={panes} />}
            {/* Drives the renderer's skeleton overlay from every skinned model in the scene when the
                Skeletons debug toggle is on (self-gates off in animation mode, where AnimationSkeletonTool
                owns the overlay). Renders nothing itself. */}
            <DebugSkeletonOverlay />
            {/* Live blend readout, bottom-right, behind the Animation blend toggle. Self-gates. Unlike the
                State Machine inspector's copy this one runs in Play, which is the only place a blend driven
                by measured motion has real inputs. */}
            <DebugAnimationOverlay />
            {/* Floating top-right overlays: the debug-visibility menu + gizmo-mode toggle sit to the
                left of the 2D/3D switch. Hidden during play; options mode holds the perf HUD instead.
                The container is gated on `overRender`, so a mode that owns the whole panel shows none of
                it — each control below only states what is true of IT beyond that. */}
            {overRender && <div data-cleo-overlay className='absolute top-2 right-2 z-20 flex items-center gap-2'>
                {/* The material previews' own control: what the material is drawn on. */}
                {(editorMode === 'material' || editorMode === 'terrainMaterial') && !isPlayMode && (
                    <PreviewShapeSwitch kind={editorMode} />
                )}
                {/* Play in fullscreen, where the game takes every key (Ctrl+W included). Web only. */}
                {isPlayMode && !isSimulating && canPlayFullscreen() && <PlayFullscreenButton target={viewportRef} />}
                {/* The debug menu stays available during play so Runtime toggles can be flipped live. */}
                {editorMode !== 'options' && editorMode !== 'material' && editorMode !== 'terrainMaterial' && (
                    <DebugVisibilityMenu />
                )}
                {showGizmoTools && <>
                    <GizmoModeControls mode={gizmoMode} space={gizmoSpace} onMode={setGizmoMode} onSpace={setGizmoSpace} />
                </>}
                {/* Splitting is a scene-mode, 3D-view thing; elsewhere the saved layout waits. */}
                {editorMode === 'scene' && !isPlayMode && viewDimension === '3D' && <PaneLayoutSelect panes={panes} />}
                {editorMode !== 'template' && editorMode !== 'material' && editorMode !== 'terrainMaterial' && editorMode !== 'options' && !isPlayMode && (
                    <Select
                        data-cleo-overlay
                        value={dimension}
                        onChange={(e) => setViewDimension(e.target.value as '2D' | '3D')}
                        title='Viewport camera — view only. The scene’s 2D/3D type is in its settings.'
                        className='bg-surface-raised/80 hover:bg-surface-raised text-ui-xs h-[25px] py-0 px-1.5 border-border-subtle cursor-pointer'
                    >
                        <option value='3D'>3D</option>
                        <option value='2D'>2D</option>
                    </Select>
                )}
            </div>}
            {showGizmo && <TransformGizmo
                selectedNodeId={editingShape ? null : selectedNode}
                onTransformChange={handleTransformChange}
                viewportRef={viewportRef}
            />}
            {collisionShapes && <CollisionGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {/* A shape's menu (double-click, or a dot's right-click): mounted while the tab is, since a double-click's
                first click can select something that has no gizmo. */}
            {(editorMode === 'scene' || editorMode === 'template') && !isPlayMode && <CollisionShapeMenu
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {/* Light probe and exposure volume boxes, sized by the same face handles as collision shapes. */}
            {collisionShapes && !editingShape && <BoxVolumeGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {/* A Water node's rivers, lakes, boxes and oceans: points, banks, faces. */}
            {collisionShapes && !editingShape && <WaterGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {editorMode === 'tilemap' && <>
                <TilemapBrush viewportRef={viewportRef} />
                <TilemapInspector />
            </>}
            {editorMode === 'model' && <>
                <ClothBrush viewportRef={viewportRef} />
                <ClothWeightOverlay />
            </>}
            {editorMode === 'landscape' && <>
                <LandscapeBrush viewportRef={viewportRef} />
                <LandscapeToolbar />
            </>}
            {/* The state graph is a full-canvas view, so everything that belongs to the 3D preview steps
                aside for it — including the transport, which sits at z-20 against the graph's z-10 and would
                otherwise float on top of it. The Animations|Graph switch is the way back and lives on the
                graph's own toolbar while it is up. This is the only mode left with that conflict: the
                Animation Field editor is a bottom-panel tab, so it floats nothing over the viewport. */}
            {editorMode === 'stateMachine' && !graphView && <>
                <div data-cleo-overlay className='absolute top-2 left-2 z-20' onMouseDown={e => e.stopPropagation()}>
                    <SegmentedControl<'3d' | 'graph'>
                        options={[
                            { value: '3d', label: 'Animations', doc: 'studio/animation#the-animator::Animations' },
                            { value: 'graph', label: 'Graph', doc: 'studio/animation#the-animator::Graph' },
                        ]}
                        value='3d'
                        onChange={v => setGraphView(v === 'graph')} />
                </div>
                <AnimationSkeletonTool viewportRef={viewportRef} />
                <AnimationPlayer />
                <SocketPreviews />
                {/* The pose mode's gizmo: turns a bone of the pose being edited (Poses, in the inspector). */}
                <PoseGizmo viewportRef={viewportRef} />
            </>}

            {/* The rig editor draws the same bone overlay and drives the same transport, over a preview
                character rather than the model a node happened to select. No graph toggle: a rig has no
                state machine. */}
            {editorMode === 'rig' && <>
                <AnimationSkeletonTool viewportRef={viewportRef} />
                <AnimationPlayer />
                {/* Sockets are authored here: their preview models ride on them, and the gizmo drags
                    the one selected in the Sockets panel. */}
                <SocketPreviews />
                <SocketGizmo viewportRef={viewportRef} />
                <PoseGizmo viewportRef={viewportRef} />
                {/* The rig's ragdoll: colliders and joint limits on the preview, and its test fall. */}
                <RagdollPreview />
                {/* Its reactions' test bench: scenarios, the mouse's shots and shoves, overlays. */}
                <ReactionBench viewportRef={viewportRef} />
            </>}

            {/* The Clip Player draws the same bone overlay, but NOT `AnimationPlayer`: its transport is a
                dock panel (`clipTimeline`), because the timeline is the work surface here rather than a
                control floating over one. Two transports would also fight over the same animator. */}
            {/* The animation field previews a character too, and its bones are what the blend is posing —
                so they are drawn here unconditionally, like the three modes above, rather than only when the
                Skeletons debug toggle happens to be on. Not pickable: no panel in this mode shows a bone
                selection. */}
            {editorMode === 'animationField' && <>
                <AnimationSkeletonTool viewportRef={viewportRef} targetId={animationFieldTargetId} pickable={false} />
                <SocketPreviews targetId={animationFieldTargetId} />
            </>}

            {/* The Clip Player plays a clip on an editor-owned preview character; nothing in its scene is
                edited, so the scene gizmo stays off here too (`showGizmo`). */}
            {editorMode === 'animation' && <>
                <AnimationSkeletonTool viewportRef={viewportRef} />
                <SocketPreviews />
            </>}
        </div>
    );
}