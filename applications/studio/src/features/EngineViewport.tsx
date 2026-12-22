import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useEngineViewport } from '@cleo/app-kit/engine/useEngineViewport';
import { useCleoEngine } from "./EngineContext";
import { Raycaster, Node, Vec, Logger, SequenceNode, SpriteEffectNode, ModelNode, MapTilesNode, LandscapeNode, SpriteNode, InputSystem, isEditorOnlyNode, isUINodeType, allTerrainFoliageRules, foliageRuleKey, UINode, Terrain } from "cleo";
import { LANDSCAPE_GEOMETRY_DRAG_MIME, landscapeConfigFor, linkLandscape } from "../utils/landscapeGeometry";
import { SPRITE_EFFECT_DRAG_MIME } from "../utils/spriteEffects";
import { carriesScan, scanNodeFor, scanOfDrop } from "../utils/scanNodes";
import { carriesVideo, videoOfDrop } from "./video/videoNodes";
import { nodeForDroppedVideo } from "./video/videoDrop";
import { assignLandscapeMaterial } from "../utils/terrainMaterials";
import { arrangeTargets, clientToUI, endUINudge, nudgeUI, placeUIAt } from "./ui/uiArrange";
import { uiAuthoring } from "./ui/uiAuthoring";
import FoliageRulePopover, { type PlantTarget } from "./terrainMaterials/FoliageRulePopover";
import { stackMaterials } from "../utils/terrainAccess";
import { pickedByIcon } from "../utils/viewportPick";
import { pickNodeAt } from "./viewport/pickNodeAt";
import TransformGizmo from "./gizmo/TransformGizmo";
import CollisionGizmo from "./gizmo/CollisionGizmo";
import CollisionShapeMenu from "./gizmo/CollisionShapeMenu";
import BoxVolumeGizmo from "./gizmo/BoxVolumeGizmo";
import WaterGizmo from "./gizmo/WaterGizmo";
import Rect2DGizmo from "./gizmo/Rect2DGizmo";
import LineGizmo from "./ribbons/LineGizmo";
import { useCollisionShapeSelection } from "./gizmo/collisionSelection";
import SocketPreviews from "./sockets/SocketPreviews";
import SocketGizmo from "./sockets/SocketGizmo";
import PoseGizmo from "./rig/PoseGizmo";
import RagdollPreview from './rig/RagdollPreview';
import ReactionBench from './rig/reactions/ReactionBench';
import useGizmoShortcuts from "./gizmo/useGizmoShortcuts";
import { setGizmoSnapGrid, type TransformPatch } from "@cleo/app-kit/gizmo/gizmoDrag";
import { GizmoModeControls } from "@cleo/app-kit/gizmo/GizmoModeControls";
import LandscapeBrush from "./landscape/LandscapeBrush";
import ClothBrush from "./models/ClothBrush";
import ClothWeightOverlay from "./models/ClothWeightOverlay";
import ModelPartsViewport, { type ModelPartViewportHandlers } from "./models/ModelPartsViewport";
import { usePartGizmoOff } from "./models/partStore";
import LandscapeToolbar from "./landscape/LandscapeToolbar";
import TilemapBrush from "./tilemap/TilemapBrush";
import TilemapToolbar from "./tilemap/TilemapToolbar";
import DebugOverlay from "./logger/DebugOverlay";
import AnimationSkeletonTool from "./animation/AnimationSkeletonTool";
import { usePoseEdit } from "./rig/poseEditStore";
import AnimationPlayer from "./animation/AnimationPlayer";
import DebugVisibilityMenu from "./DebugVisibilityMenu";
import PlayFullscreenButton, { canPlayFullscreen } from "./PlayFullscreenButton";
import PreviewShapeSwitch from './PreviewShapeSwitch';
import DebugSkeletonOverlay from "./DebugSkeletonOverlay";
import AnimationCardsOverlay from "./AnimationCardsOverlay";
import CameraPreviewOverlay from "./CameraPreviewOverlay";
import NodeHoverCard from "./viewport/NodeHoverCard";

import { Select, useContextMenu } from "@cleo/app-kit/ui";
import { useSceneNodeActions } from "./sceneInspector/useSceneNodeActions";
import { actionTargets, clickedSelection, selectSet, subscribePanelSelection } from "./sceneInspector/panelSelection";
import { instantiateTemplate } from "../utils/templates";
import { copyAround, copyLockApplies, isLockedInCopy, pickTarget } from "../utils/copyEditing";
import { placeAt, placeNewAt, placeModelAsset, materialDropTarget, applyDroppedMaterial, setSceneSky, setViewCentreSource } from "./viewportPlacement";
import type { MaterialAsset } from "../utils/materials";
import { SOURCE_ASSET_MIME, decodeSourceDrag } from "./assetSources/dragPayload";
import { useSourceIngest, type IngestResult } from "./assetSources/useSourceIngest";
import { placePrefab } from "./prefabs/placePrefab";
import { committedVfs } from "./assets/VfsContext";
import { PLACE_SOURCE_ASSET, type SourceDragPayload } from "./assetSources/dragPayload";
import { toast } from "@cleo/app-kit/feedback/toastStore";
import { NEW_NODE_MIME, addItemTo, findAddItem, resolveUIParent } from "./sceneInspector/addCatalog";
import { noteAdded } from "./sceneInspector/addPrefs";
import { captureViewport, releaseViewport, capturePointer2D, releasePointer2D } from "@cleo/app-kit/utils/pointerCapture";
import { GizmoMode, GizmoSpace, MODE_RENDERS_VIEWPORT, EditorMode } from "./EngineContext";
import { useSelection } from "./SelectionContext";
import { usePlayback } from "./PlaybackContext";
import { viewRectOf } from "@cleo/app-kit/engine/viewRect";
import { useViewportPanes } from "./viewportPanes/useViewportPanes";
import { useGroupTransform } from "./viewport/useGroupTransform";
import { useViewportKeys } from "./viewport/useViewportKeys";
import { useEditModes } from "./viewport/useEditModes";
import { viewScopeKey } from "./viewport/cameraBookmarks";
import { endIsolation, isIsolated, subscribeIsolation } from "./viewport/isolation";
import { useHistory } from "./HistoryContext";
import SunDirectionWidget from "./viewport/SunDirectionWidget";
import ViewAxesWidget, { VIEW_AXES_SIZE } from "./viewport/ViewAxesWidget";
import { chordLabel, isHoldKey } from "./keymap/studioKeymap";
import { useEditorPrefs } from "./options/editorPrefs";
import { usePivotProxy, isPivotProxy } from "./viewport/usePivotProxy";
import { PivotSnapControls } from "./viewport/PivotSnapControls";
import { nearestVertexOnScreen, surfaceAlong } from "./viewport/snapping";
import { selectionBounds } from "./viewport/frameNode";
import { current2DGrid, sceneArtPpu } from "./viewport/view2D";
import { landingFor, movesGridMap, resolveSnap2D, snapPoint2D, type LandingLook } from "./viewport/snap2D";
import { rect2DOf } from "./gizmo/rect2DTargets";
import { cellSnapFor } from "../utils/gridCells2D";
import { effectiveGizmoMode2D, transformCaps2DOf } from "./viewport/transformCaps2D";
import ZoomReadout from "./viewport/ZoomReadout";
import ViewScaleBar from "./viewport/ViewScaleBar";
import RoomLabels2D from "./viewport/RoomLabels2D";
import { useDebugVisibility } from "./DebugVisibilityContext";
import { twoDOf } from "./options/projectSettings";
import { refreshWorld, setWorldPose } from "../utils/multiTransform";

