import { mat4 } from 'gl-matrix';
import { Geometry } from '../../core/geometry';
import { isEditorOnlyNode } from '../../core/scene/editorNodes';
import { ModelNode } from '../../core/scene/nodes/modelNode';
import { SpriteNode } from '../../core/scene/nodes/spriteNode';
import { Scene } from '../../core/scene/scene';
import type { Node } from '../../core/scene/nodes/node';
import { Mesh } from '../mesh';
import type { RenderPassEncoder } from '../rhi/device';
import { device } from '../rhi/deviceHandle';
import type { Buffer as RhiBuffer, RenderTarget } from '../rhi/resources';
import { OVERLAY_BLEND, OVERLAY_COMPOSITE_BLEND, BufferUsage } from '../rhi/types';
import type { BlendState, DepthStencilState } from '../rhi/types';
import { drawRanges } from '../modelSplit';
import { ModelDraw } from './modelDraw';
import type { MaterialDrawState } from './modelDraw';
import { DEPTH_ALWAYS, DEPTH_TEST, DEPTH_WRITE, PipelineMemo } from './pipelineCache';
import { GridProgram, OverlayCompositeProgram, OutlineProgram, FORWARD_PROGRAMS, BasicInstancedProgram, ReferenceBackdropProgram } from './programs';
import type { SkeletonOverlay } from './settingsTypes';
import type { Texture } from '../texture';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import type { PipelineCache } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { MaterialBinder } from './materialBinder';
import type { ViewProjection } from './viewProjection';
import type { PostEffects } from './postEffects';
import type { DecalSubsystem, GiSubsystem } from './featureSubsystems';
import type { Sprite2DPasses } from './sprites2d';
import { ShaderManager } from '../systems/shaderManager';
import type { FullscreenPasses } from './fullscreenPasses';
import type { GIVolumeNode } from '../../core/scene/nodes/giVolumeNode';
import type { Camera } from '../../core/camera';
import type { LightNode } from '../../core/scene/nodes/lightNode';
import type { AreaLight, PointLight, Spotlight } from '../lighting';
import type { RenderSubsystems } from './subsystems';
import { collectFoliageLayers } from './foliageLayers';
import type { FoliageLayer } from '../../terrain/foliage';
import {
    CULL_OCCLUDED, CULL_OUTSIDE, FRUSTUM_EDGES, GHOST_MESH_TRIANGLE_LIMIT, GHOST_OCCLUDED_COLOR, GHOST_OPACITY,
    GHOST_OUTSIDE_COLOR, boxMatrix, coneMatrix, edgeIndices, frustumCorners, segmentMatrix, sphereMatrix,
    unitBoxLines, unitConeLines, unitSegmentLines, unitSphereLines, type CullVerdict, type LineGeometry,
} from './cullGhosts';

/** What EditorOverlays reads from the renderer that owns it: its own state, not another subsystem's. */
export interface EditorOverlaysHost {
    readonly thumbnailMode: boolean;
    /** The node Studio has selected (Renderer.setSelectedNodes' primary), for the GI probe overlay. */
    readonly selectedNodeId: string | null;
    /** Every selected node, the primary among them (Renderer.setSelectedNodes). */
    readonly selectedNodeIds: ReadonlySet<string>;
    /**
     * The selection as parts (Renderer.setSelectedParts): some of a model's sub-meshes rather than its whole
     * subtree. Null when the selection is plain nodes.
     */
    readonly selectedParts: { parts: readonly SelectedPart[]; primary: SelectedPart | null } | null;
    /** The part under Studio's pointer (Renderer.setHoveredPart), outlined thinner; null for none. */
    readonly hoveredPart: SelectedPart | null;
    /** The GI Volumes, which draw their own probes (they hold the atlases the spheres are lit from). */
    readonly gi: GiSubsystem;
}

/**
 * Studio's chrome, drawn into its own overlay layer after the scene and composited after the
 * post chain, so no post pass ever sees it: the infinite grid, helper wireframes, gizmos, the
 * skeleton overlay, and the selection silhouette mask the outline pass reads. Split out of Renderer.
 */
/**
 * What the selection outline draws for the selected node `root`: every visible model and sprite in its subtree,
 * so a template instance (a plain node over two models, say) is outlined as one shape. A hidden branch is left out
 * whole (an inactive LOD level, a node switched off, one past its draw distance), and so are shadow-only nodes,
 * landscape chunks and editor chrome (a body's collider wireframe is a CHILD of the node it follows), except the
 * viewport icons standing for nodes in it (SpriteNode.editorIcon), so a selected GI volume's icon is outlined.
 * A node with neither a mesh nor a sprite but a box of its own ({@link BoxOutlined}) is outlined as that box.
 */
export function selectionDrawables(root: Node | null | undefined): { models: ModelNode[]; sprites: SpriteNode[]; boxes?: Node[] } {
    const models: ModelNode[] = [];
    const sprites: SpriteNode[] = [];
    const boxes: Node[] = [];
    const walk = (node: Node) => {
        // A branch that is not drawn is left out whole; a node the editor hid on its own (Node.editorHidden,
        // a model tab's hidden part) is left out alone, its children answering for themselves.
        if (!node.branchVisible) return;
        if (isEditorOnlyNode(node)) {
            if (node instanceof SpriteNode && node.editorIcon && node.visible) sprites.push(node);
            return;
        }
        if (node.visible) {
            if (node instanceof ModelNode) {
                if (!node.shadowOnly && !node.isTerrainChunk) models.push(node);
            } else if (node instanceof SpriteNode) {
                if (!node.shadowOnly) sprites.push(node);
            } else if (typeof (node as Node & BoxOutlined).selectionBox === 'function') {
                boxes.push(node);
            }
        }
        for (const child of node.children) walk(child);
    };
    if (root) walk(root);
    return boxes.length ? { models, sprites, boxes } : { models, sprites };
}

/**
 * A node the selection outlines as a box, because what it draws is no mesh the mask could redraw (a scan of millions of
 * points). Duck-typed: those nodes belong to optional features.
 */
export interface BoxOutlined {
    /** The world matrix that makes a unit cube round the origin the node's box, into `out`; null when it has none yet. */
    selectionBox?(out: mat4): mat4 | null;
}

/**
 * What the selection outline draws, split by how it is outlined: see {@link selectionDrawableSets}. `ranges`
 * narrows a model to some of its sub-meshes (by index); a model not in it is drawn whole.
 */
export interface SelectionDrawables { models: ModelNode[]; sprites: SpriteNode[]; boxes?: Node[]; ranges?: Map<ModelNode, readonly number[]> }

/**
 * A selected PART of a model (Renderer.setSelectedParts): node `nodeId` with everything under it, or, given
 * `submeshes`, only those sub-meshes (index ranges) of that model node.
 */
export interface SelectedPart { nodeId: string; submeshes?: readonly number[] }

/** {@link selectionDrawables} for parts: a whole part draws its subtree; a sub-mesh part just its ranges. */
function partDrawables(scene: Scene, part: SelectedPart, into: SelectionDrawables, seen: Set<object>): void {
    const node = scene.getNodeById(part.nodeId);
    if (!node) return;
    if (part.submeshes && node instanceof ModelNode) {
        if (!node.visible || seen.has(node)) return;
        const ranges = into.ranges ?? (into.ranges = new Map());
        const had = ranges.get(node);
        if (!had) into.models.push(node);
        const merged = new Set([...(had ?? []), ...part.submeshes]);
        ranges.set(node, [...merged].sort((a, b) => a - b));
        return;
    }
    const { models, sprites } = selectionDrawables(node);
    for (const m of models) if (!seen.has(m)) {
        seen.add(m);
        // A whole part covers any sub-mesh of it listed before.
        if (into.ranges?.delete(m)) continue;
        into.models.push(m);
    }
    for (const sp of sprites) if (!seen.has(sp)) { seen.add(sp); into.sprites.push(sp); }
}

/**
 * The outline of a part selection: the primary part's drawables and the other parts'. A sub-mesh of a model
 * can be on one side while another sub-mesh of the same model is on the other.
 */
export function partDrawableSets(scene: Scene, parts: readonly SelectedPart[], primary: SelectedPart | null)
    : { primary: SelectionDrawables; others: SelectionDrawables } {
    const samePart = (a: SelectedPart, b: SelectedPart | null) =>
        !!b && a.nodeId === b.nodeId && (a.submeshes ?? null)?.join(',') === (b.submeshes ?? null)?.join(',');
    const primarySet: SelectionDrawables = { models: [], sprites: [] };
    const others: SelectionDrawables = { models: [], sprites: [] };
    const seenPrimary = new Set<object>();
    if (primary) partDrawables(scene, primary, primarySet, seenPrimary);
    // What the primary draws whole is not drawn again among the others.
    const seenOthers = new Set<object>(seenPrimary);
    for (const part of parts) if (!samePart(part, primary)) partDrawables(scene, part, others, seenOthers);
    return { primary: primarySet, others };
}

/**
 * {@link selectionDrawables} for several selected nodes: the primary's (the node the inspector and gizmo act on,
 * outlined brightest) and everyone else's. A node under another selected node is drawn once, and on the
 * primary's side when the primary holds it. Ids that are not in `scene` are skipped.
 */
export function selectionDrawableSets(scene: Scene, ids: Iterable<string>, primaryId: string | null | undefined)
    : { primary: SelectionDrawables; others: SelectionDrawables } {
    const primaryRoot = primaryId ? scene.getNodeById(primaryId) : null;
    const primary = selectionDrawables(primaryRoot);
    const others: SelectionDrawables = { models: [], sprites: [] };
    const seen = new Set<Node>([...primary.models, ...primary.sprites, ...(primary.boxes ?? [])]);
    for (const id of ids) {
        if (id === primaryId) continue;
        const { models, sprites, boxes } = selectionDrawables(scene.getNodeById(id));
        for (const m of models) if (!seen.has(m)) { seen.add(m); others.models.push(m); }
        for (const s of sprites) if (!seen.has(s)) { seen.add(s); others.sprites.push(s); }
        for (const b of boxes ?? []) if (!seen.has(b)) { seen.add(b); (others.boxes ??= []).push(b); }
    }
    return { primary, others };
}

const isEmptySet = (set: SelectionDrawables) => set.models.length === 0 && set.sprites.length === 0 && !set.boxes?.length;

/**
 * Studio's selection sets with what a script outlines (Scene.setHighlight) added. With nothing of Studio's selected
 * (always, in a published application), the script's first node is the primary, its others the rest, and its hovered
 * node the hover; the outline takes the scene's `highlightColor`. Beside a Studio selection, the script's nodes join
 * the others and its hover stands in only for no Studio hover, all in Studio's colour. `color` is null for the
 * standard outline colour.
 */
export function withSceneHighlight(
    scene: Scene,
    sets: { primary: SelectionDrawables; others: SelectionDrawables; hover: SelectionDrawables },
): { primary: SelectionDrawables; others: SelectionDrawables; hover: SelectionDrawables; color: [number, number, number] | null } {
    const { selected, hovered } = scene.highlightIds;
    if (selected.length === 0 && !hovered) return { ...sets, color: null };
    const studioSelects = !isEmptySet(sets.primary) || !isEmptySet(sets.others);
    const studioHovers = !isEmptySet(sets.hover);
    let { primary, others, hover } = sets;
    if (selected.length > 0) {
        const scripted = selectionDrawableSets(scene, selected, studioSelects ? null : selected[0]);
        if (!studioSelects) ({ primary, others } = scripted);
        else {
            const seen = new Set<Node>([...primary.models, ...primary.sprites, ...others.models, ...others.sprites]);
            others = { ...others, models: [...others.models], sprites: [...others.sprites] };
            for (const m of [...scripted.primary.models, ...scripted.others.models]) if (!seen.has(m)) { seen.add(m); others.models.push(m); }
            for (const s of [...scripted.primary.sprites, ...scripted.others.sprites]) if (!seen.has(s)) { seen.add(s); others.sprites.push(s); }
        }
    }
    if (hovered && !studioHovers) {
        const { models, sprites } = selectionDrawables(scene.getNodeById(hovered));
        hover = { models, sprites };
    }
    const color = !studioSelects && !studioHovers ? scene.highlightColor : null;
    return { primary, others, hover, color };
}

/**
 * The mask values outlinePost.wgsl reads: the primary selection and the rest in red (1 and 0.6), the hovered part
 * in green. Drawn with {@link MASK_MAX_BLEND}, so a hovered part over a selected one keeps both.
 */
const MASK_PRIMARY = [1.0, 0.0, 0.0];
const MASK_OTHER = [0.6, 0.0, 0.0];
const MASK_HOVER = [0.0, 1.0, 0.0];
/** Per channel the larger of what is there and what is drawn: the selection's red and the hover's green add up. */
const MASK_MAX_BLEND: BlendState = {
    color: { srcFactor: 'one', dstFactor: 'one', operation: 'max' },
    alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'max' },
};

/** A grid's cells as Renderer.setGridSpacing takes them: their kind, and a hexagon's layout (cellMath's GridSpec). */
export interface GridShapeSpec {
    kind?: 'orthogonal' | 'isometric' | 'hexagonal';
    hexOrientation?: 'pointy' | 'flat';
    hexOffset?: 'odd-r' | 'even-r' | 'odd-q' | 'even-q';
    hexSide?: number;
}

/**
 * grid.wgsl's u_shape for cells `cellWidth` x `cellHeight`: x 0 square, 1 isometric, 2 hexagonal; y 1 flat-top; z 1 the
 * odd rows (columns) shifted; w the straight side, by default half the cell along the stacking axis, as
 * cellMath.normalizeGrid has it.
 */
export function gridShapeOf(spec: GridShapeSpec, cellWidth: number, cellHeight: number): [number, number, number, number] {
    const kind = spec.kind === 'isometric' ? 1 : spec.kind === 'hexagonal' ? 2 : 0;
    const flat = spec.hexOrientation === 'flat';
    const odd = flat ? spec.hexOffset !== 'even-q' : spec.hexOffset !== 'even-r';
    const side = Number.isFinite(spec.hexSide) && (spec.hexSide as number) > 0 ? spec.hexSide as number : (flat ? cellWidth : cellHeight) / 2;
    return [kind, flat ? 1 : 0, odd ? 1 : 0, side];
}