/** Isolation's chip: a node in a frame, the rest of the scene left out. */
const IsolateIcon = () => (
    <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
        <path d='M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4' /><path d='M12 7.5 16 9.75v4.5L12 16.5l-4-2.25v-4.5Z' />
    </svg>
);
import { boxSelectIds, type BoxCandidate } from "../utils/boxSelect";
import { awaitTextureImage } from "../utils/textureReady";
import type { TilesetAsset } from "../utils/tilesets";
import { isImageFile } from "./assets/uploadRouter";
import { useImageImport } from "./sprites/useImageImport";
import { buildWholeImageTileset, rowOffsets, spriteOfTileset, textureIdOfAssetDrag, tileWidthUnits, wholeImageTilesetOf } from "./sprites/spriteDrops";
import { renderTilesetThumbnail } from "./tileset/tilesetThumbnail";
import { isLocked } from "../utils/nodeLock";
import { subtreeBounds } from "./viewport/frameNode";
import { PaneFrames, PaneLayoutSelect } from "./viewportPanes/ViewportPanes";
import { PANE_MODES, panesAllowed } from "./viewportPanes/paneState";
import { GIZMO_HIDDEN_MODES, viewportClickAction } from "./viewport/viewportClick";
import InstanceTool from "./instancedModels/InstanceTool";
import { useInstanceGizmo } from "./instancedModels/useInstanceGizmo";
import { clickInstance, selectedInstancesOf, useInstanceTool } from "./instancedModels/instanceStore";
import { isInstancedModel } from "./instancedModels/instancedModelOps";
import { PLACE_INSTANCED_MODEL, placeInstancedModelAsset } from "./instancedModels/placeInstanced";

/** The 2D world's boxes box select takes by their middle, as it takes a model or a sprite (a 3D trigger goes by its icon). */
const BOX_2D_TYPES = new Set(['body2D', 'lightOccluder2D', 'characterBody2D', 'trigger', 'room2D', 'camera2D']);

/** Nodes placed by their origin, which a 2D move keeps on the grid's lines: a tilemap's cells are its lines. */
const ORIGIN_2D_TYPES = new Set(['tilemap', 'parallaxLayer', 'camera2D']);

/** How a 2D move looks at the scene's nodes for where they land (viewport/snap2D.ts landingFor). */
const LANDING_LOOK: LandingLook<Node> = {
    rect: n => rect2DOf(n, true),
    onLines: n => ORIGIN_2D_TYPES.has(n.nodeType),
    children: n => n.children.filter(c => !c.isEditorOwned && !c.name.startsWith('__editor__')),
    at: n => [n.worldPosition[0], n.worldPosition[1]],
};

export default function EngineViewport() {
    const { instance, editorScene, eventEmitter, editorMode, editingTemplate, viewDimension, setViewDimension, isSceneReady,
            templateRootId, modelEditTargetId, templates, models, materials, animations, scripts,
            animationFieldTargetId, adoptRigController, inspectedScene, sequences, linkSequenceToNode, spriteEffects, linkSpriteEffectToNode,
            mainScene, openSceneId, activeTabId, linkMaterialToNode, withoutDirty, projectSettings, tilesets, addTileset,
            terrainMaterials, landscapeGeometries, setProjectSettings, rigs, pointClouds, splatAssets, volumeScanAssets, videoAssets } = useCleoEngine();
    // Images dropped on the 2D view are asked about (texture, sprite, sheet) on their way in, as in Assets.
    const importImages = useImageImport();
    // An asset-source card dropped here is downloaded and imported first (features/assetSources), then placed.
    const ensureSourceAsset = useSourceIngest();
    // What a drop reads after its download: the state as it is then, not as it was when the drop began.
    const liveRef = useRef({ editorScene, editorMode, activeTabId, isPlayMode: false, models, materials, animations });
    const projectSettingsRef = useRef(projectSettings);
    projectSettingsRef.current = projectSettings;
    const { selectedNode, isGizmoDragging, gizmoMode, setGizmoMode, gizmoSpace, setGizmoSpace } = useSelection();
    const { isPlayMode, isSimulating } = usePlayback();
    // Which pose the Animator's Poses section is editing, if any: its bones show while one is.
    const poseEdit = usePoseEdit();
    liveRef.current = { editorScene, editorMode, activeTabId, isPlayMode, models, materials, animations };

    // Viewport chrome only means something over a render: modes that replace the canvas with their own
    // full-panel editor (script, tileset) get none of it, and neither does the loading splash.
    const overRender = MODE_RENDERS_VIEWPORT[editorMode] && isSceneReady;
    // The view axes gizmo: a 3D scene or template being edited (not Play, not a 2D view).
    const viewAxesShown = !!overRender && !isPlayMode && viewDimension === '3D' && (editorMode === 'scene' || editorMode === 'template');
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
        && !(editorMode === 'scene' && isLockedInCopy(selectedNodeObject));
    // A part of a placed copy whose children are locked, selected by a second click into it: it stands where its
    // template puts it, so it gets no move gizmo (its Transform card is read-only for the same reason).
    const lockedPart = copyLockApplies(editorMode, editingTemplate) && !isSimulating && !!copyAround(selectedNodeObject)
        && isLockedInCopy(selectedNodeObject);
    const viewportRef = useRef<HTMLDivElement>(null);
    const [isDragging, setIsDragging] = useState(false);
    const [dragStartPos, setDragStartPos] = useState<{ x: number; y: number } | null>(null);
    const wasDraggingRef = useRef(false);
    // Box select (Ctrl+left-drag): where the press was, whether it has become a drag, and the box drawn for it.
    const marqueeRef = useRef<{ x: number; y: number; active: boolean } | null>(null);
    const [marquee, setMarquee] = useState<{ left: number; top: number; width: number; height: number } | null>(null);
    // The right-click menu on a node in the view: the Scene panel's (useSceneNodeActions).
    const nodeActions = useSceneNodeActions();
    const { visibility } = useDebugVisibility();
    const viewportMenu = useContextMenu('Node');
    // Landscape mode's right-click on a plant (FoliageRulePopover).
    const [plantTarget, setPlantTarget] = useState<PlantTarget | null>(null);
    const closePlant = useCallback(() => setPlantTarget(null), []);
    const openNodeMenuRef = useRef<(event: MouseEvent, ids: string[]) => void>(() => {});
    openNodeMenuRef.current = (event, ids) => viewportMenu.open(event, nodeActions.nodeEntries(ids));
    // A model tab picks PARTS of its model (models/ModelPartsViewport): it takes the click, the right-click and the keys.
    const modelPartsRef = useRef<ModelPartViewportHandlers | null>(null);
    const modelPartKeys = useMemo(() => ({
        remove: () => modelPartsRef.current?.keys.remove() ?? false,
        deselect: () => modelPartsRef.current?.keys.deselect() ?? false,
        hide: () => modelPartsRef.current?.keys.hide() ?? false,
        showHidden: () => modelPartsRef.current?.keys.showHidden() ?? false,
        isolate: () => modelPartsRef.current?.keys.isolate() ?? false,
        selectAll: () => modelPartsRef.current?.keys.selectAll() ?? false,
    }), []);
    // A sub-mesh cannot move apart from its mesh: no gizmo while one is selected.
    const partGizmoOff = usePartGizmoOff(editorMode === 'model' ? activeTabId : null);
    // Read by the pointer handlers below, which are not rebuilt when the selection changes.
    const selectedIdRef = useRef(selectedNode);
    selectedIdRef.current = selectedNode;
    // The instance the last pick hit, when it hit an Instanced Model: a click on one of the selected node's instances
    // selects the instance (instancedModels/instanceStore.ts).
    const pickedInstanceRef = useRef<{ nodeId: string; index: number } | null>(null);
    const instanceTool = useInstanceTool();
    const isGizmoDraggingRef = useRef(false);
    const justFinishedGizmoDragRef = useRef(false);
    // The floating control is a VIEW toggle: it swaps the camera rig and nothing else. The scene's
    // authored dimension is edited in its own settings panel.
    const dimension = viewDimension;
 
    // Canvas hosting and resize-tracking are the app-kit's, shared with every app that embeds the engine.
    useEngineViewport(viewportRef, instance);

    // The split viewport (features/viewportPanes): an editing pane and preview panes over the open scene, in
    // the scene tab's Scene and Landscape modes, viewed in 3D, outside Play. The pane pointed at becomes the editing pane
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
         * The node a click at the pointer selects, null for empty space, undefined when there is no camera to
         * pick through (viewport/pickNodeAt.ts, which the hover card shares). In scene mode a placed template
         * instance behaves as one object: a hit on any of its children is its root, and a second click, with the copy
         * (or one of its parts) selected, the part.
         */
        const pickAt = (event: MouseEvent): Node | null | undefined => {
            if (!instance.scene || !instance.scene.activeCamera) return undefined;
            // The view the active camera draws into: the editing pane of a split viewport.
            const rect = viewRectOf(instance, viewportRef.current)!;
            const selected = selectedIdRef.current ? inspectedScene.getNodeById(selectedIdRef.current) ?? null : null;
            const picked = pickNodeAt(instance, inspectedScene, editorMode, event.clientX - rect.left, event.clientY - rect.top,
                rect.width, rect.height, selected);
            pickedInstanceRef.current = picked?.instance ?? null;
            return picked?.node;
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
            // A model tab: the part under the pointer and its menu (models/ModelPartsViewport).
            if (editorMode === 'model') { modelPartsRef.current?.contextMenu(event); return; }
            // Landscape mode: a right-click on a plant opens its rule's quick popup (FoliageRulePopover).
            if (editorMode === 'landscape') { openPlantAt(event); return; }
            if (editorMode !== 'scene' && editorMode !== 'template') return;
            try {
                pickedInstanceRef.current = null;
                const picked = pickAt(event);
                if (!picked) return;
                // An instance of the selected Instanced Model: it is selected (if it was not) and the node's menu opens,
                // which then offers what can be done to the selected instances.
                // Read back through the ref's type: pickAt has just set it (the narrowing above cannot see that).
                const inst = pickedInstanceRef.current as { nodeId: string; index: number } | null;
                if (inst && inst.nodeId === picked.id && picked.id === selectedIdRef.current && isInstancedModel(picked)
                    && !selectedInstancesOf(picked.id).includes(inst.index)) clickInstance(picked.id, inst.index, 'only');
                // Inside the selection the menu acts on all of it (the clicked node first); outside, the node is
                // selected alone first, as a click would.
                const current = actionTargets(selectedIdRef.current);
                if (current.includes(picked.id)) {
                    openNodeMenuRef.current(event, [picked.id, ...current.filter(id => id !== picked.id)]);
                } else {
                    eventEmitter.emit('SELECT_NODE', picked.id);
                    openNodeMenuRef.current(event, [picked.id]);
                }
            } catch (error) {
                console.error('Error during the viewport menu:', error);
            }
        };

        /**
         * What box select can take, each with the point that stands for it: the same things a click can pick. Every
         * drawn model and sprite (in scene mode, a placed template instance as one, by its root), and the nodes picked
         * by their icon, by where they stand -- while their icon shows; and the 2D world's boxes (a Collider 2D, a
         * Character Body 2D, a 2D scene's trigger, a Room, a Camera 2D), by their middle. Never the root, terrain,
         * tilemaps or UI.
         */
        const boxCandidates = (): BoxCandidate[] => {
            const out: BoxCandidate[] = [];
            const units = new Set<Node>();
            const root = inspectedScene.root;
            for (const node of Array.from(inspectedScene.nodes) as Node[]) {
                if (!node.visible || isEditorOnlyNode(node) || node.isEditorOwned || (node as any).isGizmo || isLocked(node)) continue;
                if (node.nodeType === 'landscape' || node.nodeType === 'tilemap' || isUINodeType(node.nodeType) || node.name.startsWith('__terrain_chunk__')) continue;
                const icon = pickedByIcon(node);
                if (icon) {
                    const iconShown = node.children.some(c => c instanceof SpriteNode && c.editorIcon && c.visible);
                    if (!iconShown) continue;
                } else if (!((node instanceof ModelNode && !node.shadowOnly) || node instanceof SpriteNode || BOX_2D_TYPES.has(node.nodeType)
                    || isInstancedModel(node))) continue;
                const unit = editorMode === 'scene' ? pickTarget(node) : node;
                if (unit === root || units.has(unit)) continue;
                units.add(unit);
                const point = pickedByIcon(unit) ? unit.worldPosition : (subtreeBounds(unit)?.center ?? unit.worldPosition);
                out.push({ id: unit.id, point });
            }
            return out;
        };

        // Any button starts a potential drag: left orbits the camera, right pans, and both should end up
        // captured (see handleMouseMove).
        const handleMouseDown = (event: MouseEvent) => {
            if (inOverlay(event.target)) return;
            // Ctrl/Cmd + left: box select (a click without a drag toggles the node, in handleClick). The Studio camera
            // stands down at once, so the press never turns the view.
            if (event.button === 0 && (event.ctrlKey || event.metaKey) && !event.defaultPrevented
                && (editorMode === 'scene' || editorMode === 'template' || editorMode === 'model') && (!isPlayMode || isSimulating)) {
                marqueeRef.current = { x: event.clientX, y: event.clientY, active: false };
                InputSystem.instance.disableMap('EditorCamera');
            }
            const rect = viewportRef.current!.getBoundingClientRect();
            const x = event.clientX - rect.left;
            const y = event.clientY - rect.top;
            setDragStartPos({ x, y });
            setIsDragging(false);
            wasDraggingRef.current = false;
        };

        const handleMouseMove = (event: MouseEvent) => {
            const box = marqueeRef.current;
            if (box) {
                // A Ctrl press on a gizmo handle is the gizmo's (a duplicate on Move, else a fine drag), never a box.
                if (isGizmoDraggingRef.current) return;
                const host = viewportRef.current!.getBoundingClientRect();
                if (!box.active && Math.hypot(event.clientX - box.x, event.clientY - box.y) <= 5) return;
                box.active = true;
                wasDraggingRef.current = true;
                setMarquee({
                    left: Math.min(box.x, event.clientX) - host.left, top: Math.min(box.y, event.clientY) - host.top,
                    width: Math.abs(event.clientX - box.x), height: Math.abs(event.clientY - box.y),
                });
                return;
            }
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
                    // A 2D view pans by grabbing the scene, so the cursor stays visible and live: the canvas
                    // captures the pointer instead of locking it, and keeps getting moves outside the view.
                    if (viewDimension === '2D') capturePointer2D(instance);
                    else captureViewport(instance);
                }
            }
        };

        const handleMouseUp = (event: MouseEvent) => {
            const box = marqueeRef.current;
            if (box) {
                marqueeRef.current = null;
                setMarquee(null);
                if (!isGizmoDraggingRef.current) InputSystem.instance.enableMap('EditorCamera');
                if (box.active && !isGizmoDraggingRef.current) {
                    try {
                        const camera = instance.scene?.activeCamera?.camera;
                        const rect = viewRectOf(instance, viewportRef.current);
                        if (camera && rect) {
                            const viewProj = Vec.mat4.multiply(Vec.mat4.create(), camera.projectionMatrix, camera.viewMatrix);
                            inspectedScene.root.updateTransforms(null);
                            const screenBox = { x0: box.x - rect.left, y0: box.y - rect.top, x1: event.clientX - rect.left, y1: event.clientY - rect.top };
                            // A model tab boxes its parts: sub-meshes and meshes (models/ModelPartsViewport).
                            if (editorMode === 'model') { modelPartsRef.current?.boxSelect(viewProj, rect.width, rect.height, screenBox); setDragStartPos(null); return; }
                            const hits = boxSelectIds(viewProj, rect.width, rect.height, {
                                x0: box.x - rect.left, y0: box.y - rect.top, x1: event.clientX - rect.left, y1: event.clientY - rect.top,
                            }, boxCandidates());
                            if (hits.length) {
                                const current = actionTargets(selectedIdRef.current);
                                const added = hits.filter(id => !current.includes(id));
                                selectSet(eventEmitter, [...current, ...added], added[added.length - 1] ?? selectedIdRef.current);
                            }
                        }
                    } catch (error) {
                        console.error('Error during box select:', error);
                    }
                }
                setDragStartPos(null);
                return;
            }
            if (wasDraggingRef.current) { releaseViewport(); releasePointer2D(instance); }
            setDragStartPos(null);
            // Don't reset isDragging immediately - let click handler check it first
        };

        const handleClick = (event: MouseEvent) => {
            // Ignore clicks that land on a floating overlay (2D/3D control, etc.).
            if (inOverlay(event.target)) return;
            // Play has no selection; Simulate picks from the running scene (inspectedScene) to inspect it.
            if (isPlayMode && !isSimulating) return;
            // Some modes do not select from the viewport at all (viewportClickAction says which, and why).
            const action = viewportClickAction(editorMode);
            if (action === 'none') return;

            if (wasDraggingRef.current || isGizmoDraggingRef.current || justFinishedGizmoDragRef.current) {
                setIsDragging(false);
                wasDraggingRef.current = false;
                return;
            }

            // UI mode: the elements take their own clicks above the canvas, so a click that reached it missed
            // them all and clears the selection; an orbit drag returned above.
            if (action === 'deselect') { eventEmitter.emit('SELECT_NODE', null); return; }

            try {
                // A model tab selects the part under the pointer (models/ModelPartsViewport).
                if (editorMode === 'model') { modelPartsRef.current?.click(event); return; }
                pickedInstanceRef.current = null;
                const picked = pickAt(event);
                if (picked === undefined) return;
                // Ctrl/Cmd-click toggles a node in or out of the selection and Shift-click adds it, as in the Scene
                // panel; with either held, empty space leaves the selection alone.
                const toggle = event.ctrlKey || event.metaKey;
                // A click on an instance of the Instanced Model already selected picks the INSTANCE, which the gizmo
                // then moves (Shift adds, Ctrl toggles); the first click on its instances selects the node.
                const inst = pickedInstanceRef.current as { nodeId: string; index: number } | null;
                if (picked && inst && inst.nodeId === picked.id && picked.id === selectedIdRef.current && isInstancedModel(picked)
                    && (editorMode === 'scene' || editorMode === 'template')) {
                    clickInstance(picked.id, inst.index, toggle ? 'toggle' : event.shiftKey ? 'add' : 'only');
                    return;
                }
                if ((toggle || event.shiftKey) && (editorMode === 'scene' || editorMode === 'template')) {
                    if (!picked) return;
                    const next = clickedSelection(actionTargets(selectedIdRef.current), picked.id, toggle ? 'toggle' : 'add');
                    selectSet(eventEmitter, next.ids, next.primary);
                    return;
                }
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
    }, [instance, editorScene, inspectedScene, eventEmitter, isDragging, isGizmoDragging, dragStartPos, isPlayMode, isSimulating, editorMode, viewDimension]);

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

    const prefs = useEditorPrefs();
    const prefsRef = useRef(prefs);
    prefsRef.current = prefs;
    const viewDimensionRef = useRef(viewDimension);
    viewDimensionRef.current = viewDimension;

    // Snapping a moved node (surface snap, vertex snap): what the drag moves, and how far its pivot stands above
    // its bottom, measured as it begins. V (Options ▸ Studio ▸ Keyboard) held is vertex snap.
    const snapDragRef = useRef<{ axis: string; excluded: Set<Node>; bottomOffset: number } | null>(null);
    const vertexHeldRef = useRef(false);
    useEffect(() => {
        const down = (e: KeyboardEvent) => { if (isHoldKey(e.code, 'vertexSnap')) vertexHeldRef.current = true; };
        const up = (e: KeyboardEvent) => { if (isHoldKey(e.code, 'vertexSnap')) vertexHeldRef.current = false; };
        const blur = () => { vertexHeldRef.current = false; };
        window.addEventListener('keydown', down, true);
        window.addEventListener('keyup', up, true);
        window.addEventListener('blur', blur);
        const start = (payload?: { axis?: string; nodeId?: string; mode?: string }) => {
            snapDragRef.current = null;
            setGizmoSnapGrid(null);
            const scene = editorScene;
            const node = payload?.nodeId && scene ? scene.getNodeById(payload.nodeId) : null;
            if (!node || payload?.mode !== 'position') return;
            const pivot = isPivotProxy(node);
            const selection = actionTargets(pivot ? selectedIdRef.current : node.id)
                .map(id => scene!.getNodeById(id)).filter((n): n is Node => !!n);
            const moving = pivot ? selection : [node, ...selection];
            beginSnap2DRef.current(moving);
            scene!.root.updateTransforms(null);
            const b = selectionBounds(pivot ? selection : [node]);
            snapDragRef.current = {
                axis: payload.axis ?? '', excluded: new Set([node, ...moving]),
                bottomOffset: b ? node.worldPosition[1] - b.min[1] : 0,
            };
        };
        const end = () => { snapDragRef.current = null; setGizmoSnapGrid(null); };
        eventEmitter.on('GIZMO_DRAG_START', start);
        eventEmitter.on('GIZMO_DRAG_END', end);
        return () => {
            window.removeEventListener('keydown', down, true);
            window.removeEventListener('keyup', up, true);
            window.removeEventListener('blur', blur);
            eventEmitter.off('GIZMO_DRAG_START', start);
            eventEmitter.off('GIZMO_DRAG_END', end);
        };
    }, [eventEmitter, editorScene]);

    /** After a move: V held puts the pivot on the nearest vertex on screen; surface snap puts the bottom on what is under the pointer. */
    const snapMoved = (node: Node) => {
        const drag = snapDragRef.current;
        const scene = editorScene;
        const cameraNode = instance?.scene?.activeCamera;
        const camera = cameraNode?.camera;
        const rect = viewRectOf(instance, viewportRef.current);
        if (!drag || !scene || !cameraNode || !camera || !rect) return;
        refreshWorld(node);
        const at = node.worldPosition;
        if (vertexHeldRef.current) {
            const viewProj = Vec.mat4.multiply(Vec.mat4.create(), camera.projectionMatrix, camera.viewMatrix);
            const vertex = nearestVertexOnScreen(scene, viewProj, rect.width, rect.height, at, drag.excluded);
            if (vertex) setWorldPose(node, { position: vertex, quaternion: Vec.quat.clone(node.worldQuaternion) });
            return;
        }
        // The 2D view's centre handle moves in the XY plane (planar gizmo): there is no surface along the view to drop on.
        if (!prefsRef.current.surfaceSnap || drag.axis !== 'screen' || viewDimensionRef.current === '2D') return;
        // Along the line of sight through where the node now is: the surface under the pointer.
        const eye = cameraNode.worldPosition;
        const ortho = camera.type === 'orthographic';
        const f = cameraNode.worldForward;
        const dir = ortho ? Vec.vec3.fromValues(f[0], f[1], f[2]) : Vec.vec3.normalize(Vec.vec3.create(), Vec.vec3.subtract(Vec.vec3.create(), at, eye));
        const origin = ortho ? Vec.vec3.scaleAndAdd(Vec.vec3.create(), at, dir, -1000) : eye;
        const hit = surfaceAlong(scene, origin, dir, drag.excluded);
        if (hit) setWorldPose(node, { position: Vec.vec3.fromValues(hit[0], hit[1] + drag.bottomOffset, hit[2]), quaternion: Vec.quat.clone(node.worldQuaternion) });
    };

    const writeTransformPatch = (node: Node, patch: TransformPatch) => {
        if (patch.kind === 'position') { node.setPosition(patch.local); snapMoved(node); }
        else if (patch.kind === 'scale') node.setScale(patch.local);
        else {
            // Quaternions, not euler, so a drag can pass through the yaw +/-90 singularity. `setQuaternion`
            // deliberately skips the physics body that `setRotation` writes to, so push it explicitly.
            node.setQuaternion(patch.localQuat);
            node.body?.setQuaternion(patch.localQuat);
        }
    };

    // Delete, Esc, H, End and the camera bookmarks, while the viewport has the keys (viewport/useViewportKeys).
    const viewportScope = viewScopeKey(editingTemplate, activeTabId, openSceneId);
    const history = useHistory();
    // Studio-view visibility (isolation): never marks the tab unsaved, never an undo step.
    const quietly = useCallback((fn: () => void) => { withoutDirty(() => history.silently(fn)); }, [withoutDirty, history]);
    // The art pixel of the 2D zoom keys (1:1), which a pixel-art project's Zoom In/Out also step between.
    const twoDRef = useRef(twoDOf(projectSettings));
    twoDRef.current = twoDOf(projectSettings);
    const artPpuOfView = useCallback(() => sceneArtPpu(instance?.scene, twoDRef.current), [instance]);
    const pixelZoomOfView = useCallback(() => ({ ppu: artPpuOfView(), steps: twoDRef.current.pixelArt }), [artPpuOfView]);
    // A move in the 2D view keeps to the grid on screen (viewport/snap2D.ts): the gizmo's (set as the drag begins, for
    // it to read) and the arrow keys' nudge. One node lands with what it and the nodes under it show in their cells, an
    // origin (a tilemap, a parallax layer, a camera) on the lines; several on cells' middles.
    const snap2DFor = useCallback((moving: Node[]) => {
        if (viewDimensionRef.current !== '2D' || !instance) return null;
        const { spacing, map } = current2DGrid(instance);
        const distinct = new Set(moving); // the gizmo's node is in the selection it passes too
        const one = distinct.size === 1 ? moving[0] : null;
        // An isometric or hexagonal map's cells: their centres (utils/gridCells2D.ts).
        const cells = map && spacing && spacing.kind !== 'orthogonal' && (map as any).tilemap ? cellSnapFor(map as any) : null;
        return resolveSnap2D(spacing, artPpuOfView(), prefsRef.current, movesGridMap(map, moving),
            one ? landingFor(one, LANDING_LOOK) : null, cells);
    }, [instance, artPpuOfView]);
    const beginSnap2DRef = useRef<(moving: Node[]) => void>(() => {});
    beginSnap2DRef.current = (moving) => { const snap = snap2DFor(moving); if (snap) setGizmoSnapGrid(snap); };
    // What the 2D view's gizmo refuses the selection (a tilemap neither turns nor scales): the strip greys those
    // modes out and the gizmo shows Move meanwhile.
    const [selectionTick, setSelectionTick] = useState(0);
    useEffect(() => subscribePanelSelection(() => setSelectionTick(t => t + 1)), []);
    // A Collider 2D's or Light Occluder 2D's shape decides whether it turns and scales: changing it in the inspector
    // re-reads the caps.
    useEffect(() => {
        const onChange = (e?: { node?: Node }) => {
            if (e?.node?.nodeType === 'body2D' || e?.node?.nodeType === 'lightOccluder2D') setSelectionTick(t => t + 1);
        };
        eventEmitter.on('SCENE_CHANGED', onChange);
        return () => { eventEmitter.off('SCENE_CHANGED', onChange); };
    }, [eventEmitter]);
    const blocked2D = useMemo(() => {
        if (viewDimension !== '2D' || !editorScene) return {};
        return transformCaps2DOf(actionTargets(selectedNode).map(id => editorScene.getNodeById(id)), editorScene.dimension === '2D');
    }, [viewDimension, editorScene, selectedNode, selectionTick]);
    // UI mode's arrows and H: the selected UI elements, offsets and editor-only hiding (ui/uiArrange.ts).
    const uiKeys = useMemo(() => editorMode !== 'ui' ? undefined : {
        nudge: (dir: [number, number], big: boolean) =>
            nudgeUI(eventEmitter, arrangeTargets(editorScene, selectedNode, editorMode, editingTemplate), dir, big),
        endNudge: () => endUINudge(eventEmitter),
        hide: () => {
            const ids = actionTargets(selectedNode).filter(id => editorScene?.getNodeById(id) instanceof UINode);
            if (!ids.length) return false;
            uiAuthoring.toggleHidden(ids);
            return true;
        },
        showHidden: () => { uiAuthoring.showAll(); return true; },
    }, [editorMode, eventEmitter, editorScene, selectedNode, editingTemplate]);
    useViewportKeys({
        instance, scene: editorScene, emitter: eventEmitter, viewportRef, selectedNode, quietly,
        enabled: (editorMode === 'scene' || editorMode === 'template' || editorMode === 'ui' || editorMode === 'model') && !isPlayMode,
        scopeKey: viewportScope,
        actions: nodeActions,
        pixelZoom: pixelZoomOfView,
        nudgeSnap: snap2DFor,
        ui: uiKeys,
        parts: editorMode === 'model' ? modelPartKeys : undefined,
    });
    // Tab between Scene and Tilemap / Landscape mode, and the painting mode painting the selected map.
    useEditModes(viewportRef);
    // Isolation (Shift+H) lasts for one document and never into Play.
    const [isolated, setIsolated] = useState(false);
    useEffect(() => subscribeIsolation(() => setIsolated(isIsolated())), []);
    const quietlyRef = useRef(quietly);
    quietlyRef.current = quietly;
    useEffect(() => () => endIsolation(fn => quietlyRef.current(fn)), [viewportScope, isPlayMode, editorScene]);

    // The pivot at the middle of the selection (the pivot switch beside the gizmo modes): the gizmo hangs on it.
    const pivotProxyId = usePivotProxy({
        scene: editorScene, selectedNode, emitter: eventEmitter, quietly,
        wanted: prefs.gizmoPivot === 'center' && (editorMode === 'scene' || editorMode === 'template') && !isPlayMode,
    });

    // The selected instances of an Instanced Model: the gizmo hangs on them (instancedModels/useInstanceGizmo.ts).
    const instanceGizmo = useInstanceGizmo({
        scene: editorScene, selectedNode, emitter: eventEmitter, quietly, history,
        enabled: (editorMode === 'scene' || editorMode === 'template') && !isPlayMode,
    });
    // An Instanced Model's placing tool is on (instancedModels/InstanceTool.tsx): the view's clicks are its own.
    const instanceToolNode = instanceTool.tool !== 'none' && !isPlayMode && (editorMode === 'scene' || editorMode === 'template')
        && isInstancedModel(selectedNodeObject) ? selectedNodeObject.id : null;

    // Several nodes selected: the gizmo drags them all (and Ctrl+move drags copies of them), as one undo step.
    const groupTransform = useGroupTransform({
        selectedNode,
        scene: editorScene, emitter: eventEmitter,
        enabled: (editorMode === 'scene' || editorMode === 'template' || editorMode === 'model') && !isPlayMode,
        duplicateFor: nodeActions.duplicateFor, movable: nodeActions.movable,
    });

    const handleTransformChange = (nodeId: string, patch: TransformPatch) => {
        if (!editorScene) return;
        if (instanceGizmo.applyPatch(nodeId, patch)) return;
        if (groupTransform.applyPatch(nodeId, patch, writeTransformPatch)) return;

        const node = editorScene.getNodeById(nodeId);
        if (!node) return;
        writeTransformPatch(node, patch);
    };

    // The world-space point under the cursor, used to place anything dropped into the viewport:
    // terrain → scene geometry → the ground plane → a fixed distance ahead when the ray hits the sky.
    const dropPointAt = (clientX: number, clientY: number): Vec.vec3 | null => dropHitAt(clientX, clientY)?.point ?? null;

    // dropPointAt, and the scene node under the cursor when the point is on one (with the triangle hit, for a
    // material dropped on one submesh of a model).
    const dropHitAt = (clientX: number, clientY: number): { point: Vec.vec3; node?: Node; triangle?: number; landscape?: LandscapeNode } | null => {
        const cam = instance?.scene?.activeCamera?.camera;
        if (!cam || !viewportRef.current) return null;
        const rect = viewRectOf(instance, viewportRef.current)!;
        const ray = Raycaster.screenToRay(clientX - rect.left, clientY - rect.top, rect.width, rect.height, cam);

        for (const landscape of Array.from(editorScene.landscapes) as any[]) {
            const p = landscape.terrain?.raycast(ray.origin, ray.direction);
            if (p) return { point: p as Vec.vec3, landscape };
        }

        // The 2D view: on a model under the pointer (a material dropped on it), else on the plane of the tilemap the
        // grid is on (the map being painted, the selected one, the scene's first), else z = 0; onto the 2D snap.
        if (viewDimension === '2D') {
            const onModel = Raycaster.raycast(ray, Array.from(editorScene.nodes).filter(n => n instanceof ModelNode && !(n as any).isGizmo))[0];
            if (onModel) return { point: onModel.point as Vec.vec3, node: onModel.node, triangle: onModel.triangle };
            const map = current2DGrid(instance!).map;
            const planeZ = map && map.visible ? map.worldPosition[2] : 0;
            const t = Math.abs(ray.direction[2]) > 1e-6 ? (planeZ - ray.origin[2]) / ray.direction[2] : NaN;
            const point = Vec.vec3.scaleAndAdd(Vec.vec3.create(), ray.origin, ray.direction, Number.isFinite(t) && t > 0 ? t : 10);
            const snap = snap2DFor([]);
            if (snap) [point[0], point[1]] = snapPoint2D([point[0], point[1]], snap);
            return { point };
        }

        // Raycaster already skips the __editor__/__debug__ helpers; drop the gizmo too, as click-select does.
        // Surfaces only: a mesh (its triangles, or a skinned one's bounds) or a map's ground. Anything else is picked by its bounding box,
        // so a group (the scene root included), a light or a camera would catch the drop on the face of a box nobody
        // sees, in mid-air; the ground plane below takes it instead.
        const hits = Raycaster.raycast(ray, Array.from(editorScene.nodes).filter(n => !(n as any).isGizmo))
            .filter(h => h.node instanceof ModelNode || h.node instanceof MapTilesNode || h.triangle !== undefined);
        if (hits[0]?.node instanceof MapTilesNode) return { point: hits[0].point as Vec.vec3 };
        if (hits.length > 0) return { point: hits[0].point as Vec.vec3, node: hits[0].node, triangle: hits[0].triangle };

        // The ground plane (y = 0). The 2D view, whatever the scene calls itself, was answered above on z = 0: the
        // plane follows the RIG IN USE, not how the scene is authored.
        const t = -ray.origin[1] / ray.direction[1];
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
        const where = result.kind === 'model' ? 'the model library' : result.kind === 'material' ? 'the material library'
            : result.kind === 'prefab' ? 'the Assets explorer, under /Prefabs' : 'the Assets explorer';
        if (live.isPlayMode || live.activeTabId !== drop.tabId || !parentThere) {
            toast.info(`It is in ${where}: Studio moved on while it downloaded, so it was not placed.`);
            return;
        }
        if (result.kind === 'prefab') {
            // A player becomes a Start Point where it was dropped; anything else a copy (features/prefabs/placePrefab.ts).
            void placePrefab(result, {
                scene, editorMode: live.editorMode, parent: drop.parent, point: drop.point,
                templates: committedVfs()?.depsRef.current.templates ?? [], materials: live.materials, scripts,
                emit: (event, payload) => eventEmitter.emit(event as any, payload),
                addAutoload: id => {
                    if ((projectSettingsRef.current.autoloads ?? []).includes(id)) return false;
                    setProjectSettings(prev => ({ ...prev, autoloads: [...(prev.autoloads ?? []), id] }));
                    return true;
                },
            });
            return;
        }
        if (result.kind === 'model') {
            const models = [...live.models, ...result.models.filter(m => !live.models.some(x => x.id === m.id))];
            const materials = [...live.materials, ...result.materials.filter(m => !live.materials.some(x => x.id === m.id))];
            let first: string | null = null;
            for (const asset of result.models) {
                const id = placeModelAsset({ editorScene: scene, editorMode: live.editorMode, eventEmitter, materials, models,
                    animations: live.animations, adoptRigController, rigs,
                    templateRoot: editingTemplate && templateRootId ? scene.getNodeById(templateRootId) : null }, asset, drop.parent, drop.point);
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
    const currentDropParent = (): Node => (editingTemplate && templateRootId)
        ? (editorScene.getNodeById(templateRootId) ?? editorScene.root)
        : (editorMode === 'model' && modelEditTargetId)
            ? (editorScene.getNodeById(modelEditTargetId) ?? editorScene.root)
            : editorScene.root;

    // An Add with nothing selected puts the new node where a drop at the middle of the view would land.
    const viewCentreRef = useRef<() => ArrayLike<number> | null>(() => null);
    viewCentreRef.current = () => {
        const rect = viewportRef.current ? viewRectOf(instance, viewportRef.current) : null;
        return rect ? dropHitAt(rect.left + rect.width / 2, rect.top + rect.height / 2)?.point ?? null : null;
    };
    useEffect(() => setViewCentreSource(() => viewCentreRef.current()), []);

    // The asset-source browser's place button (PLACE_SOURCE_ASSET): what a drop does, aimed at the middle of the
    // view, and a material onto the selected model (every one of its submeshes) rather than the one under a cursor.
    const placeRequestRef = useRef<(payload: SourceDragPayload) => void>(() => {});
    placeRequestRef.current = (payload: SourceDragPayload) => {
        if (!editorScene || isPlayMode || editorMode === 'sequence') { Logger.warn('Stop the application to place assets', 'Studio'); return; }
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

    // A model's "Place as Instanced Model" (Assets panel): as an Alt-drop at the middle of the view would.
    const placeInstancedRef = useRef<(modelId: string) => void>(() => {});
    placeInstancedRef.current = (modelId: string) => {
        if (!editorScene || isPlayMode || (editorMode !== 'scene' && editorMode !== 'template')) {
            Logger.warn('Instanced Models are placed in a scene or template tab, outside Play', 'Studio');
            return;
        }
        const asset = models.find(m => m.id === modelId);
        if (!asset) return;
        const rect = viewportRef.current ? viewRectOf(instance, viewportRef.current) : null;
        const hit = rect ? dropHitAt(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
        placeInstancedModelAsset({ scene: editorScene, emitter: eventEmitter, history, models, materials },
            asset, currentDropParent(), hit?.point ?? null, selectedNode ? editorScene.getNodeById(selectedNode) : null);
    };
    useEffect(() => {
        const onPlace = (modelId: string) => placeInstancedRef.current(modelId);
        eventEmitter.on(PLACE_INSTANCED_MODEL, onPlace);
        return () => { eventEmitter.off(PLACE_INSTANCED_MODEL, onPlace); };
    }, [eventEmitter]);

    // Sprites of `assets` (tile 0 of each), side by side from `point` along X, selected together.
    const placeSprites = (assets: TilesetAsset[], parent: Node, point: Vec.vec3 | null, dimension: '2D' | '3D') => {
        if (!assets.length) return;
        const offsets = rowOffsets(assets.map(tileWidthUnits));
        const nodes = assets.map((asset, i) => {
            const node = spriteOfTileset(asset, 0, dimension);
            parent.addChild(node);
            if (point) placeAt(node, [point[0] + offsets[i], point[1], point[2]], parent);
            return node;
        });
        eventEmitter.emit('TEXTURES_CHANGED');
        eventEmitter.emit('SCENE_CHANGED');
        selectSet(eventEmitter, nodes.map(n => n.id), nodes[0].id);
    };

    // Drop a template (Templates panel), a model (Assets panel) or a new node (the Scene panel's Add
    // section) into the viewport; it is instantiated under the cursor.
    const onViewportDragOver = (e: React.DragEvent) => {
        // Sequencer mode animates the open scene and adds nothing to it: every drop is refused there.
        if (editorMode === 'sequence') return;
        const types = Array.from(e.dataTransfer.types);
        // In 2D a texture (from Assets) and image files (from the desktop) make sprites as well.
        const twoD = viewDimension === '2D' && (types.includes('Files') || types.includes('text/cleo-asset'));
        if (types.includes('text/cleo-template') || types.includes('text/cleo-model') || types.includes(NEW_NODE_MIME)
            || types.includes('text/cleo-sequence') || types.includes('text/cleo-material') || types.includes(SOURCE_ASSET_MIME)
            || types.includes(LANDSCAPE_GEOMETRY_DRAG_MIME) || types.includes('text/cleo-terrain-material')
            || types.includes('text/cleo-tileset') || types.includes(SPRITE_EFFECT_DRAG_MIME) || carriesScan(types) || carriesVideo(types) || twoD) {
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

        // A tileset makes a sprite of its first tile, flat in 2D and facing the camera in 3D.
        const tilesetId = e.dataTransfer.getData('text/cleo-tileset');
        if (tilesetId) {
            e.preventDefault();
            const asset = tilesets.find(t => t.id === tilesetId);
            if (asset) placeSprites([asset], dropParent, point, viewDimension);
            return;
        }

        // Image files on the 2D view: through the image review, then a sprite of each sprite or sheet made, side
        // by side from the drop point (if Studio is still on the tab it was dropped on).
        if (viewDimension === '2D' && e.dataTransfer.files.length) {
            e.preventDefault();
            const images = Array.from(e.dataTransfer.files).filter(isImageFile);
            if (!images.length) { Logger.info('Only images make sprites here: models come in through Assets', 'Studio'); return; }
            const drop = { tabId: activeTabId, parent: dropParent, point };
            void importImages(images).then(made => {
                if (liveRef.current.activeTabId !== drop.tabId) return;
                placeSprites(made.flatMap(m => (m.tileset ? [m.tileset] : [])), drop.parent, drop.point, '2D');
            });
            return;
        }

        // A texture on the 2D view: a sprite of the whole image, through the tileset that already cuts it whole or
        // a new one sized by the scene's pixels per unit.
        const textureId = viewDimension === '2D' ? textureIdOfAssetDrag(e.dataTransfer.getData('text/cleo-asset')) : null;
        if (textureId) {
            e.preventDefault();
            const existing = wholeImageTilesetOf(tilesets, textureId);
            if (existing) { placeSprites([existing], dropParent, point, '2D'); return; }
            const drop = { tabId: activeTabId, parent: dropParent, point, ppu: sceneArtPpu(editorScene, twoDOf(projectSettings)) };
            void awaitTextureImage(textureId).then(image => {
                if (!image) { Logger.warn(`"${textureId}" has no image to make a sprite of`, 'Studio'); return; }
                if (liveRef.current.activeTabId !== drop.tabId) return;
                const asset = buildWholeImageTileset(textureId, image.naturalWidth, image.naturalHeight, drop.ppu);
                asset.thumbnail = renderTilesetThumbnail(asset) ?? undefined;
                addTileset(asset);
                placeSprites([asset], drop.parent, drop.point, '2D');
            });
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

        // A landscape material dropped on a landscape: the landscape is painted with it, as its Layers panel would.
        const terrainMaterialId = e.dataTransfer.getData('text/cleo-terrain-material');
        if (terrainMaterialId) {
            e.preventDefault();
            const asset = terrainMaterials.find(m => m.id === terrainMaterialId);
            if (!asset) return;
            if (!hit?.landscape) { Logger.info('Drop a landscape material on a landscape to paint it with it', 'Studio'); return; }
            if (assignLandscapeMaterial(hit.landscape.terrain, 'base', asset)) {
                eventEmitter.emit('TERRAIN_EDITED', hit.landscape.id);
                eventEmitter.emit('SCENE_CHANGED');
            }
            return;
        }

        // A Landscape Geometry dropped in the scene: a landscape of its shape, following it, under the cursor, painted
        // with its landscape material (utils/landscapeGeometry.ts).
        const geometryId = e.dataTransfer.getData(LANDSCAPE_GEOMETRY_DRAG_MIME);
        if (geometryId) {
            e.preventDefault();
            const asset = landscapeGeometries.find(g => g.id === geometryId);
            if (!asset) return;
            const node = new LandscapeNode(asset.name, new Terrain(landscapeConfigFor(asset)));
            const material = asset.defaultMaterialId ? terrainMaterials.find(m => m.id === asset.defaultMaterialId) : undefined;
            // The material first: its paint-only slots are what the shape's masks are written into, by slot id.
            if (material) assignLandscapeMaterial(node.terrain, 'base', material, { skipAutoGenerate: true });
            linkLandscape(node.terrain, asset);
            if (material && allTerrainFoliageRules(node.terrain.layerStack.base.material).length) node.terrain.generateFoliageEverywhere();
            dropParent.addChild(node);
            if (point) node.setPosition([point[0], 0, point[2]]);
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', node.id);
            return;
        }

        // A point cloud or a splat capture: a node showing it, at the origin -- a scan keeps the positions it was
        // measured at, so the cursor's point is ignored, as a sequence's is.
        const scan = scanOfDrop(e.dataTransfer);
        if (scan) {
            e.preventDefault();
            const asset = (scan.kind === 'pointCloud' ? pointClouds : scan.kind === 'volumeScan' ? volumeScanAssets : splatAssets).find(a => a.id === scan.id);
            if (!asset) return;
            const node = scanNodeFor(scan.kind, asset.id, asset.name);
            dropParent.addChild(node);
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', node.id);
            return;
        }

        // A video: a Video Screen of its shape standing where it is dropped, playing it. In UI mode a UI Video instead,
        // at the cursor in the UI it went into, as a UI element from the Add section lands.
        const videoId = videoOfDrop(e.dataTransfer);
        if (videoId) {
            e.preventDefault();
            const asset = videoAssets.find(v => v.id === videoId);
            if (!asset) return;
            const intoUi = editorMode === 'ui';
            const node = nodeForDroppedVideo(asset, intoUi);
            if (intoUi) {
                resolveUIParent(dropParent, { editorScene, eventEmitter, treeRoot: dropParent, copiesLock: copyLockApplies(editorMode, editingTemplate),
                                              dimension: viewDimension, twoD: twoDOf(projectSettings) }, node).addChild(node);
                const at = clientToUI(e.clientX, e.clientY);
                if (at && node instanceof UINode) placeUIAt(node, at.x, at.y);
            } else {
                dropParent.addChild(node);
                if (point) placeNewAt(node, point, dropParent);
            }
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', node.id);
            return;
        }

        const newNodeId = e.dataTransfer.getData(NEW_NODE_MIME);
        if (newNodeId) {
            e.preventDefault();
            const item = findAddItem(newNodeId);
            if (!item) return;
            const dropX = e.clientX, dropY = e.clientY;
            addItemTo(item, dropParent, { editorScene, eventEmitter, treeRoot: dropParent, copiesLock: copyLockApplies(editorMode, editingTemplate),
                                          dimension: viewDimension, twoD: twoDOf(projectSettings) })
                .then(node => {
                    noteAdded(item.id);
                    // A screen element dropped in UI mode lands at the cursor, in the UI it went into.
                    if (editorMode === 'ui' && node instanceof UINode) {
                        const at = clientToUI(dropX, dropY);
                        if (at) placeUIAt(node, at.x, at.y);
                        return;
                    }
                    // Sky/clouds fill the scene — a world position is meaningless for them.
                    if (point && item.placeable !== false) placeNewAt(node, point, dropParent);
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

        // A sprite effect stands where it is dropped, playing the effect (a Sprite Effect node linked to it).
        const spriteEffectId = e.dataTransfer.getData(SPRITE_EFFECT_DRAG_MIME);
        if (spriteEffectId) {
            e.preventDefault();
            const asset = spriteEffects.find(x => x.id === spriteEffectId);
            if (!asset) return;
            const node = new SpriteEffectNode(asset.name);
            linkSpriteEffectToNode(node, asset.id);
            dropParent.addChild(node);
            if (point) placeNewAt(node, point, dropParent);
            eventEmitter.emit('SCENE_CHANGED');
            eventEmitter.emit('SELECT_NODE', node.id);
            return;
        }

        const modelId = e.dataTransfer.getData('text/cleo-model');
        if (modelId) {
            e.preventDefault();
            const asset = models.find(m => m.id === modelId);
            if (!asset) return;
            // Alt-dropped: an instance of it (instancedModels/placeInstanced.ts) -- added to the selected Instanced Model of
            // that model, or a new Instanced Model standing where it was dropped.
            if (e.altKey && (editorMode === 'scene' || editorMode === 'template')) {
                const hit = dropHitAt(e.clientX, e.clientY);
                placeInstancedModelAsset({ scene: editorScene, emitter: eventEmitter, history, models, materials },
                    asset, dropParent, hit?.point ?? null, selectedNodeObject);
                return;
            }
            try {
                const newId = placeModelAsset({ editorScene, editorMode, eventEmitter, materials, models, animations, adoptRigController, rigs,
                    templateRoot: editingTemplate && templateRootId ? editorScene.getNodeById(templateRootId) : null },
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
            {/* Logger.debug(...) toasts, bottom-left, in every editor mode, right of the view axes. Self-expires after 10s. */}
            <DebugOverlay left={viewAxesShown ? VIEW_AXES_SIZE + 16 : 8} />
            {/* A frame and a header over each pane while the viewport is split. Renders nothing otherwise. */}
            {overRender && <PaneFrames panes={panes} />}
            {isolated && overRender && !isPlayMode && (
                <button data-cleo-overlay type='button' onMouseDown={e => e.stopPropagation()}
                    onClick={() => endIsolation(quietly)}
                    title={`Isolated: only the selection is drawn. Click, or press ${chordLabel('isolate')}, to show everything again`}
                    className='absolute top-2 left-1/2 -translate-x-1/2 z-20 inline-flex h-7 items-center gap-1 rounded-md border border-primary bg-surface-raised/90 px-2 text-primary shadow'>
                    <IsolateIcon />
                </button>
            )}
            {marquee && <div className='pointer-events-none absolute z-30 border border-primary bg-primary/10'
                             style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }} />}
            {/* Drives the renderer's skeleton overlay from every skinned model in the scene when the
                Skeletons debug toggle is on (self-gates off in animation mode, where AnimationSkeletonTool
                owns the overlay). Renders nothing itself. */}
            <DebugSkeletonOverlay />
            {/* A card over each model that plays an animation, while the application runs and the eye menu's
                Animation cards Runtime switch is on. Self-gates. */}
            <AnimationCardsOverlay />
            {/* A card beside the selected camera showing what it shows, as the application will draw it (the eye
                menu's Camera preview). Self-gates. */}
            {overRender && <CameraPreviewOverlay />}
            {/* The pointer resting on a node in the scene or a template outlines it and opens a card on it
                (Options ▸ Studio ▸ Viewport ▸ Hover cards). */}
            {overRender && !isPlayMode && (editorMode === 'scene' || editorMode === 'template') && prefs.hoverCards
                && <NodeHoverCard viewportRef={viewportRef} />}
            {/* Floating top-right overlays: the debug-visibility menu + gizmo-mode toggle sit to the
                left of the 2D/3D switch. Hidden during play; options mode holds the perf HUD instead.
                The container is gated on `overRender`, so a mode that owns the whole panel shows none of
                it — each control below only states what is true of IT beyond that. */}
            {overRender && <div data-cleo-overlay className='absolute top-2 right-2 z-20 flex items-center gap-2'>
                {/* The material previews' own control: what the material is drawn on. */}
                {(editorMode === 'material' || editorMode === 'terrainMaterial') && !isPlayMode && (
                    <PreviewShapeSwitch kind={editorMode} />
                )}
                {/* Play in fullscreen, where the application takes every key (Ctrl+W included). Web only. */}
                {isPlayMode && !isSimulating && canPlayFullscreen() && <PlayFullscreenButton target={viewportRef} />}
                {/* The debug menu stays available during play so Runtime toggles can be flipped live. */}
                {editorMode !== 'options' && editorMode !== 'material' && editorMode !== 'terrainMaterial' && (
                    <DebugVisibilityMenu />
                )}
                {showGizmoTools && <>
                    <GizmoModeControls mode={gizmoMode} space={gizmoSpace} onMode={setGizmoMode} onSpace={setGizmoSpace} blocked={blocked2D} />
                    {(editorMode === 'scene' || editorMode === 'template') && <PivotSnapControls twoD={viewDimension === '2D'} />}
                </>}
                {/* Splitting is a Scene and Landscape mode, 3D-view thing; elsewhere the saved layout waits. */}
                {PANE_MODES.includes(editorMode) && !isPlayMode && viewDimension === '3D' && <PaneLayoutSelect panes={panes} />}
                {!editingTemplate && editorMode !== 'material' && editorMode !== 'terrainMaterial' && editorMode !== 'options' && !isPlayMode && (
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
                selectedNodeId={editingShape || partGizmoOff || instanceToolNode || lockedPart ? null : (instanceGizmo.proxyId ?? pivotProxyId ?? selectedNode)}
                onTransformChange={handleTransformChange}
                viewportRef={viewportRef}
                duplicates
                mode={effectiveGizmoMode2D(gizmoMode, blocked2D)}
            />}
            {collisionShapes && <CollisionGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {/* Which way the world's axes point from the camera, bottom-left; click one to look along it. */}
            <ViewAxesWidget instance={instance} scene={editorScene} viewportRef={viewportRef} selectedNode={selectedNode}
                enabled={viewAxesShown} />
            {/* The 2D view's zoom (100% = art pixels 1:1) and the point under the cursor, bottom-right; click for 1:1. */}
            <ZoomReadout instance={instance} scene={editorScene} ppu={artPpuOfView} selectedNode={selectedNode}
                enabled={overRender && !isPlayMode && viewDimension === '2D' && (editorMode === 'scene' || editorMode === 'template' || editorMode === 'tilemap')}
                raised={editorMode === 'tilemap'} />
            {/* How many metres a length on screen is, at the depth the view is centred on, bottom-right: scale stays
                readable with the grid hidden. */}
            {overRender && !isPlayMode && (editorMode === 'scene' || editorMode === 'template') &&
                <ViewScaleBar instance={instance} viewportRef={viewportRef} raised={viewDimension === '2D'} />}
            {/* Each 2D room's name at its top-left corner, where a click selects it; with the Studio icons. */}
            <RoomLabels2D instance={instance} scene={editorScene} viewportRef={viewportRef}
                enabled={!!overRender && !isPlayMode && viewDimension === '2D' && visibility.icons.editor
                    && (editorMode === 'scene' || editorMode === 'template' || editorMode === 'tilemap')} />
            {/* A directional light turning, from anywhere: where it shines from, in the top-left of the view. */}
            <SunDirectionWidget instance={instance} scene={editorScene} viewportRef={viewportRef} emitter={eventEmitter}
                selectedNode={selectedNode} canAim={light => !(editorMode === 'scene' && isLockedInCopy(light))}
                enabled={overRender && !isPlayMode && (editorMode === 'scene' || editorMode === 'template')} />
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
            {/* The 2D view's rects: a room's, a 2D collider's, body's and trigger's, a Camera 2D's frame and dead zone,
                and a sprite's quad in Scale mode. */}
            {collisionShapes && !editingShape && <Rect2DGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
                snapFor={snap2DFor}
                twoD={viewDimension === '2D'}
            />}
            {/* A Line's points, and a blade Trail's two ends, in either view. */}
            {collisionShapes && !editingShape && <LineGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
                snapFor={snap2DFor}
                twoD={viewDimension === '2D'}
            />}
            {/* A Water node's rivers, lakes, boxes and oceans: points, banks, faces. */}
            {collisionShapes && !editingShape && <WaterGizmo
                selectedNodeId={selectedNode}
                viewportRef={viewportRef}
            />}
            {instanceToolNode && <InstanceTool viewportRef={viewportRef} nodeId={instanceToolNode} />}
            {editorMode === 'tilemap' && <>
                <TilemapBrush viewportRef={viewportRef} />
                <TilemapToolbar />
            </>}
            {editorMode === 'model' && <>
                <ClothBrush viewportRef={viewportRef} />
                <ClothWeightOverlay />
                <ModelPartsViewport viewportRef={viewportRef} handlers={modelPartsRef} />
            </>}
            {editorMode === 'landscape' && <>
                <LandscapeBrush viewportRef={viewportRef} />
                <LandscapeToolbar />
            </>}
            {/* The Animator's preview: the graph is a dock panel of its own beside this one (animGraph), so the
                character plays here while the graph is edited, and the transport's Test runs the graph on it. */}
            {editorMode === 'stateMachine' && <>
                {/* The bones only while a pose is edited (its joints are what the pose gizmo turns): otherwise the
                    character is what the Animator shows. */}
                <AnimationSkeletonTool viewportRef={viewportRef} visible={!!poseEdit.editing} />
                <AnimationPlayer />
                <SocketPreviews />
                {/* The pose mode's gizmo: turns a bone of the pose being edited (Poses, in the inspector). */}
                <PoseGizmo viewportRef={viewportRef} />
            </>}

            {/* A rig tab, in either of its views: the Character Animation workspace's Overview (the character playing,
                as it is) and its Skeleton part (the bones drawn and picked, sockets, poses, ragdoll and reactions). One
                block, so the transport stays mounted across a switch between the two: remounting it would stop the clip
                and put the character in bind pose. */}
            {(editorMode === 'rig' || editorMode === 'animOverview') && <>
                <AnimationPlayer />
                <SocketPreviews />
            </>}
            {/* The Skeleton part draws the same bone overlay as the Animator, over a preview character rather than the
                model a node happened to select. */}
            {editorMode === 'rig' && <>
                <AnimationSkeletonTool viewportRef={viewportRef} />
                {/* Sockets are authored here: their preview models ride on them, and the gizmo drags
                    the one selected in the Sockets panel. */}
                <SocketGizmo viewportRef={viewportRef} />
                <PoseGizmo viewportRef={viewportRef} />
                {/* The rig's ragdoll: colliders and joint limits on the preview, and its test fall. */}
                <RagdollPreview />
                {/* Its reactions' test bench: scenarios, the mouse's shots and shoves, overlays. */}
                <ReactionBench viewportRef={viewportRef} />
            </>}

            {/* The blend space and the Clips part show the character as it moves, without its bones: the bones are the
                Skeleton part's subject. Neither mounts AnimationPlayer: the Clips part's transport is a dock panel
                (`clipTimeline`) and the blend space's is under its plot; two transports would fight over one animator. */}
            {editorMode === 'animationField' && <SocketPreviews targetId={animationFieldTargetId} />}
            {/* The Clip Player plays a clip on an editor-owned preview character; nothing in its scene is
                edited, so the scene gizmo stays off here too (`showGizmo`). */}
            {editorMode === 'animation' && <SocketPreviews />}
        </div>
    );
}