/** grid.wgsl's u_hover: the hovered cell's centre, the cells round it that glow (3 by default), on; off for none. */
export function gridHoverOf(point: readonly number[] | null, radiusCells: number = 3): [number, number, number, number] {
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return [0, 0, 0, 0];
    return [point[0], point[1], Number.isFinite(radiusCells) && radiusCells > 0 ? radiusCells : 3, 1];
}

export class EditorOverlays {
    private readonly _shaderManager = ShaderManager.Instance;
    /** Scratch for the foliage layers the culling view's ghosts walk (render/foliageLayers.ts). */
    private readonly _foliageLayers: FoliageLayer[] = [];
    /** A selected model's drawn transform, for the outline mask. */
    private readonly _maskModelScratch = mat4.create();

    constructor(private readonly _host: EditorOverlaysHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _materials: MaterialBinder,
                private readonly _projection: ViewProjection,
                private readonly _post: PostEffects,
                private readonly _decals: DecalSubsystem,
                private readonly _sprites: Sprite2DPasses,
                private readonly _fullscreen: FullscreenPasses,
                private readonly _modelDraw: ModelDraw,
                private readonly _sys: RenderSubsystems) {}

    // Set per frame by the first pass that opens the overlay layer (`_targets.overlay`): nothing drawn
    // means no clear and no composite, and a published build, which has no editor nodes, pays nothing.
    public overlayDrawn: boolean = false;

    // Editor infinite grid overlay (off in published builds; toggled by Studio)
    public gridEnabled: boolean = false;
    public gridPlane: 0 | 1 = 0; // 0 = XZ ground (3D), 1 = XY front (2D)
    /** The grid's primary cells (x, y) and where they start (z, w), in the plane's own axes (Renderer.setGridSpacing). */
    public gridCell: [number, number, number, number] = [1, 1, 0, 0];
    /** The grid's fine step (x, y), shown close up, and its coarse step (z, w), carrying the far view. */
    public gridFine: [number, number, number, number] = [0.1, 0.1, 10, 10];
    /**
     * The cells' shape (grid.wgsl u_shape): x 0 square, 1 isometric, 2 hexagonal; y hex 0 pointy-top, 1 flat-top;
     * z 1 the odd rows (columns) shifted, 0 the even; w the hexagon's straight side (Renderer.setGridSpacing).
     */
    public gridShape: [number, number, number, number] = [0, 0, 0, 0];
    /** Tilemap mode's hover glow: the hovered cell's centre (x, y), how many cells round it glow (z), on (w). */
    public gridHover: [number, number, number, number] = [0, 0, 0, 0];
    /** The hover glow's colour (rgb) and strength (a). */
    public gridHoverColor: [number, number, number, number] = [1, 0.9, 0.2, 1];

    // Editor skeleton overlay: drawn instanced + always-on-top in the gizmo pass (set by Studio).
    public skeletonOverlay: SkeletonOverlay | null = null;

    /** A reference picture behind the scene (Renderer.setReferenceBackdrop): its texture, placed and faded. */
    public referenceBackdrop: { texture: Texture; rect: [number, number, number, number]; opacity: number; flipX: boolean } | null = null;

    private readonly _giProbeNodes: GIVolumeNode[] = [];
    private _overlaySphereMesh: Mesh | null = null;
    private _overlayBoneMesh: Mesh | null = null;
    private _overlayRingMesh: Mesh | null = null;

    /** The helper and gizmo draws' last pipeline per material, and how they bind materials. */
    private readonly _pipelineMemo = new PipelineMemo();
    private readonly _drawState: MaterialDrawState = {
        targets: 1, depthStencil: DEPTH_TEST, blend: OVERLAY_BLEND, customMode: 'forward', frameLighting: true,
        terrainSelfShadow: false, envCube: null, memo: this._pipelineMemo,
    };

    // One instance buffer PER draw set, never one shared by all four — `_drawSkeletonOverlay` records
    // bones, joints, markers and the highlight into the same pass. Same rule as `GeometryPass._instanceBuffers`.
    private _overlayInstanceBuffers: (RhiBuffer | null)[] = [];

    /**
     * Editor-only infinite reference grid: one fullscreen quad whose fragment shader intersects a
     * per-pixel world ray with the origin plane. Depth-tested via gl_FragDepth, never depth-written.
     */
    private _renderGrid(): void {
        if (!this.gridEnabled) return;

        // `depthCompare` must be 'less-equal': the engine sets `gl.depthFunc(LEQUAL)` once at init and
        // never changes it, so a pipeline claiming 'less' drops every coplanar fragment.
        //
        // This drew into the scene buffer with a split blend whose alpha half ERASED the bloom mask
        // under each line — the one trick that kept the grid from glowing. It is gone with the buffer:
        // the overlay's alpha is coverage, so erasing it would erase the grid. Nothing here can bloom
        // any more regardless, because nothing here is in the image bloom reads.
        const pass = this._beginOverlayPass('grid');
        const pipeline = this._pipelines.fullscreen('grid', GridProgram, OVERLAY_BLEND,
            { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' });
        pass.setPipeline(pipeline);
        // The STABLE inverse, not `_view.invViewProj`: this pass builds a world ray from the uv rather than
        // unprojecting the depth buffer, and it draws after the TAA resolve, so a jittered ray would
        // shimmer the grid rather than antialias it. `u_viewProj` is unjittered for the same reason.
        this._shaderManager.setUniform('u_invViewProj', this._view.invViewProjStable);
        this._shaderManager.setUniform('u_viewProj', this._view.viewProj);
        this._shaderManager.setUniform('u_viewPos', this._view.camera.position);
        this._shaderManager.setUniform('u_plane', this._gridPlaneFor(this._view.camera));
        // Every frame, both: a program's uniforms stick, so a value left out would keep the last scene's spacing.
        this._shaderManager.setUniform('u_cell', this.gridCell);
        this._shaderManager.setUniform('u_fine', this.gridFine);
        this._shaderManager.setUniform('u_shape', this.gridShape);
        this._shaderManager.setUniform('u_hover', this.gridHover);
        this._shaderManager.setUniform('u_hoverColor', this.gridHoverColor);

        // Fade radius scales with zoom so the grid always reads as infinite. In perspective
        // that tracks the camera's distance to the plane; in ortho it tracks the frustum extent.
        let fadeFar: number;
        if (this._view.camera.type === 'orthographic') {
            const width = Math.abs(this._view.camera.right - this._view.camera.left);
            const height = Math.abs(this._view.camera.top - this._view.camera.bottom);
            fadeFar = Math.max(40, Math.max(width, height) * 2.0);
        } else {
            const h = Math.abs(this.gridPlane === 0
                ? this._view.camera.position[1]
                : this._view.camera.position[2]);
            fadeFar = Math.max(40, h * 25.0);
        }
        this._shaderManager.setUniform('u_fadeFar', fadeFar);

        this._passes.drawFullscreenAndEnd(pass);
    }

    /**
     * The reference picture behind the scene: one fullscreen pass at the far plane, LEQUAL against the
     * scene's live depth, so it shows only where nothing was drawn. First into the layer, so the grid and
     * every helper, gizmo and the skeleton draw over it. Never written to depth (the attachment is the
     * scene's). Only in the split viewport's main pane (FrameView.mainPane), whose framing it belongs to:
     * the editing view, or a preview pane flagged main.
     */
    private _renderReferenceBackdrop(): void {
        const b = this.referenceBackdrop;
        if (!b || !this._view.mainPane || b.opacity <= 0) return;
        const pass = this._beginOverlayPass('overlay.reference');
        const pipeline = this._pipelines.fullscreen('referenceBackdrop', ReferenceBackdropProgram, OVERLAY_BLEND,
            { format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less-equal' });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [b.texture]));
        this._shaderManager.setUniform('u_backdropRect', b.rect);
        this._shaderManager.setUniform('u_backdropParams', [b.opacity, b.flipX ? 1 : 0, 0, 0]);
        this._passes.drawFullscreenAndEnd(pass);
    }


    /**
     * Put the Studio overlay layer onto the resolved image.
     *
     * A SECOND pass on the surface target, with `clear: false` — the one genuinely new capability
     * here, and legal on both backends. WebGL2's surface target is a single reusable handle onto
     * framebuffer 0. WebGPU's `getCurrentTexture()` hands back the same texture for the rest of the
     * frame, the renderer holds one encoder for the whole frame, and two sequential render passes on
     * one colour attachment is ordinary. The surface has no depth view, so this is depth-less — the
     * same shape `_post.presentPass` is.
     *
     * The shader encodes to sRGB and nothing else. No exposure, no tone curve, no LUT: see the note
     * at the graph node in `_buildPostGraph`.
     */
    public overlayCompositePass(target?: RenderTarget): void {
        // Into the canvas, or a preview pane's own image (Renderer `_renderPreviews`).
        const pass = this._passes.beginFullscreenPass(target ?? this._passes.screenTarget(), 'overlay.composite', false);
        this._fullscreen.bind(pass, 'overlayComposite', OverlayCompositeProgram, [this._targets.overlay.colors[0]], OVERLAY_COMPOSITE_BLEND);
        this._passes.drawFullscreenAndEnd(pass);
    }

    /**
     * The overlay layer's colour with the SCENE's live depth attached — the same borrowing trick as
     * `TemporalPasses._velocityObjectsTarget`, and for the same reason: helper wireframes and icons must still be
     * occluded by the geometry in front of them, and that answer already exists.
     *
     * `_targets.scene.depth`, not `_temporal.depthSource()`: this draws in the same part of the frame the grid and
     * transparents do, testing against the live attachment rather than the snapshot taken for the
     * fullscreen passes. Never cached on the renderer — a resize deletes both textures and the device
     * evicts every target naming them.
     */
    private _overlayTarget(): RenderTarget {
        return device.createRenderTarget({
            label: 'overlay+depth',
            colorViews: [this._targets.overlay.colors[0].attachmentView],
            depthView: this._targets.scene.depth.attachmentView,
        });
    }

    /**
     * Open one of the overlay layer's sub-passes, clearing the colour on the first of the frame.
     *
     * Lazy so a frame that draws no chrome never touches the buffer at all, which is every frame of a
     * published build. Depth is emphatically NOT cleared: the attachment is the scene's, and the chrome is
     * occluded by what it holds. Only a solid helper writes it (`MaterialConfig.overlayDepthWrite`), which is
     * safe because this layer is the last thing every pipeline draws with it: sprites, particles and
     * transparents come before `renderEditorOverlay`, and every later reader (post, TAA, particle collision)
     * takes the snapshot `ForwardPass.copySceneDepth` made earlier. `present` binds the live one only for a
     * thumbnail's coverage, and a thumbnail draws no chrome.
     */
    private _beginOverlayPass(label: string): RenderPassEncoder {
        const clear = !this.overlayDrawn;
        this.overlayDrawn = true;
        return this._passes.beginFullscreenPass(this._overlayTarget(), label, clear, [0, 0, 0, 0], false);
    }

    /**
     * Draw the selection's silhouettes into the outline mask FBO, which `_post.outlinePass` turns into a
     * screen-space border: the primary node's in white, every other selected node's in grey, which the outline
     * draws in a darker shade (outlinePost.wgsl). No depth test or write, so an occluded selection is still
     * outlined. Draws exactly the models and sprites given: the callers pass {@link selectionDrawableSets} of
     * the selection, so a template instance whose root is a plain node is outlined as one shape. The others go
     * first, so the primary's white wins where two silhouettes overlap. Sets `_post.outlineActive`.
     * `hover` is the part under Studio's pointer, written to the mask's green channel for its own thinner
     * border; a model listed with `ranges` is drawn in those sub-meshes alone. A sub-mesh Studio hid
     * (ModelNode.hiddenSubmeshes) is never drawn.
     */
    public renderSelectionMask(primary: SelectionDrawables, others: SelectionDrawables = { models: [], sprites: [] },
                               hover: SelectionDrawables = { models: [], sprites: [] }): void {
        const hovering = hover.models.length > 0 || hover.sprites.length > 0;
        this._post.outlineHoverActive = hovering;
        this._post.outlineActive = primary.models.length > 0 || primary.sprites.length > 0 || !!primary.boxes?.length
            || others.models.length > 0 || others.sprites.length > 0 || !!others.boxes?.length || hovering;

        // Opened and cleared even with nothing selected, or a silhouette from the previous selection
        // survives. `clearValue`, not the standing clear colour: the mask wants transparent black.
        const pass = this._passes.beginFullscreenPass(this._post.outlineMaskFBO.renderTarget, 'outlineMask',
                                               true, [0, 0, 0, 0], false);
        if (this._post.outlineActive) {
            // Always on top and never blended: the silhouette must be visible through geometry that
            // occludes it, which is the whole point of an outline. Said as compare 'always' with writes
            // off, because WebGPU has no separate "depth test disabled".
            const depthAlways = DEPTH_ALWAYS;
            this._shaderManager.bind('outline');
            this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
            this._shaderManager.setUniform('u_projection', this._projection.rasterProjection(this._view.camera.projectionMatrix));

            // One pipeline per SOURCE material, never one for the pass: the buffer was interleaved for
            // whichever program the mesh was built for (Basic 20 bytes per vertex, PBR 56). `builtFor`
            // is `material.type` for SKINNED meshes too, not the `animated ? null` used elsewhere here.
            // Max-blended rather than written over: the selection lives in red and the hover in green, and a
            // pixel can hold both.
            const pipelineFor = (builtFor: string | null) => {
                const pipeline = this._pipelines.get('outline', OutlineProgram, {
                    depthStencil: depthAlways, vertex: 'model', builtFor, blend: MASK_MAX_BLEND,
                });
                pass.setPipeline(pipeline);
            };
            const drawWith = (mesh: Mesh, builtFor: string | null, model: mat4) => {
                pipelineFor(builtFor);
                this._shaderManager.setUniform('u_model', model);
                this._passes.recordDraw(pass, mesh, 0, 0);
            };
            // A model: whole, or the sub-meshes `only` lists, never one Studio hid. The mask draws raw vertices, so
            // a skinned model goes through its skin's matrix as the animator holds it (ModelNode.drawnTransform),
            // exact at rest: through the world matrix alone, a character bound in centimetres under a 0.01
            // armature had its outline a hundred times its size, far off.
            const drawModel = (node: ModelNode, only: readonly number[] | undefined) => {
                const model = node.model;
                const transform = model.geometry.quantizedFrame ? node.vertexTransform : node.drawnTransform(this._maskModelScratch);
                if (!only && !node.hiddenSubmeshes) { drawWith(model.mesh, model.vertexProgram, transform); return; }
                const ranges = drawRanges(model);
                pipelineFor(model.vertexProgram);
                this._shaderManager.setUniform('u_model', transform);
                for (const i of only ?? ranges.map((_, k) => k)) {
                    const r = ranges[i];
                    if (!r || node.isSubmeshHidden(i)) continue;
                    // One range drawn whole is the draw with no range at all.
                    if (ranges.length === 1) this._passes.recordDraw(pass, model.mesh, 0, 0);
                    else this._passes.recordDraw(pass, model.mesh, r.start, r.count);
                }
            };

            const drawSet = (set: SelectionDrawables, mask: number[]) => {
                this._shaderManager.setUniform('u_outlineColor', mask);
                for (const node of set.models) {
                    if (!node.initialized || !node.model) continue;
                    drawModel(node, set.ranges?.get(node));
                }

                // Sprites (preserving billboard constraints) through the quad the batched sprite pass draws: a
                // sprite's own mesh is only built for the per-sprite lit path. A viewport icon as it was laid out
                // (clamped, fanned out, or the "+n" badge of the stack it is collapsed into), so the outline sits on
                // the icon you see, and round: through its badge's disc, not the square its texture fills.
                for (const node of set.sprites) {
                    if (!node.sprite) continue;
                    const laidOut = node.editorIcon ? this._sprites.drawnIconMatrix(node) : null;
                    if (laidOut) drawWith(this._sprites.iconBadgeDisc, 'sprite', laidOut);
                    else drawWith(this._sprites.spriteQuad, 'sprite', this._sprites.spriteBillboardMatrix(node));
                }

                // A box for what no mesh stands for: the position-only cube, through the vertex layout it was built for.
                for (const node of set.boxes ?? []) {
                    const box = (node as Node & BoxOutlined).selectionBox?.(this._maskModelScratch);
                    if (box) drawWith(this._sys.sky.iblCubeMesh, 'irradiance', box);
                }
            };
            drawSet(hover, MASK_HOVER);
            drawSet(others, MASK_OTHER);
            drawSet(primary, MASK_PRIMARY);
        }
        this._passes.endFullscreenPass(pass);
    }

    /**
     * What this frame's selection mask draws, from the renderer's selection: its parts when Studio selected
     * parts (Renderer.setSelectedParts), else each selected node's subtree; and the hovered part. What a script
     * outlines (Scene.setHighlight) joins it, see {@link withSceneHighlight}, which also picks the outline's colour.
     */
    public selectionToDraw(scene: Scene): { primary: SelectionDrawables; others: SelectionDrawables; hover: SelectionDrawables } {
        const parts = this._host.selectedParts;
        const { primary, others } = parts
            ? partDrawableSets(scene, parts.parts, parts.primary)
            : selectionDrawableSets(scene, this._host.selectedNodeIds, this._host.selectedNodeId);
        const hovered = this._host.hoveredPart;
        const hover = hovered ? partDrawableSets(scene, [hovered], hovered).primary : { models: [], sprites: [] };
        const sets = withSceneHighlight(scene, { primary, others, hover });
        this._post.outlineColorOverride = sets.color;
        return sets;
    }

    /**
     * One overlay-layer mesh, through its own material program.
     *
     * Shared by the gizmo and helper sub-passes, which differ only in depth state — factoring it out
     * is what stops the "always on top" and "occluded by geometry" halves from drifting apart. Blend
     * is always `OVERLAY_BLEND`: the overlay buffer's alpha is coverage, and a draw that used the
     * scene's mask-preserving default would leave it at zero and composite invisibly.
     */
    private _drawOverlayNode(pass: RenderPassEncoder, node: ModelNode,
                             depthStencil: DepthStencilState): void {
        if (!node.visible) return;
        if (!node.initialized) node.initializeModel();

        const type = node.model.material.type;
        const reflection = FORWARD_PROGRAMS[type];
        // `depthNudge` is folded into the projection rather than set as its own uniform: a helper that
        // is coplanar with the surface it describes needs pulling toward the camera in NDC, and doing
        // it there costs one added constant instead of a shader variant. Zero for every other helper,
        // which then gets the raster projection untouched.
        const animated = this._modelDraw.beginModel(node, type, node.model.material.config.depthNudge ?? 0);
        this._shaderManager.setUniform('u_viewPos', this._view.camera.position);
        // Through the same material binder as the scene's own draws. A LIT helper (the camera gizmo is
        // Blinn-Phong) reads the frame's lights and shadow maps from group 3 like any forward draw.
        const state = this._drawState;
        state.depthStencil = depthStencil;
        this._modelDraw.drawMaterials(pass, node, type, reflection, animated, state);
    }

    /**
     * The Studio overlay layer: the grid, helper wireframes, helper icons, gizmos and the skeleton
     * overlay, all drawn into `_targets.overlay` instead of the scene buffer.
     *
     * This is the whole feature. None of it may reach the post chain — chrome that blooms, throws
     * lens-flare ghosts, blurs into depth of field or moves the auto-exposure meter is chrome that
     * lies about the image the artist is grading. Separating the buffer is the only way to say that
     * once, for every effect, rather than teaching each effect to recognise a gizmo.
     *
     * Three sub-passes on one target. Functionally one would do — depth state rides on the pipeline,
     * not the pass — but a GPU timestamp attaches to a pass, so collapsing them would erase the
     * `grid` and `gizmos` rows from the profiler.
     *
     * Order inside the buffer is back-to-front: grid, then helpers and icons over it, then gizmos on
     * top of everything.
     */
    public renderEditorOverlay(scene: Scene, helperNodes: ModelNode[], gizmoNodes: ModelNode[]): void {
        // A capture wants the asset and nothing else. `_applyPostProcessing` also returns before the
        // composite node is ever built, so this is belt and braces — but it is the cheap half. Nor the camera
        // preview card, which shows what the application will draw (FrameView.feed): no grid, icon or gizmo.
        if (this._host.thumbnailMode || this._view.feed) return;

        // The overlay buffer is DISPLAY-referred (composited after the post chain), so the programs it
        // shares with the scene — basic, sprites — draw here at pre-exposure 1, not the frame's.
        const sceneDrawPreExposure = this._view.drawPreExposure;
        this._view.drawPreExposure = 1;
        try {
            // A reference picture behind everything (an animator's video), under the grid.
            if (this.referenceBackdrop && this._passes.beginPass('overlay')) this._renderReferenceBackdrop();
            // Editor infinite grid, composited over the scene/skybox and occluded by geometry.
            if (this._passes.beginPass('grid')) this._renderGrid();

            const icons: SpriteNode[] = [];
            for (const node of scene.sprites) if (node.visible && isEditorOnlyNode(node)) icons.push(node);
            // Where each viewport icon draws this frame (its clamped size, fanned out from any on the same spot),
            // and what a click picks from (`Renderer.editorIconAt`): every frame, so icons switched off pick nothing.
            this._sprites.layoutEditorIcons(icons);

            const overlayDecals = this._decals.overlayDecals.length > 0;
            if ((helperNodes.length > 0 || icons.length > 0 || overlayDecals) && this._passes.beginPass('overlay')) {
                // Editor-only decals (the landscape brush) first, so helper wireframes draw over them.
                // Reconstructed with the STABLE inverse: this layer sits after the TAA resolve, and the
                // jittered one would make a projected cursor shimmer by a sub-pixel every frame.
                if (overlayDecals) {
                    const decalPass = this._beginOverlayPass('overlay.decals');
                    this._decals.drawColorDecals(decalPass, this._decals.overlayDecals, OVERLAY_BLEND, this._view.invViewProjStable, 1);
                    this._passes.endFullscreenPass(decalPass);
                }
                // Occluded by real geometry, exactly as these drew when they went through the G-buffer.
                // Solid helpers (`overlayDepthWrite`, the camera gizmo) first, writing depth so their own faces
                // hide each other and the wireframes behind them; then the rest, which only test. The attachment
                // is the scene's own, but nothing reads it after this layer (see `_beginOverlayPass`).
                const depthTested = DEPTH_TEST, depthWritten = DEPTH_WRITE;
                const pass = this._beginOverlayPass('overlay.helpers');
                for (const node of helperNodes)
                    if (node.model.material.config.overlayDepthWrite) this._drawOverlayNode(pass, node, depthWritten);
                for (const node of helperNodes)
                    if (!node.model.material.config.overlayDepthWrite) this._drawOverlayNode(pass, node, depthTested);
                // Icons are billboards and always transparent, batched like the scene's sprites
                // (`_sprites.drawOverlaySprites` handles the constraint and the screen-size cap).
                this._sprites.drawOverlaySprites(icons, pass);
                this._passes.endFullscreenPass(pass);
            }

            // GI Volume probes: occluded by the scene like the helpers, under the gizmos.
            const probeVolumes = this._giProbeVolumes(scene);
            if (probeVolumes.length > 0 && this._passes.beginPass('overlay')) {
                this._ensureOverlayMeshes();
                if (this._overlaySphereMesh) {
                    const pass = this._beginOverlayPass('overlay.giProbes');
                    this._host.gi.drawProbeOverlay(pass, probeVolumes, this._overlaySphereMesh, this._post.toneMapperId());
                    this._passes.endFullscreenPass(pass);
                }
            }

            // What the editing view culled, in a preview showing its culling (the split viewport's
            // culling view): occluded by the preview's scene like the helpers, under the gizmos.
            if (this._view.preview && this._view.previewCulling && this._passes.beginPass('overlay'))
                this._drawCullGhosts(scene);

            // Gizmos on top (also draws Studio skeleton overlay when set). Not a preview pane's: its
            // handles are sized for the editing view's camera, and only that view edits.
            const gizmos = this._view.preview ? EditorOverlays._NO_GIZMOS : gizmoNodes;
            if ((gizmos.length > 0 || this.skeletonOverlay) && this._passes.beginPass('gizmos'))
                this._renderGizmos(gizmos);
        } finally {
            this._view.drawPreExposure = sceneDrawPreExposure;
        }
    }

    private static readonly _NO_GIZMOS: ModelNode[] = [];

    // --- The culling view's ghosts (render/cullGhosts.ts) -------------------------------------------

    /** Unit line meshes, position only: a box, a segment, a sphere's three circles, a cone. */
    private _ghostBox: Mesh | null = null;
    private _ghostSegment: Mesh | null = null;
    private _ghostSphere: Mesh | null = null;
    private _ghostCone: Mesh | null = null;
    /** Per mesh geometry, its edges as a line mesh, and what it was built from. */
    private readonly _ghostEdges = new Map<Geometry, { mesh: Mesh; indices: unknown; vertexCount: number }>();
    /** Edge meshes replaced while a recorded draw may still use them, and the frame they were retired in. */
    private readonly _ghostRetired: { mesh: Mesh; frame: number }[] = [];
    /** This call's ghosts, per line mesh and per verdict (outside, occluded): 16 floats per instance. */
    private readonly _ghostSets = new Map<Mesh, [number[], number[]]>();
    /** Every set's matrices end to end, and the ONE buffer they go up in (each draw binds its own range). */
    private _ghostMatrices = new Float32Array(16 * 64);
    private _ghostInstances: RhiBuffer | null = null;
    private readonly _ghostScratch = new Float32Array(16);

    /** Free the ghosts' edge meshes: no pane shows the culling view any more. */
    public releaseCullGhosts(): void {
        for (const entry of this._ghostEdges.values()) entry.mesh.dispose();
        this._ghostEdges.clear();
        for (const r of this._ghostRetired) r.mesh.dispose();
        this._ghostRetired.length = 0;
        this._ghostSets.clear();
    }

    private static _lineMesh(g: LineGeometry): Mesh {
        const positions = new Float32Array(g.positions.length * 3);
        g.positions.forEach((p, i) => positions.set(p, i * 3));
        return new Mesh().create(positions, g.positions.length, Uint32Array.from(g.indices));
    }

    /**
     * A model's wireframe for its ghost: its triangles' edges, built once per geometry. Null where a box
     * says more: a landscape chunk (a dense grid), a skinned mesh (its edges would be the bind pose) or a
     * mesh over `GHOST_MESH_TRIANGLE_LIMIT` triangles.
     */
    private _ghostEdgeMesh(node: ModelNode): Mesh | null {
        const model = node.model;
        if (!model || node.isTerrainChunk || model.mesh.isAnimated) return null;
        const geometry = model.geometry;
        const indices = geometry.indices;
        if (!indices || indices.length < 3 || indices.length / 3 > GHOST_MESH_TRIANGLE_LIMIT) return null;
        const cached = this._ghostEdges.get(geometry);
        if (cached && cached.indices === indices && cached.vertexCount === geometry.vertexCount) return cached.mesh;
        // A draw recorded this frame may still reference the old mesh: retire it rather than free it now.
        if (cached) this._ghostRetired.push({ mesh: cached.mesh, frame: this._view.frameIndex });
        const mesh = new Mesh().create(geometry.getData(['position']), geometry.vertexCount, edgeIndices(indices));
        this._ghostEdges.set(geometry, { mesh, indices, vertexCount: geometry.vertexCount });
        return mesh;
    }

    private _ghost(mesh: Mesh, verdict: CullVerdict, matrix: ArrayLike<number>): void {
        let sets = this._ghostSets.get(mesh);
        if (!sets) { sets = [[], []]; this._ghostSets.set(mesh, sets); }
        const list = sets[verdict === CULL_OCCLUDED ? 1 : 0];
        for (let i = 0; i < 16; i++) list.push(matrix[i]);
    }

    /**
     * The split viewport's culling view, in a preview pane: what the EDITING view culled this frame, as
     * tinted line ghosts over this preview's scene (FrameView.previewCulling says which kinds). Amber is
     * outside that view (its frustum, or its light grid's depth range), violet hidden by an occluder, an
     * occlusion query or an occlusion volume.
     * - Frustum / Occlusion: each culled model as its wireframe (a box for landscape chunks, skinned and
     *   very dense meshes); with Frustum, the editing camera's frustum too.
     * - Foliage: each admitted cell that view left undrawn, as its box.
     * - Lights: each light it left out of its grid, as its reach: a sphere, or a spotlight's cone.
     * Only what this preview's own frustum sees. Depth-tested against the preview's scene, never written.
     */
    private _drawCullGhosts(scene: Scene): void {
        const shown = this._view.previewCulling;
        if (!shown) return;
        const visibility = this._sys.visibility;
        const frustum = visibility.frustum;
        const own = visibility.frustumCulling;
        for (let i = this._ghostRetired.length - 1; i >= 0; i--) {
            if (this._ghostRetired[i].frame >= this._view.frameIndex) continue;
            this._ghostRetired[i].mesh.dispose();
            this._ghostRetired.splice(i, 1);
        }
        const box = this._ghostBox ??= EditorOverlays._lineMesh(unitBoxLines());
        const segment = this._ghostSegment ??= EditorOverlays._lineMesh(unitSegmentLines());
        this._ghostSphere ??= EditorOverlays._lineMesh(unitSphereLines());
        this._ghostCone ??= EditorOverlays._lineMesh(unitConeLines());
        for (const sets of this._ghostSets.values()) { sets[0].length = 0; sets[1].length = 0; }
        const m = this._ghostScratch;

        if (shown.frustum || shown.occlusion) {
            for (const node of scene.models) {
                if (!node.visible || !node.initialized || !node.model || isEditorOnlyNode(node)) continue;
                const verdict = visibility.editingVerdict(node);
                if (!verdict || (verdict === CULL_OUTSIDE ? !shown.frustum : !shown.occlusion)) continue;
                const b = node.getBoundingBox();
                if (own && !frustum.intersectsAABB(b.min, b.max)) continue;
                const edges = this._ghostEdgeMesh(node);
                if (edges) this._ghost(edges, verdict, node.worldTransform);
                else { boxMatrix(m, 0, b.min, b.max); this._ghost(box, verdict, m); }
            }
        }
        const editing = visibility.editingCamera;
        if (shown.frustum && editing) {
            const corners = frustumCorners(editing);
            for (let e = 0; e < FRUSTUM_EDGES.length; e += 2) {
                const a = FRUSTUM_EDGES[e] * 3, b = FRUSTUM_EDGES[e + 1] * 3;
                segmentMatrix(m, 0, corners.subarray(a, a + 3), corners.subarray(b, b + 3));
                this._ghost(segment, CULL_OUTSIDE, m);
            }
        }
        if (shown.foliage) {
            for (const layer of collectFoliageLayers(scene, this._foliageLayers)) {
                const why = this._sys.foliage.cellCullReasons(layer);
                if (!why) continue;
                for (const cell of layer.cells) {
                    const verdict = why[cell.index] as CullVerdict;
                    if (!verdict || !cell.visible) continue;
                    if (own && !frustum.intersectsAABB(cell.min, cell.max)) continue;
                    boxMatrix(m, 0, cell.min, cell.max);
                    this._ghost(box, verdict, m);
                }
            }
        }
        if (shown.lights) {
            for (const [node, verdict] of this._sys.lighting.editingLightCull) this._ghostLight(node, verdict, m);
        }

        // Every set's matrices into one buffer, each draw bound at its own offset: two draws of one pass
        // must never read one buffer rewritten between them (on WebGPU the write lands before either).
        let floats = 0;
        for (const sets of this._ghostSets.values()) floats += sets[0].length + sets[1].length;
        if (floats === 0) return;
        if (this._ghostMatrices.length < floats) this._ghostMatrices = new Float32Array(Math.max(floats, this._ghostMatrices.length * 2));
        const all = this._ghostMatrices;
        let at = 0;
        for (const sets of this._ghostSets.values()) for (const list of sets) { all.set(list, at); at += list.length; }
        this._ghostInstances = device.reallocateBuffer(
            this._ghostInstances ?? device.createBuffer({ label: 'renderer.cullGhostInstances', size: 0,
                                                          usage: BufferUsage.VERTEX | BufferUsage.COPY_DST }),
            all.subarray(0, floats));

        const pass = this._beginOverlayPass('overlay.cullGhosts');
        this._shaderManager.bind('basicInstanced');
        // Position-only line meshes, so `shadowMap`'s single-attribute layout (see `_drawSkeletonOverlay`).
        const pipeline = this._pipelines.get('basicInstanced', BasicInstancedProgram, {
            cullMode: 'none', depthStencil: DEPTH_TEST, blend: OVERLAY_BLEND, topology: 'line-list',
            vertex: 'model+instance', builtFor: 'shadowMap',
        });
        pass.setPipeline(pipeline);
        this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
        this._shaderManager.setUniform('u_projection', this._projection.rasterProjection(this._view.camera.projectionMatrix));
        let offset = 0;
        for (const [mesh, sets] of this._ghostSets) {
            for (let k = 0; k < 2; k++) {
                const list = sets[k];
                if (list.length === 0) continue;
                // By hand, as the skeleton overlay does: uniforms are sticky across basic draws.
                this._materials.sync.invalidate(this._shaderManager.bound);
                this._shaderManager.setUniform('u_material.color', k === 1 ? GHOST_OCCLUDED_COLOR : GHOST_OUTSIDE_COLOR);
                this._shaderManager.setUniform('u_material.hasTexture', false);
                this._shaderManager.setUniform('u_material.opacity', GHOST_OPACITY);
                this._shaderManager.setUniform('u_material.intensity', 1.0);
                this._shaderManager.setUniform('u_material.hasMaskMap', false);
                this._shaderManager.setUniform('u_material.alphaCutoff', 0.0);
                pass.setBindGroup(0, this._bindGroups.fallbackGroup(pipeline));
                this._passes.recordInstancedDraw(pass, mesh, this._ghostInstances!, list.length / 16, offset * 4);
                offset += list.length;
            }
        }
        this._passes.endFullscreenPass(pass);
    }

    /** One light the editing view's grid left out, as its reach, when this preview's frustum sees it. */
    private _ghostLight(node: LightNode, verdict: CullVerdict, m: Float32Array): void {
        if (!node.visible) return;
        const frustum = this._sys.visibility.frustum, own = this._sys.visibility.frustumCulling;
        const p = node.worldPosition;
        if (node.type === 'spotlight') {
            const spot = node.light as Spotlight;
            const reach = spot.range, radius = reach * Math.tan(Math.min(89, spot.outerCutOff) * Math.PI / 180);
            if (own && !frustum.intersectsSphere(p[0], p[1], p[2], Math.hypot(reach, radius))) return;
            coneMatrix(m, 0, p, node.worldForward, reach, radius);
            this._ghost(this._ghostCone!, verdict, m);
            return;
        }
        let r: number;
        if (node.type === 'area') {
            const area = node.light as AreaLight;
            r = area.range + 0.5 * Math.hypot(area.width, area.height);
        } else {
            r = (node.light as PointLight).range;
        }
        if (!(r > 0) || (own && !frustum.intersectsSphere(p[0], p[1], p[2], r))) return;
        sphereMatrix(m, 0, p, r);
        this._ghost(this._ghostSphere!, verdict, m);
    }

    /**
     * The plane the grid lies in for `camera`: Studio's choice (`gridPlane`) for a perspective view; for
     * an orthographic one, the plane across its view axis -- the ground under a Top view, the front plane
     * facing a Front view, the side plane facing a Left or Right one (the split viewport's panes). The 2D
     * view looks along Z and so gets the front plane it always had.
     */
    private _gridPlaneFor(camera: Camera): 0 | 1 | 2 {
        if (camera.type !== 'orthographic') return this.gridPlane;
        const v = camera.viewMatrix;
        const x = Math.abs(v[2]), y = Math.abs(v[6]), z = Math.abs(v[10]);
        if (y >= x && y >= z) return 0;
        return z >= x ? 1 : 2;
    }

    /** The GI Volume whose probes show: the selected one, if it is on. Selecting a volume is how its probes are seen. */
    private _giProbeVolumes(scene: Scene): GIVolumeNode[] {
        const out = this._giProbeNodes;
        out.length = 0;
        const selected = this._host.selectedNodeId;
        if (!selected) return out;
        for (const node of scene.giVolumes) {
            if (node.enabled && node.id === selected) out.push(node);
        }
        return out;
    }

    private _renderGizmos(gizmoNodes: ModelNode[]): void {
        // Always on top: depth test off. Depth WRITES are off too, and that is a change — the pass
        // used to write into `_targets.scene.depth`, which it shares with the scene, so a gizmo silently
        // occluded every scene sprite drawn after it. Now that the overlay borrows the same attachment
        // the bug would be structural rather than incidental, so it goes. WebGPU has no separate
        // 'test off', hence compare 'always'.
        const pass = this._beginOverlayPass('gizmos');
        const depthAlways = DEPTH_ALWAYS;

        for (const node of gizmoNodes) this._drawOverlayNode(pass, node, depthAlways);

        // Editor skeleton overlay (instanced), also always-on-top.
        this._drawSkeletonOverlay(pass, depthAlways);

        this._passes.endFullscreenPass(pass);
    }

    private _ensureOverlayMeshes(): void {
        if (this._overlaySphereMesh && this._overlayBoneMesh) return;
        // Position-only base geometry (spheres/cubes may lack tangents); the instance matrices ride in
        // their own vertex buffer, slot 1 of the instanced pipeline.
        const build = (g: Geometry): Mesh => {
            const m = new Mesh();
            m.create(g.getData(['position']), g.vertexCount, g.indices);
            return m;
        };
        if (!this._overlaySphereMesh) this._overlaySphereMesh = build(Geometry.Sphere(8, 1));
        if (!this._overlayBoneMesh) this._overlayBoneMesh = build(Geometry.Cube(1, 1, 1));
        if (!this._overlayRingMesh) this._overlayRingMesh = build(EditorOverlays._ringGeometry(0.72, 1, 40));
    }

    /** A flat annulus in the XY plane, wound both ways so it shows from either side under back-face culling. */
    private static _ringGeometry(inner: number, outer: number, segments: number): Geometry {
        const positions: [number, number, number][] = [];
        const indices: number[] = [];
        for (let i = 0; i < segments; i++) {
            const a = (i / segments) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
            positions.push([c * inner, s * inner, 0], [c * outer, s * outer, 0]);
        }
        for (let i = 0; i < segments; i++) {
            const a = i * 2, b = a + 1, c = ((i + 1) % segments) * 2, d = c + 1;
            indices.push(a, b, d, a, d, c);   // front
            indices.push(a, d, b, a, c, d);   // back
        }
        return new Geometry(positions, positions.map(() => [0, 0, 1] as [number, number, number]),
            positions.map(() => [0, 0] as [number, number]), undefined, undefined, indices, false);
    }

    private _drawSkeletonOverlay(pass?: RenderPassEncoder, depthStencil?: DepthStencilState): void {
        const o = this.skeletonOverlay;
        if (!o) return;
        this._ensureOverlayMeshes();
        const sphere = this._overlaySphereMesh, bone = this._overlayBoneMesh;
        if (!sphere || !bone) return;

        this._shaderManager.bind('basicInstanced');
        // The overlay meshes carry position ONLY (see _ensureOverlayMeshes), so the buffer they were
        // built with is `shadowMap`'s single-attribute layout, not `basicInstanced`'s. Naming that as
        // `builtFor` is what keeps the stride at 12 rather than the unlit 20.
        const pipeline = pass ? this._pipelines.get('basicInstanced', BasicInstancedProgram, {
            cullMode: 'back',
            depthStencil,
            vertex: 'model+instance',
            builtFor: 'shadowMap',
        }) : null;
        if (pipeline) pass!.setPipeline(pipeline);
        this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
        this._shaderManager.setUniform('u_projection', this._projection.rasterProjection(this._view.camera.projectionMatrix));

        // `set` indexes this call's own buffer — see _overlayInstanceBuffers.
        const drawSet = (set: number, mesh: Mesh, matrices: Float32Array, count: number,
                         color: [number, number, number]) => {
            if (count <= 0) return;
            // Written by hand, not from a material: the block no longer holds what MaterialSync remembers.
            this._materials.sync.invalidate(this._shaderManager.bound);
            this._shaderManager.setUniform('u_material.color', color);
            this._shaderManager.setUniform('u_material.hasTexture', false);
            this._shaderManager.setUniform('u_material.opacity', 1.0);
            // Uniforms are sticky: whatever the last basic draw left in these would apply here too. An
            // unset `intensity` multiplies the colour by 0 -- the joints drew BLACK whatever colour
            // Studio asked for.
            this._shaderManager.setUniform('u_material.intensity', 1.0);
            this._shaderManager.setUniform('u_material.hasMaskMap', false);
            this._shaderManager.setUniform('u_material.alphaCutoff', 0.0);
            // Reassigned through the array, not a local: on WebGPU a grown buffer is a NEW one, and a
            // local alias would leave the next frame writing into a destroyed handle.
            let buf = this._overlayInstanceBuffers[set]
                ?? device.createBuffer({ label: `renderer.overlayInstances${set}`, size: 0,
                                         usage: BufferUsage.VERTEX | BufferUsage.COPY_DST });
            buf = this._overlayInstanceBuffers[set] =
                device.reallocateBuffer(buf, matrices.subarray(0, count * 16));
            if (!pipeline) return;
            // The overlay never sets `hasTexture`, so nothing here is sampled -- but every binding the
            // shader declares must still reference a texture of its own TYPE (a depth binding takes a
            // depth texture), or the group is rejected whole and the command buffer with it.
            pass!.setBindGroup(0, this._bindGroups.fallbackGroup(pipeline));
            this._passes.recordInstancedDraw(pass!, mesh, buf!, count);
        };

        // Bones first, joints over them, role markers above those, and the selection highlight last of all —
        // depth test is off in the gizmo pass, so the later draw simply wins where they overlap, and the one
        // thing you are pointing at should never be hidden by a label.
        drawSet(0, bone, o.boneMatrices, o.boneCount, o.boneColor);
        const joint = o.jointShape === 'ring' && this._overlayRingMesh ? this._overlayRingMesh : sphere;
        drawSet(1, joint, o.jointMatrices, o.jointCount, o.jointColor);
        if (o.markerMatrices && o.markerColor) drawSet(2, joint, o.markerMatrices, o.markerCount ?? 0, o.markerColor);
        if (o.highlightMatrix && o.highlightColor) drawSet(3, joint, o.highlightMatrix, 1, o.highlightColor);
    }
}
