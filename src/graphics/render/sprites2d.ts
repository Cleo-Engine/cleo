import { vec3, mat4 } from 'gl-matrix';
import { dissolveOf, packSpriteRecord, OBJECT_RECORD_FLOATS } from '../objectData';
import { quadClipRect, boxClipRect, CLIP_RECT_BOUNDED, CLIP_RECT_CULLED, screenSizeClampFactor, fanOutScreenIcons,
         screenIconGroups, screenIconBlock, damp, type ScreenIcon } from '../../core/math';
import { Geometry } from '../../core/geometry';
import { Mesh } from '../mesh';
import { Sprite } from '../sprite';
import { SpriteBatchPlanner, StableArgsort, type BatchBoundsFn } from '../spriteBatching';
import type { DepthBand } from '../tilemap/tileMesh';
import type { Camera } from '../../core/camera';
import { isEditorOnlyNode } from '../../core/scene/editorNodes';
import type { ParticleSystemNode } from '../../core/scene/nodes/particleSystemNode';
import { SpriteNode } from '../../core/scene/nodes/spriteNode';
import type { Node } from '../../core/scene/nodes/node';
import type { TilemapNode } from '../../core/scene/nodes/tilemapNode';
import { Scene } from '../../core/scene/scene';
// The tile types only: the meshes and their bounds come from the map itself (feature `world2d`).
import type { TileChunk } from '../tilemap/chunk';
import type { Tileset } from '../tilemap/tileset';
import type { Tilemap } from '../tilemap/tilemap';
import type { TilemapLayer } from '../tilemap/tilemapLayer';
import { frameStats } from '../renderStats';
import type { RenderPassEncoder } from '../rhi/device';
import type { RenderTarget } from '../rhi/resources';
import { DEFAULT_BLEND, SPRITE_ADDITIVE_BLEND, OVERLAY_BLEND } from '../rhi/types';
import type { BlendState } from '../rhi/types';
import { TextureManager } from '../systems/textureManager';
import { TilemapProgram, TilemapLitProgram, SpriteProgram, SpriteLitProgram } from './programs';
import { FLAT_2D_LIGHT_SCALE } from '../lighting';
import type { FrameView } from './frameView';
import type { FrameTargets } from './frameTargets';
import type { PassEncoder } from './passEncoder';
import { DEPTH_ALWAYS, DEPTH_TEST, PipelineMemo } from './pipelineCache';
import type { PipelineCache } from './pipelineCache';
import type { BindGroupCache } from './bindGroups';
import type { MaterialBinder } from './materialBinder';
import type { ViewProjection } from './viewProjection';
import type { ParticleSubsystem } from './featureSubsystems';
import { ShaderManager } from '../systems/shaderManager';
import { ModelDraw } from './modelDraw';
import type { RenderSubsystems } from './subsystems';
import type { RibbonSceneNode } from './ribbons';
import { gatherParticleLocalLight } from '../particles/particleLighting';

import type { Material } from '../material';

/**
 * The nearest a local light is taken to be from a lit sprite's pixels (spriteLit.wgsl `lightRadius`): half
 * the placed quad's smaller world extent. A six-way or flat lit sprite is a billboard standing for a volume
 * of smoke about as deep as it is wide, so a light inside it lights that depth of medium, not the single
 * pixel it happens to sit on.
 */
export function spriteLightRadius(m: mat4): number {
    const width = Math.hypot(m[0], m[1], m[2]);
    const height = Math.hypot(m[4], m[5], m[6]);
    return 0.5 * Math.min(width, height);
}

/** What Sprite2DPasses reads from the renderer that owns it: its own state, not another subsystem's. */
export interface Sprite2DPassesHost {
    /** The CSS height of the view being drawn: the canvas, or its pane in a split layout. */
    readonly viewCssHeight: number;
    readonly thumbnailMode: boolean;
}

/**
 * World units per CSS pixel at the point `m` places a quad's centre, in `camera`: by view depth in perspective,
 * by the view height in orthographic (2D zoom). 0 when it is behind the eye or the view has no height.
 */
export function spriteWorldPerPx(m: ArrayLike<number>, camera: Camera, cssHeight: number): number {
    if (!cssHeight) return 0;
    if (camera.type === 'orthographic') return Math.abs(camera.top - camera.bottom) / cssHeight;
    const v = camera.viewMatrix;
    const depth = -(v[2] * m[12] + v[6] * m[13] + v[10] * m[14] + v[14]);
    if (depth <= camera.near) return 0;
    return 2 * depth * Math.tan(camera.fov * Math.PI / 360) / cssHeight;
}

/**
 * Scales the 3×3 of a sprite's model matrix so the quad it places draws between `minCssPx` and `maxCssPx` tall
 * in `camera` (either 0 for no bound). CSS pixels against the canvas's CSS height (`cssHeight`), so the clamp
 * does not move with the render scale.
 */
export function clampSpriteScreenSize(m: mat4, minCssPx: number, maxCssPx: number, camera: Camera, cssHeight: number): void {
    const worldHeight = Math.hypot(m[4], m[5], m[6]);
    const worldPerPx = spriteWorldPerPx(m, camera, cssHeight);
    if (worldHeight <= 0 || worldPerPx <= 0) return;
    const k = screenSizeClampFactor(worldHeight / worldPerPx, minCssPx, maxCssPx);
    if (k === 1) return;
    for (let i = 0; i < 12; i++) if (i % 4 !== 3) m[i] *= k;
}

/** {@link clampSpriteScreenSize} with no minimum: at most `maxCssPx` tall. */
export function capSpriteScreenSize(m: mat4, maxCssPx: number, camera: Camera, cssHeight: number): void {
    clampSpriteScreenSize(m, 0, maxCssPx, camera, cssHeight);
}

/**
 * A Studio viewport icon as last drawn (SpriteNode.editorIcon): the node it stands for (the icon's parent), its
 * square on screen (CSS px, from the view's top-left) and its view depth. What `Renderer.editorIconAt` picks from.
 * A collapsed stack ({@link ICON_STACK_MIN}) is one entry with no owner, `count` icons in it; a lone icon's is 1.
 */
export interface DrawnEditorIcon {
    owner: Node | null; icon: SpriteNode; x: number; y: number; half: number; depth: number; count: number;
}

/** How far apart icons fanned out from one spot stand, in CSS pixels. */
const ICON_FAN_GAP = 4;
/**
 * How many icons on one spot collapse into a single "+n" badge until the pointer is over it: two still sit side
 * by side readably (a lamp and its probe), a crowd (the environment nodes at the origin, a village's lights seen
 * from across the map) is one badge that fans out under the pointer.
 */
export const ICON_STACK_MIN = 3;
/** How far past a fanned-out stack's block the pointer may stray, in CSS pixels, before it collapses again. */
const ICON_STACK_HOVER_PAD = 12;
/**
 * A viewport icon's round badge across its unit quad: Studio draws it 60 of 64 units across (its rim included), and
 * a selected icon's outline follows it.
 */
export const ICON_BADGE_DIAMETER = 60 / 64;
/**
 * How fast a fanned-out icon glides to its place (and back into its "+n" badge), as a `damp` rate in 1/s: most of
 * the way in about a fifth of a second.
 */
const ICON_GLIDE_RATE = 14;
/** Within this many CSS px of where it is going, a gliding icon is there. */
const ICON_GLIDE_SNAP = 0.3;

/** Where one viewport icon is drawn from where it stands (CSS px), as it glides; `home` once it sits in its badge. */
interface IconGlide { dx: number; dy: number; home: boolean }

/** One viewport icon as {@link planIconStacks} weighs it: on screen, its view depth and its owner's id. */
export interface StackedScreenIcon extends ScreenIcon { depth: number; key: string }

/**
 * A crowd of icons collapsed into one "+n" badge: its icons (indices), where the badge stands (the crowd's
 * centre), its size (the crowd's biggest icon) and its nearest icon, whose depth it is drawn at.
 */
export interface IconStack { members: number[]; x: number; y: number; size: number; lead: number }

/**
 * Which crowds of viewport icons collapse into a "+n" badge this frame and which fan out. A group
 * (core/math `screenIconGroups`) that `collapsible` allows (by its size: {@link ICON_STACK_MIN} or more, with a
 * badge to draw) is collapsed, unless it is the open one (it holds the icon whose owner id is `open`) or the
 * pointer is on its badge, which opens it. The open group stays open while the pointer is over the block it fans
 * out into, padded by {@link ICON_STACK_HOVER_PAD}; it closes once the pointer leaves it. Returns the stacks, the
 * groups to fan out (every other group, lone icons included) and the group open now (its smallest owner id when it
 * opened), or null.
 */
export function planIconStacks(icons: readonly StackedScreenIcon[], groups: readonly number[][],
                               pointer: { x: number; y: number } | null, open: string | null,
                               collapsible: (count: number) => boolean): { stacks: IconStack[]; fanned: number[][]; open: string | null } {
    const stacks: IconStack[] = [];
    const fanned: number[][] = [];
    let keep: string | null = null;
    for (const members of groups) {
        const isOpen = open !== null && members.some(m => icons[m].key === open);
        if (!isOpen && collapsible(members.length)) {
            const block = screenIconBlock(icons, members, ICON_FAN_GAP);
            let lead = members[0], size = 0;
            for (const m of members) { size = Math.max(size, icons[m].size); if (icons[m].depth < icons[lead].depth) lead = m; }
            if (pointer && Math.abs(pointer.x - block.cx) <= size / 2 && Math.abs(pointer.y - block.cy) <= size / 2) {
                // Under the pointer: fanned out from this frame on, until the pointer leaves its block.
                let anchor = icons[members[0]].key;
                for (const m of members) if (icons[m].key < anchor) anchor = icons[m].key;
                keep = anchor;
                fanned.push(members);
                continue;
            }
            stacks.push({ members, x: block.cx, y: block.cy, size, lead });
            continue;
        }
        fanned.push(members);
        if (isOpen && pointer) {
            const b = screenIconBlock(icons, members, ICON_FAN_GAP);
            const halfW = (b.cols * b.cell) / 2 + ICON_STACK_HOVER_PAD, halfH = (b.rows * b.cell) / 2 + ICON_STACK_HOVER_PAD;
            if (Math.abs(pointer.x - b.cx) <= halfW && Math.abs(pointer.y - b.cy) <= halfH) keep = open;
        }
    }
    return { stacks, fanned, open: keep };
}

/**
 * Sprites and the 2D pass: a sprite's billboard matrix and on-screen size cap, its draw, and the
 * Y-sorted pass that interleaves tilemap chunk bands, sprites and particles in a 2D scene. Split out
 * of Renderer.
 */
/** What an item of the 2D pass's draw list is. */
const KIND_SPRITE = 0, KIND_PARTICLES = 1, KIND_TILE = 2, KIND_RIBBON = 3;
/** How a sprite composites, as a digit of its batch key: scene alpha, scene additive, editor overlay. */
const BLEND_ALPHA = 0, BLEND_ADDITIVE = 1, BLEND_OVERLAY = 2;
/** The batch key of a draw that is never merged: particles, tile bands, a lit sprite (for now). */
const NO_BATCH = -1;
/** Screen pixels every planner rectangle is padded by: what rasterization and jitter reach past the corners. */
const RECT_PAD_PX = 2;
/** A cull mode as a digit of the batch key. */
const CULL_DIGIT: Record<string, number> = { none: 0, back: 1, front: 2 };
/**
 * A side view's sprite depth key (Tilemap.entitySort 'none'): past every tile band's in the entity band, so
 * sprites draw over that layer's tiles. Far below where float64 loses a Z's worth of precision.
 */
const SIDE_VIEW_DEPTH = 1e9;

/** The highest sorting order of a particle system's emitters: where it sorts as one item. */
function emitterOrder(node: ParticleSystemNode): number {
    let order = 0;
    for (const e of node.system.emitters) order = Math.max(order, e.render.sortingOrder);
    return order;
}

/** `fresh`, holding `old`'s values: a list buffer grown in place of the old one. */
function grown<T extends Float32Array | Float64Array | Int32Array | Uint8Array>(old: T, fresh: T): T {
    fresh.set(old as ArrayLike<number>);
    return fresh;
}

/** No CPU-gathered local light: what a lit sprite takes when the cluster grid lights it per pixel. */
const NO_LOCAL_LIGHT = { fill: [0, 0, 0] as [number, number, number], keyDirection: [0, 1, 0] as [number, number, number],
                         keyColor: [0, 0, 0] as [number, number, number] };

export class Sprite2DPasses {
    private readonly _shaderManager = ShaderManager.Instance;

    constructor(private readonly _host: Sprite2DPassesHost,
                private readonly _view: FrameView,
                private readonly _targets: FrameTargets,
                private readonly _passes: PassEncoder,
                private readonly _pipelines: PipelineCache,
                private readonly _bindGroups: BindGroupCache,
                private readonly _materials: MaterialBinder,
                private readonly _projection: ViewProjection,
                private readonly _particlePasses: ParticleSubsystem,
                private readonly _sys: RenderSubsystems) {}

    /**
     * The single depth-sorted 2D pass: tilemap chunks and sprites drawn in one interleaved order,
     * shared by the forward and deferred pipelines.
     *
     * Ordering is (band, depth) ascending. `band` is the layer's `order`, and sprites join the band of
     * the tilemap's nominated entity layer; `depth` is the negated world Y of the thing's BASE, so
     * something lower on screen draws in front. A scene with no tilemap sorts by camera distance.
     *
     * That order is the image. The draws themselves are BATCHED (graphics/spriteBatching.ts): sprites that
     * share a tileset, blend and sides go out as one instanced draw wherever the reordering it takes cannot
     * change a pixel, every per-sprite value riding in the sprite's object-table record.
     */
    public render2DPass(scene: Scene, target: RenderTarget = this._targets.scene.renderTarget): void {
        this._passTarget = target;
        this._beginList(target);
        // Scene content only. Studio's light/sound/probe icons are billboards in `scene.sprites`
        // too, and they belong to the overlay layer — see `EditorOverlays.renderEditorOverlay`. Not one
        // inside an occlusion volume the camera cannot see.
        for (const node of scene.sprites)
            if (node.visible && !isEditorOnlyNode(node) && !this._sys.visibility.layerHidden(node)
                && !this._sys.visibility.volumeCulled(node)) this._addSprite(node, BLEND_ALPHA);

        const tilemaps: TilemapNode[] = [];
        // A template's tilemap that Studio shows stamped onto its host draws through the host (Tilemap.editorPreview).
        for (const node of scene.tilemaps)
            if (node.visible && !node.editorStamp && !this._sys.visibility.layerHidden(node)) tilemaps.push(node);

        // Whether the scene's particles draw here rather than in their own pass (a 2D scene, or an
        // orthographic view over tilemaps): then they join the list, sorted with everything else.
        const particles = this._particlePasses.isFlatParticleScene(scene);

        // Selection outlines come from the mask pass, so there is no special-casing of the selected sprite here.
        // Before the pass opens: a chunk whose tiles changed rebuilds its mesh, an upload.
        if (tilemaps.length > 0) this._collectTilemapItems(scene, tilemaps, particles);
        else if (scene.dimension === '2D') this._collectFlatItems(scene);
        else {
            // A 3D scene: by sorting order (Sprite.sortingOrder), then back-to-front so blended sprites
            // composite correctly.
            const order = this._sortByOrderThenDistance();
            for (let p = 0; p < this._spriteCount; p++) this._pushItem(KIND_SPRITE, order[p]);
            // An orthographic view whose tilemaps are all hidden: its particles still draw, after the sprites.
            if (particles) for (const node of scene.particleSystems) {
                if (!node.visible || this._sys.visibility.volumeCulled(node)) continue;
                this._pushItem(KIND_PARTICLES, this._particleNodes.length);
                this._particleNodes.push(node);
            }
        }

        // One pass for the whole interleaved list. Every item's pipeline depth-tests without writing
        // depth, so 3D geometry still occludes the 2D layer and the 2D layer never occludes itself.
        const pass = this._begin2DPass();
        this._drawList(pass, scene, DEFAULT_BLEND, BLEND_ALPHA);
        this._passes.endFullscreenPass(pass);
    }

    /**
     * Batch sprites (the default). False draws every sprite alone through the per-sprite path, in the same
     * order and without the screen cull: an A/B switch for checking that batching changes no pixel.
     */
    public batching = true;

    /**
     * Studio's icons (lights, sounds, probes...), into the overlay pass `pass` is recording: batched like
     * the scene's sprites, in the order given, display-referred (the caller has set the pre-exposure to 1).
     */
    public drawOverlaySprites(nodes: readonly SpriteNode[], pass: RenderPassEncoder): void {
        const target = this._passes.target;
        if (!target || nodes.length === 0) return;
        this._beginList(target);
        // Other chrome first, then the laid-out icons far to near: they draw over everything (see the depth state in
        // `_drawSpriteBatch`), so the order is what puts a nearer icon over a farther one.
        for (const node of nodes) if (!this._iconMatrices.has(node)) this._addSprite(node, BLEND_OVERLAY);
        for (const { node, m } of this._iconOrder) this._addSprite(node, BLEND_OVERLAY, m);
        for (let s = 0; s < this._spriteCount; s++) this._pushItem(KIND_SPRITE, s);
        this._drawList(pass, null, OVERLAY_BLEND, BLEND_OVERLAY);
    }

    /** The icons laid out by the last {@link layoutEditorIcons} of each camera. */
    private readonly _drawnIcons = new WeakMap<Camera, DrawnEditorIcon[]>();
    /**
     * Each laid-out icon's matrix this frame, which {@link drawOverlaySprites} draws instead of its own: a fanned-out
     * icon's moved, and an icon in a collapsed stack the stack badge's (it is not drawn, and its outline circles the
     * badge it is in).
     */
    private readonly _iconMatrices = new Map<SpriteNode, mat4>();
    /** What the laid-out icons draw, farthest first (the order they are drawn in): icons and stack badges. */
    private _iconOrder: { node: SpriteNode; m: mat4 }[] = [];
    private readonly _iconViewProj = mat4.create();
    /** Where the pointer is over a view (CSS px from its top-left), for the stacks it fans out; null when off them. */
    private _iconPointer: { camera: Camera; x: number; y: number } | null = null;
    /** Per camera, the owner id that marks the stack fanned out under the pointer (its smallest when it opened). */
    private readonly _openStack = new WeakMap<Camera, string>();
    /** The transient sprite each stack badge texture is drawn through: never in a scene. */
    private readonly _stackBadges = new Map<string, SpriteNode>();
    /** Per camera, each icon's glide (where it is drawn from where it stands) and when the camera last laid out. */
    private readonly _glides = new WeakMap<Camera, { at: number; icons: WeakMap<SpriteNode, IconGlide> }>();

    /**
     * Whether crowds of icons glide as they fan out and fold back ({@link layoutEditorIcons}); off, they jump. Studio
     * follows its own Animations switch.
     */
    public editorIconMotion = true;

    /**
     * The texture of the "+n" badge a stack of `count` icons collapses into ({@link ICON_STACK_MIN}), or null while
     * it has none (not yet rasterised): then the stack is fanned out instead. Studio supplies it; with none set,
     * stacks always fan out.
     */
    public editorIconStackTexture: ((count: number) => string | null) | null = null;

    /**
     * Where the pointer is over the view `camera` draws (CSS px from its top-left), or null when it is not over a
     * view: a collapsed stack under it fans out, and stays so while the pointer is over the fanned-out block.
     */
    public setEditorIconPointer(camera: Camera | null, x = 0, y = 0): void {
        this._iconPointer = camera ? { camera, x, y } : null;
    }

    /**
     * Lay out this frame's viewport icons (SpriteNode.editorIcon) in the view being drawn, before they are drawn:
     * each at its clamped size (min/max screen size); the ones that land on the same spot (core/math
     * `screenIconGroups`) fanned out into a block (`fanOutScreenIcons`, ordered by their owner's id so a block keeps
     * its order), or, {@link ICON_STACK_MIN} or more of them, collapsed into one "+n" badge unless the pointer is on
     * it ({@link setEditorIconPointer}); and what was laid out kept for `editorIconAt`. Called every frame, icons or
     * none, so a view whose icons went away picks nothing.
     */
    public layoutEditorIcons(nodes: readonly SpriteNode[]): void {
        this._iconMatrices.clear();
        this._iconOrder = [];
        const cam = this._view.camera;
        const cssH = this._host.viewCssHeight;
        const drawn: DrawnEditorIcon[] = [];
        this._drawnIcons.set(cam, drawn);
        if (!cssH || nodes.length === 0) { this._openStack.delete(cam); return; }
        const proj = cam.projectionMatrix, view = cam.viewMatrix;
        // The view's CSS width from its projection's aspect (its x and y scales), so no target is needed.
        const cssW = proj[0] !== 0 ? cssH * Math.abs(proj[5] / proj[0]) : cssH;
        const viewProj = mat4.multiply(this._iconViewProj, proj, view);
        const laid: { node: SpriteNode; m: mat4; x: number; y: number; size: number; depth: number; perPx: number; key: string }[] = [];
        for (const node of nodes) {
            if (!node.editorIcon) continue;
            const m = this._billboardInto(node, mat4.create());
            clampSpriteScreenSize(m, node.minScreenSize, node.maxScreenSize, cam, cssH);
            const perPx = spriteWorldPerPx(m, cam, cssH);
            if (perPx <= 0) continue;
            const x = m[12], y = m[13], z = m[14];
            const cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];
            if (!(cw > 1e-6)) continue;
            const nx = (viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12]) / cw;
            const ny = (viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13]) / cw;
            const depth = -(view[2] * x + view[6] * y + view[10] * z + view[14]);
            laid.push({
                node, m, x: (nx * 0.5 + 0.5) * cssW, y: (0.5 - ny * 0.5) * cssH,
                size: Math.hypot(m[4], m[5], m[6]) / perPx, depth, perPx, key: node.parent?.id ?? node.id,
            });
        }
        laid.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
        // Move a laid-out matrix by (dx, dy) CSS px along the view's right and down, in world units at its depth.
        const moveOnScreen = (m: mat4, perPx: number, dx: number, dy: number) => {
            const wx = dx * perPx, wy = -dy * perPx;
            m[12] += view[0] * wx + view[1] * wy;
            m[13] += view[4] * wx + view[5] * wy;
            m[14] += view[8] * wx + view[9] * wy;
        };
        const pointer = this._iconPointer && this._iconPointer.camera === cam ? this._iconPointer : null;
        const plan = planIconStacks(laid, screenIconGroups(laid, ICON_FAN_GAP), pointer, this._openStack.get(cam) ?? null,
                                    count => count >= ICON_STACK_MIN && this._stackBadge(count) !== null);
        if (plan.open !== null) this._openStack.set(cam, plan.open); else this._openStack.delete(cam);
        // Where each icon is drawn glides toward where the layout puts it: a crowd bursts out of its badge, folds
        // back into it, and a group that forms or breaks as the camera moves spreads rather than jumps.
        const now = performance.now(); // wall-clock: chrome motion, not the scene's clock
        let glide = this._glides.get(cam);
        if (!glide) this._glides.set(cam, glide = { at: now, icons: new WeakMap() });
        const dt = this.editorIconMotion ? Math.min(0.1, Math.max(0, (now - glide.at) / 1000)) : Infinity;
        glide.at = now;
        const glideTo = (node: SpriteNode, tx: number, ty: number, home: boolean): IconGlide => {
            let g = glide!.icons.get(node);
            if (!g) { glide!.icons.set(node, g = { dx: tx, dy: ty, home }); return g; }
            // In its badge already: it follows the badge, whatever the camera does.
            if (home && g.home) { g.dx = tx; g.dy = ty; return g; }
            g.dx = dt === Infinity ? tx : damp(g.dx, tx, ICON_GLIDE_RATE, dt);
            g.dy = dt === Infinity ? ty : damp(g.dy, ty, ICON_GLIDE_RATE, dt);
            const there = Math.abs(tx - g.dx) < ICON_GLIDE_SNAP && Math.abs(ty - g.dy) < ICON_GLIDE_SNAP;
            if (there) { g.dx = tx; g.dy = ty; }
            g.home = home && there;
            return g;
        };
        const order: { node: SpriteNode; m: mat4; depth: number }[] = [];
        const drawIcon = (e: typeof laid[number], dx: number, dy: number) => {
            if (dx !== 0 || dy !== 0) moveOnScreen(e.m, e.perPx, dx, dy);
            this._iconMatrices.set(e.node, e.m);
            order.push({ node: e.node, m: e.m, depth: e.depth });
            drawn.push({ owner: e.node.parent ?? e.node, icon: e.node, x: e.x + dx, y: e.y + dy, half: e.size / 2, depth: e.depth, count: 1 });
        };
        for (const stack of plan.stacks) {
            // Its icons fold into the badge first; the badge stands in for them once all are home.
            let folding = false;
            const glides = stack.members.map(i => {
                const g = glideTo(laid[i].node, stack.x - laid[i].x, stack.y - laid[i].y, true);
                if (!g.home) folding = true;
                return g;
            });
            if (folding) {
                stack.members.forEach((i, k) => drawIcon(laid[i], glides[k].dx, glides[k].dy));
                continue;
            }
            // One badge where the crowd stands, at its biggest icon's size and its nearest one's depth.
            const badge = this._stackBadge(stack.members.length)!;
            const lead = laid[stack.lead];
            const m = mat4.clone(lead.m);
            const k = stack.size / Math.max(lead.size, 1e-6);
            for (let i = 0; i < 12; i++) if (i % 4 !== 3) m[i] *= k;
            moveOnScreen(m, lead.perPx, stack.x - lead.x, stack.y - lead.y);
            for (const i of stack.members) this._iconMatrices.set(laid[i].node, m);
            order.push({ node: badge, m, depth: lead.depth });
            drawn.push({ owner: null, icon: badge, x: stack.x, y: stack.y, half: stack.size / 2, depth: lead.depth, count: stack.members.length });
        }
        const fanned = plan.fanned;
        const shift = fanOutScreenIcons(laid, ICON_FAN_GAP, undefined, fanned);
        for (const members of fanned) for (const i of members) {
            const g = glideTo(laid[i].node, shift[2 * i], shift[2 * i + 1], false);
            drawIcon(laid[i], g.dx, g.dy);
        }
        this._iconOrder = order.sort((a, b) => b.depth - a.depth).map(({ node, m }) => ({ node, m }));
    }

    /** The sprite a stack of `count` icons draws its badge through, or null when it has no texture (yet). */
    private _stackBadge(count: number): SpriteNode | null {
        const texture = this.editorIconStackTexture?.(count) ?? null;
        if (!texture) return null;
        let badge = this._stackBadges.get(texture);
        if (!badge) {
            badge = new SpriteNode('__editor__iconStack', Sprite.fromTexture(texture));
            badge.editorIcon = true;
            this._stackBadges.set(texture, badge);
        }
        return badge;
    }

    /**
     * The matrix a viewport icon was drawn with this frame (laid out), or null when it was not laid out: for an icon
     * in a collapsed stack, the stack badge's.
     */
    public drawnIconMatrix(node: SpriteNode): mat4 | null {
        return this._iconMatrices.get(node) ?? null;
    }

    /**
     * The viewport icon under (`x`, `y`) (CSS px from the view's top-left) as `camera` last drew them, the nearest
     * when several overlap; null when none is there. A collapsed stack is one, with no owner.
     */
    public editorIconAt(x: number, y: number, camera: Camera): DrawnEditorIcon | null {
        let best: DrawnEditorIcon | null = null;
        for (const e of this._drawnIcons.get(camera) ?? []) {
            if (Math.abs(x - e.x) > e.half || Math.abs(y - e.y) > e.half) continue;
            if (!best || e.depth < best.depth) best = e;
        }
        return best;
    }

    /** The unit quad every batched sprite draws, position + uv (`vertex: 'model'`, built for `sprite`). */
    public get spriteQuad(): Mesh {
        if (!this._quad) {
            const quad = Geometry.Quad();
            this._quad = new Mesh().create(quad.getData(['position', 'uv']), quad.vertexCount, quad.indices);
        }
        return this._quad;
    }

    /**
     * The round badge of a viewport icon on its unit quad ({@link ICON_BADGE_DIAMETER}), position + uv like
     * {@link spriteQuad}: what a selected icon's outline is drawn from, so it rings the badge, not the square.
     */
    public get iconBadgeDisc(): Mesh {
        if (!this._badgeDisc) {
            const disc = Geometry.Circle(ICON_BADGE_DIAMETER, 48);
            this._badgeDisc = new Mesh().create(disc.getData(['position', 'uv']), disc.vertexCount, disc.indices);
        }
        return this._badgeDisc;
    }
    private _badgeDisc: Mesh | null = null;

    /**
     * Start a draw list for a pass on `target`: the raster projection the GPU will draw through (movie
     * jitter included), and the planner's rectangle padding in that target's NDC.
     */
    private _beginList(target: RenderTarget): void {
        this._spriteCount = 0;
        this._itemCount = 0;
        this._recordCount = 0;
        this._unsortedCount = 0;
        this._litGridState = -1;
        this._particleNodes.length = 0;
        this._ribbonNodes.length = 0;
        this._tileCount = 0;
        const cam = this._view.camera;
        mat4.copy(this._rasterProj, this._projection.rasterProjection(cam.projectionMatrix));
        mat4.multiply(this._rectViewProj, this._rasterProj, cam.viewMatrix);
        this._padX = (2 * RECT_PAD_PX) / Math.max(1, target.width);
        this._padY = (2 * RECT_PAD_PX) / Math.max(1, target.height);
        void this.spriteQuad;   // built here, outside any pass, the first time
    }

    /**
     * Prepare `node` as the next sprite of the list: its billboarded (and screen-capped) matrix, its screen
     * rectangle and its batch key. A sprite that cannot reach the screen is left out.
     */
    private _addSprite(node: SpriteNode, blendClass: number, laidOut?: mat4): void {
        const s = this._spriteCount;
        this._growSprites(s + 1);
        // A viewport icon comes laid out already (layoutEditorIcons: clamped, fanned out).
        const m = laidOut ? mat4.copy(this._spriteMatrix, laidOut) : this._billboardInto(node, this._spriteMatrix);
        // SpriteNode.min/maxScreenSize: between that many CSS pixels (Studio's viewport icons).
        if (!laidOut && (node.maxScreenSize > 0 || node.minScreenSize > 0))
            clampSpriteScreenSize(m, node.minScreenSize, node.maxScreenSize, this._view.camera, this._host.viewCssHeight);
        const state = quadClipRect(m, this._rectViewProj, this._padX, this._padY, this._spriteRects, s * 4);
        if (state === CLIP_RECT_CULLED && this.batching) return;
        this._spriteMatrices.set(m, s * 16);
        this._spriteBounded[s] = state === CLIP_RECT_BOUNDED ? 1 : 0;
        const sprite = node.sprite;
        // A scene sprite authored additive (fire, glows) adds its light; the overlay's icons never do.
        const additive = blendClass === BLEND_ALPHA && sprite.blend === 'additive';
        this._spriteAdditive[s] = additive ? 1 : 0;
        const blendDigit = additive ? BLEND_ADDITIVE : blendClass;
        // A lit sprite (Sprite.lit) draws with its own program and material; the overlay's icons are never lit.
        // In a flat 2D frame, only when it lights its lit content (FrameView.lit2D: it built the light grid).
        const lit = blendClass !== BLEND_OVERLAY && sprite.lit && (!this._view.flat2D || this._view.lit2D);
        this._spriteLit[s] = lit ? 1 : 0;
        let key: number;
        if (lit) {
            // Kept in step with the sprite (its tint, sides and tileset's lighting maps) every frame.
            const material = sprite.drawMaterial();
            // Off the cluster grid (a thumbnail), a lit sprite takes its own CPU-gathered key light as
            // uniforms: it draws alone.
            key = this.batching && this._litGrid() ? this._litKey(material, blendDigit) : NO_BATCH;
        } else {
            key = this.batching ? this._unlitKey(sprite, blendDigit) : NO_BATCH;
        }
        this._spriteKeys[s] = key;
        this._spriteNodes[s] = node;
        this._spriteCount = s + 1;
    }

    /**
     * Whether this pass's lit sprites light every local light per pixel through the frame's cluster grid
     * (spriteLit.wgsl `localLights`), decided once per pass: the lit program binds it, and the frame is not
     * a thumbnail (whose grid is not the scene's). Off it, each takes its strongest local light from the CPU.
     */
    private _litGrid(): boolean {
        if (this._litGridState < 0) {
            const pipeline = this._pipelines.memoized(this._memo, this, 'spriteLit', SpriteLitProgram, {
                cullMode: 'none', depthStencil: DEPTH_TEST, blend: DEFAULT_BLEND, vertex: 'model', builtFor: 'sprite',
                target: this._passTarget ?? this._targets.scene.renderTarget,
            });
            this._litGridState = this._bindGroups.declaresFrameLighting(pipeline) && !this._host.thumbnailMode
                && !this._view.capturing ? 1 : 0;
        }
        return this._litGridState === 1;
    }

    /**
     * {@link _unlitKey} for a lit sprite's draw material: its three maps (colour, six-way positive or normal,
     * six-way negative or ORM) and lighting mode, as one combination id, plus the same sides, wireframe and
     * blend digits, tagged lit so a lit and an unlit sprite never share a draw.
     */
    private _litKey(material: Material, blendClass: number): number {
        const combo = `${material.textures.get('texture') ?? ''}|${material.textures.get('mapA') ?? ''}|`
            + `${material.textures.get('mapB') ?? ''}|${material.properties.get('mode') ?? 0}|`
            + `${material.properties.get('hasOrm') ? 1 : 0}|${material.properties.get('hasTexture') ? 1 : 0}`;
        let id = this._litCombos.get(combo) ?? 0;
        if (id === 0) this._litCombos.set(combo, id = this._litCombos.size + 1);
        const cull = CULL_DIGIT[ModelDraw.cullFor(material.config.side)];
        const wire = material.config.wireframe ? 1 : 0;
        return ((((id * 2 + wire) * 3 + cull) * 3 + blendClass) * 2) + 1;
    }

    /**
     * Everything that has to match for two unlit sprites to share a draw: the texture their material binds
     * (by id: within one frame an id names one texture, which is what the batch's bind group resolves it to),
     * whether there is one, the sides, the wireframe and the blend. Whatever else differs rides in the
     * instance (objectData.ts `packSpriteRecord`).
     */
    private _unlitKey(sprite: Sprite, blendClass: number): number {
        const material = sprite.material;
        const id = material.textures.get('texture');
        let tex = 0;
        if (id) {
            tex = this._textureIds.get(id) ?? 0;
            if (tex === 0) this._textureIds.set(id, tex = ++this._nextTextureId);
        }
        const hasTexture = material.properties.get('hasTexture') ? 1 : 0;
        const cull = CULL_DIGIT[ModelDraw.cullFor(material.config.side)];
        const wire = material.config.wireframe ? 1 : 0;
        return ((((tex * 2 + hasTexture) * 2 + wire) * 3 + cull) * 3 + blendClass) * 2;
    }

    /**
     * The list's sprites by ascending sorting order (higher on top, whatever the distances say, like a
     * translucency sort priority), and within one farthest from the camera first; stable for equal distances.
     */
    private _sortByOrderThenDistance(): Int32Array {
        const n = this._spriteCount;
        this._growSort(n);
        const keys = this._sortKeys, orders = this._sortBands, eye = this._view.camera.position;
        // Each distance once, negated so ascending is farthest first: the same `vec3.distance` values in a
        // stable order are the order the comparator sort `dist(b) - dist(a)` gave, ties included. With every
        // sorting order 0 (the default) it is exactly that order.
        for (let s = 0; s < n; s++) {
            const node = this._spriteNodes[s];
            keys[s] = -vec3.distance(eye, node.worldPosition);
            orders[s] = node.sprite.sortingOrder;
        }
        return this._argsort.byBandThenDepth(orders, keys, n, this._sortIndex);
    }

    /**
     * A 2D scene with no tilemap: its sprites and particle systems by sorting order, then by depth along the
     * view -- farther first -- and then in scene order. Depth is the world Z (what a 2D scene stacks along),
     * signed by the way the camera faces it: a camera's view direction is never exactly along Z in floating
     * point, and a distance or a full view depth would order two sprites at the same Z by how far from the
     * centre of the screen they stand.
     */
    private _collectFlatItems(scene: Scene): void {
        const sign = this._view.camera.viewMatrix[10] >= 0 ? 1 : -1;
        for (let s = 0; s < this._spriteCount; s++) {
            const node = this._spriteNodes[s];
            this._pushUnsorted(KIND_SPRITE, s, node.sprite.sortingOrder, sign * node.worldPosition[2]);
        }
        for (const node of scene.particleSystems) {
            if (!node.visible || this._sys.visibility.volumeCulled(node)) continue;
            this._pushUnsorted(KIND_PARTICLES, this._particleNodes.length, emitterOrder(node), sign * node.worldPosition[2]);
            this._particleNodes.push(node);
        }
        this._collectRibbons(scene, node => node.sortingOrder, node => sign * node.worldPosition[2]);
        this._sortUnsorted();
    }

    /** A 2D scene's lines, trails and shapes this view shows, into the unsorted list. A 3D scene's draw with its transparents. */
    private _collectRibbons(scene: Scene, band: (node: RibbonSceneNode) => number, depth: (node: RibbonSceneNode) => number): void {
        if (scene.dimension !== '2D' || scene.ribbons.size === 0) return;
        for (const node of scene.ribbons) {
            if (!this._sys.ribbons.drawable(node)) continue;
            this._pushUnsorted(KIND_RIBBON, this._ribbonNodes.length, band(node), depth(node));
            this._ribbonNodes.push(node);
        }
    }

    /** The collected list in (band, depth) order, stable, into the draw list. */
    private _sortUnsorted(): void {
        const n = this._unsortedCount;
        this._growSort(n);
        const order = this._argsort.byBandThenDepth(this._unsortedBand, this._unsortedDepth, n, this._sortIndex);
        for (let p = 0; p < n; p++) this._pushItem(this._unsortedKind[order[p]], this._unsortedRef[order[p]]);
    }

    private _growSort(n: number): void {
        if (this._sortKeys.length >= n) return;
        const size = Math.max(64, n + (n >> 1));
        this._sortKeys = new Float64Array(size);
        this._sortBands = new Float64Array(size);
        this._sortIndex = new Int32Array(size);
    }

    /**
     * A scene with tilemaps: its sprites, particle systems and visible tile chunks (or their depth bands) as
     * one list, in (band, depth) order. Ties keep that insertion order (the sort is stable), as they always did.
     */
    private _collectTilemapItems(scene: Scene, tilemaps: readonly TilemapNode[], particles: boolean): void {
        // Sprites join the first tilemap's entity layer. With several tilemaps in one scene the first
        // one wins rather than the pass guessing — a scene that needs different bands per region should
        // say so by ordering its layers, not by which map happened to be traversed first.
        const host = tilemaps[0].tilemap;
        const entityBand = host.layers[host.entityLayer]?.cfg.order ?? 0;
        // A side view (Tilemap.entitySort 'none') puts its sprites and particles over the entity layer's
        // tiles, then in sorting order and Z, then scene order: the depth key past every tile's (a tile
        // band's is at most its row's -Y, a layer's 0), plus the signed Z as `_collectFlatItems` takes it.
        const sideView = host.entitySort === 'none';
        const zSign = this._view.camera.viewMatrix[10] >= 0 ? 1 : -1;
        for (let s = 0; s < this._spriteCount; s++) {
            const sprite = this._spriteNodes[s];
            // The sprite's BASE, not its centre: a character's feet are what sorts against a trunk row. Its
            // sorting order offsets its band, as an emitter's does below.
            const depth = sideView ? SIDE_VIEW_DEPTH + zSign * sprite.worldPosition[2] : -this._baseY(sprite);
            this._pushUnsorted(KIND_SPRITE, s, entityBand + sprite.sprite.sortingOrder, depth);
        }
        // Particle systems sort as one item by their emitter's Y, like a sprite's base, in the entity
        // band offset by the highest emitter sorting order — so "in front of the player" is authored,
        // not an accident of traversal. Only where they draw here: a perspective view over a tilemap
        // draws them in their own pass, and drew them twice when this took them too.
        if (particles) for (const node of scene.particleSystems) {
            if (!node.visible || this._sys.visibility.volumeCulled(node)) continue;
            const depth = sideView ? SIDE_VIEW_DEPTH + zSign * node.worldPosition[2] : -node.worldPosition[1];
            this._pushUnsorted(KIND_PARTICLES, this._particleNodes.length, entityBand + emitterOrder(node), depth);
            this._particleNodes.push(node);
        }

        // Lines, trails and shapes likewise, by where their node stands.
        this._collectRibbons(scene, node => entityBand + node.sortingOrder,
            node => sideView ? SIDE_VIEW_DEPTH + zSign * node.worldPosition[2] : -node.worldPosition[1]);

        for (const node of tilemaps) {
            const tilemap = node.tilemap;
            // Studio's stamp preview (Tilemap.editorPreview): the stamped chunks from the scratch map, every other
            // chunk the map's own. A layer the map has keeps its own settings, hiding and dimming.
            const preview = tilemap.editorPreview;
            const layers = preview ? preview.map.layers : tilemap.layers;
            const tilesets = preview ? preview.map : tilemap;
            for (let i = 0; i < layers.length; i++) {
                const shown = layers[i];
                const own = preview ? tilemap.layerById(shown.cfg.id) : shown;
                const layer = own ?? shown;
                if (!layer.cfg.visible || layer.editorHidden || layer.cfg.opacity <= 0) continue;
                const tileset = tilesets.tilesetById(layer.cfg.tilesetId);
                if (!tileset) continue;

                if (preview) {
                    for (const chunk of shown.chunks.values()) this._pushChunk(node, tilemap, layer, chunk, tileset);
                    if (own) for (const chunk of own.chunks.values())
                        if (!tilemap.previewCovers(chunk)) this._pushChunk(node, tilemap, layer, chunk, tileset);
                } else {
                    for (const chunk of layer.chunks.values()) this._pushChunk(node, tilemap, layer, chunk, tileset);
                }
            }
        }

        this._sortUnsorted();
    }

    /** One chunk of a tile layer into the unsorted list: whole, or by its depth bands on a Y-sorted layer. */
    private _pushChunk(node: TilemapNode, tilemap: Tilemap, layer: TilemapLayer, chunk: TileChunk, tileset: Tileset): void {
        if (chunk.count === 0) return;
        if (!this._chunkVisible(tilemap, layer, chunk, node.worldPosition)) return;
        frameStats.tilemapChunks++;

        const mesh = tilemap.chunkMesh(layer, chunk, tileset);
        if (layer.cfg.ySorted) {
            for (const b of mesh.bands)
                this._pushUnsorted(KIND_TILE, this._addTile(node, layer, chunk, b, b.indexOffset, b.indexCount),
                                   layer.cfg.order, -b.sortY);
        } else {
            // One band on a layer that is not Y-sorted, covering every tile: its bounds are the chunk's.
            const all = mesh.bands[0] ?? null;
            this._pushUnsorted(KIND_TILE, this._addTile(node, layer, chunk, all, 0, mesh.indexCount),
                               layer.cfg.order, 0);
        }
    }

    /** Remember one tile draw (a chunk, or one of its depth bands) and return its slot. */
    private _addTile(node: TilemapNode, layer: TilemapLayer, chunk: TileChunk, band: DepthBand | null,
                     indexOffset: number, indexCount: number): number {
        const t = this._tileCount++;
        this._tileNodes[t] = node;
        this._tileLayers[t] = layer;
        this._tileChunks[t] = chunk;
        this._tileBands[t] = band;
        this._tileOffsets[t] = indexOffset;
        this._tileCounts[t] = indexCount;
        return t;
    }

    private _pushUnsorted(kind: number, ref: number, band: number, depth: number): void {
        const i = this._unsortedCount++;
        if (i >= this._unsortedKind.length) {
            const size = Math.max(64, (i + 1) * 2);
            this._unsortedKind = grown(this._unsortedKind, new Uint8Array(size));
            this._unsortedRef = grown(this._unsortedRef, new Int32Array(size));
            this._unsortedBand = grown(this._unsortedBand, new Float64Array(size));
            this._unsortedDepth = grown(this._unsortedDepth, new Float64Array(size));
        }
        this._unsortedKind[i] = kind;
        this._unsortedRef[i] = ref;
        this._unsortedBand[i] = band;
        this._unsortedDepth[i] = depth;
    }

    /** Append one item to the list in its final draw order. */
    private _pushItem(kind: number, ref: number): void {
        const i = this._itemCount++;
        if (i >= this._itemKind.length) {
            const size = Math.max(64, (i + 1) * 2);
            this._itemKind = grown(this._itemKind, new Uint8Array(size));
            this._itemRef = grown(this._itemRef, new Int32Array(size));
            this._itemKeys = grown(this._itemKeys, new Int32Array(size));
            this._itemAdditive = grown(this._itemAdditive, new Uint8Array(size));
        }
        this._itemKind[i] = kind;
        this._itemRef[i] = ref;
        const sprite = kind === KIND_SPRITE;
        this._itemKeys[i] = sprite ? this._spriteKeys[ref] : NO_BATCH;
        this._itemAdditive[i] = sprite ? this._spriteAdditive[ref] : 0;
        if (sprite) this._recordCount++;
    }

    /**
     * Draw the list into `pass`: plan the batches, give every sprite its record (contiguous per batch, in
     * draw order), then walk the batches. A sprite that never merges is a batch of one. `scene` is null for
     * the overlay's icons (no particles).
     */
    private _drawList(pass: RenderPassEncoder, scene: Scene | null, blend: BlendState, blendClass: number): void {
        const count = this._itemCount;
        if (count === 0) return;
        const planner = this._planner;
        const runs = planner.plan(count, this._itemKeys, this._itemAdditive, this._boundsOf);
        const order = planner.order;

        const objects = this._sys.objects;
        let record = 0;
        if (this._recordCount > 0) {
            // Claimed, then filled before anything else can append: every batch's records are contiguous.
            record = objects.appendRun(this._recordCount);
            const staging = objects.staging;
            let r = record;
            for (let p = 0; p < count; p++) {
                const item = order[p];
                if (this._itemKind[item] !== KIND_SPRITE) continue;
                this._packSprite(staging, r++ * OBJECT_RECORD_FLOATS, this._itemRef[item], blendClass);
            }
        }

        for (let b = 0; b < runs; b++) {
            const item = order[planner.runStart[b]];
            const ref = this._itemRef[item];
            const kind = this._itemKind[item];
            if (kind === KIND_SPRITE) {
                const n = planner.runCount[b];
                this._drawSpriteBatch(pass, ref, record, n, blend, blendClass);
                record += n;
            } else if (kind === KIND_PARTICLES) {
                this._particlePasses.draw2D(this._particleNodes[ref], scene!, pass, this._passTarget ?? this._targets.scene.renderTarget);
            } else if (kind === KIND_RIBBON) {
                // No fog in the flat frame; a 2D scene in the full pipeline fogs its world, not its sprites.
                this._sys.ribbons.drawParts(this._ribbonNodes[ref], pass, false);
            } else {
                this._drawTileBand(this._tileNodes[ref], this._tileLayers[ref], this._tileChunks[ref],
                                   this._tileOffsets[ref], this._tileCounts[ref], pass);
            }
        }
    }

    /** One batched sprite's record (objectData.ts `packSpriteRecord`): everything about it that may differ. */
    private _packSprite(out: Float32Array, offset: number, s: number, blendClass: number): void {
        const node = this._spriteNodes[s];
        const sprite = node.sprite;
        // Soft fade (Sprite.softness): the sprite keeps the plain depth test -- whatever stands in front of it
        // hides it, a torch head seen from below included -- and fades out over `softness` metres as it nears
        // the opaque surface BEHIND it (chunks/spriteForward.wgsl, against the scene's depth snapshot), so a
        // flame set into its torch head or logs melts into them instead of being cut along a line. Off where
        // there is no live snapshot (a thumbnail, the overlay's icons).
        const soft = blendClass !== BLEND_OVERLAY && !this._host.thumbnailMode && !this._view.flat2D ? sprite.softness : 0;
        // From the tile on screen: an animated sprite follows its frame's overdrive. A sprite that takes less
        // than the whole exposure (Sprite.exposureWeight) is divided by the rest of it here; the tonemapper
        // multiplies by all. A sprite that burns with a light (Sprite.followLight) swells and dims on the
        // light's own beat.
        const weight = sprite.exposureWeight;
        const drive = node.overdrive * node.lightFollowScale;
        const intensity = weight < 1 && this._view.exposure > 0 ? drive * Math.pow(this._view.exposure, weight - 1) : drive;
        const ambient = this._spriteLit[s] ? this._litAmbient(node, s) : null;
        // A mirrored sprite reads its tile backwards along the flipped axis (the pivot mirrored with it in the
        // matrix, SpriteNode.quadMatrixInto): the record's UV scale goes negative and the shader needs no word.
        const uv = node.uvRectInto(this._uv);
        if (sprite.flipX) { const u = uv[0]; uv[0] = uv[2]; uv[2] = u; }
        if (sprite.flipY) { const v = uv[1]; uv[1] = uv[3]; uv[3] = v; }
        packSpriteRecord(out, offset, this._spriteMatrices, s * 16, dissolveOf(node.effectiveFade), uv,
                         soft, sprite.tint, sprite.opacity, intensity, ambient, sprite.shadowIntensity);
        frameStats.objects++;
        frameStats.spritesDrawn++;
    }

    /**
     * A lit sprite's fill where it stands, into its record: a light probe's in its volume (a room's smoke is lit
     * by the room), else the scene ambient and sky light (render/probeLighting.ts). Off the cluster grid the
     * local lights past the strongest one join it, through the 1/π, as lit particles take them, and the
     * strongest is kept for the sprite's own draw (`_litKeyLight`).
     */
    private _litAmbient(node: SpriteNode, s: number): ArrayLike<number> {
        const out = this._litAmbientOut;
        const scene = node.scene;
        const key = this._litKeyLight, k = s * 6;
        for (let i = 0; i < 6; i++) key[k + i] = i === 1 ? 1 : 0;
        if (!scene) { out[0] = 0; out[1] = 0; out[2] = 0; return out; }
        const light = this._sys.lighting.frameLight(scene);
        const m = this._spriteMatrices, at = s * 16;
        vec3.set(this._litPos, m[at + 12], m[at + 13], m[at + 14]);
        // A flat 2D frame's fill is its 2D ambient (no probes, no sky), and its lights take its fixed exposure.
        const flat = this._view.flat2D;
        const ambient = flat ? this._view.ambient2D
            : this._sys.lighting.probeAmbientAt(scene, this._litPos, light.ambient, this._litScratch);
        out[0] = ambient[0]; out[1] = ambient[1]; out[2] = ambient[2];
        if (!this._litGrid()) {
            const scale = flat ? FLAT_2D_LIGHT_SCALE : 1;
            const local = gatherParticleLocalLight([this._litPos[0], this._litPos[1], this._litPos[2]], light.localLights);
            out[0] += local.fill[0] * scale / Math.PI; out[1] += local.fill[1] * scale / Math.PI; out[2] += local.fill[2] * scale / Math.PI;
            key[k] = local.keyDirection[0]; key[k + 1] = local.keyDirection[1]; key[k + 2] = local.keyDirection[2];
            key[k + 3] = local.keyColor[0] * scale; key[k + 4] = local.keyColor[1] * scale; key[k + 5] = local.keyColor[2] * scale;
        }
        return out;
    }

    /**
     * One instanced draw of `count` sprites, records `first`.. on, led by sprite slot `s` (every member shares
     * its key, so its program and material state). The order of the calls is WebGL2's: `setPipeline` there
     * neither binds the program the uniform writes go to nor keeps texture units, so the program is bound
     * first and the groups set after.
     */
    private _drawSpriteBatch(pass: RenderPassEncoder, s: number, first: number, count: number,
                             blend: BlendState, blendClass: number): void {
        const lead = this._spriteNodes[s];
        const lit = this._spriteLit[s] === 1;
        const program = lit ? 'spriteLit' : 'sprite';
        // A lit sprite's draw material was re-synced when it joined the list.
        const material = lit ? lead.sprite.drawMaterial() : lead.sprite.material;
        this._shaderManager.bind(program);
        const pipeline = this._pipelines.memoized(this._memo, material, program, lit ? SpriteLitProgram : SpriteProgram, {
            cullMode: ModelDraw.cullFor(material.config.side),
            // Studio's viewport icons draw over the scene, never hidden by it: a GI volume's icon sits inside the
            // room it lights and an environment node's under the ground at the origin, and an icon is how they are
            // seen and picked across the whole scene (Renderer.editorIconAt picks what is drawn, on top).
            depthStencil: blendClass === BLEND_OVERLAY && lead.editorIcon ? DEPTH_ALWAYS : DEPTH_TEST,
            // DEFAULT_BLEND for a scene sprite (its alpha must not touch the bloom mask), OVERLAY_BLEND for a
            // Studio icon drawn into the overlay layer, where alpha IS coverage.
            blend: this._spriteAdditive[s] ? SPRITE_ADDITIVE_BLEND : blend,
            topology: material.config.wireframe ? 'line-list' : 'triangle-list',
            vertex: 'model',
            builtFor: 'sprite',
        });
        pass.setPipeline(pipeline);

        const cam = this._view.camera;
        this._shaderManager.setUniform('u_view', cam.viewMatrix);
        this._shaderManager.setUniform('u_projection', this._rasterProj);
        // The despawn dither's phase; how far gone each sprite is rides in its record.
        this._materials.setDissolve(0, false);
        // The per-batch values go INTO the lead's properties: MaterialSync skips a repeat write by material,
        // so a write past `applyProperties` would leave its memo describing a block it no longer matches.
        // No live snapshot in a thumbnail, for the overlay's icons, or in a flat 2D frame (which takes none).
        const live = blendClass !== BLEND_OVERLAY && !this._host.thumbnailMode && !this._view.flat2D ? 1 : 0;
        material.properties.set('depthParams', [cam.near, cam.far, cam.type === 'orthographic' ? 1 : 0, live]);
        const grid = lit && this._litGrid();
        if (lit) this._setBatchLight(lead, material, s, grid);
        if (grid) this._sys.lighting.lightGrid.uploadUniforms(this._shaderManager);
        // The 2D occluder edges: live in a lit flat 2D frame, written off everywhere else (a 3D frame draws this program too).
        if (lit) this._sys.lighting.occluders2D.uploadUniforms(this._shaderManager, this._view.flat2D && this._view.lit2D);
        this._materials.applyProperties(material);
        pass.setBindGroup(0, this._bindGroups.materialGroup(pipeline, material));
        if (lit && this._bindGroups.declaresShadowGroup(pipeline)) {
            // The key light's cascades and the spot and point lights' maps: a lit sprite takes the shadows they
            // cast on it. Once per batch.
            this._sys.shadows.uploadShadowUniforms('spriteLit');
            pass.setBindGroup(3, this._bindGroups.frameLightingGroup(pipeline));
        }
        // Anything appended since is uploaded, and a grown table rebinds.
        const objects = this._sys.objects;
        objects.flush();
        pass.setBindGroup(2, this._bindGroups.objectDataGroup(pipeline, objects.texture));
        this._passes.recordDrawInstances(pass, this.spriteQuad, count, first);
        frameStats.spriteDraws++;
    }

    /**
     * A lit batch's light, the same for every sprite in it (lit particles take it alike, render/particlePasses.ts):
     * the frame's key light, whether the cluster grid lights the local lights per pixel, and, off it, the lead's
     * own strongest local light (a batch of one there). Each sprite's frame -- right, up and back, the frame the
     * Creator bakes six-way lightmaps and normals in -- and its light radius come from its matrix in the shader;
     * its fill rides in its record.
     */
    private _setBatchLight(lead: SpriteNode, material: Material, s: number, grid: boolean): void {
        material.properties.set('gridLights', grid ? 1 : 0);
        // The flat 2D frame's fixed light exposure on every light it takes (sun, key, grid); 1 in 3D.
        const scale = this._view.flat2D ? FLAT_2D_LIGHT_SCALE : 1;
        material.properties.set('lightScale', scale);
        const scene = lead.scene;
        if (!scene) {
            material.properties.set('sunColor', [0, 0, 0]);
            material.properties.set('keyColor', [0, 0, 0]);
            return;
        }
        const light = this._sys.lighting.frameLight(scene);
        material.properties.set('sunDir', [light.sunDirection[0], light.sunDirection[1], light.sunDirection[2]]);
        material.properties.set('sunColor', [light.sunColor[0] * scale, light.sunColor[1] * scale, light.sunColor[2] * scale]);
        const key = this._litKeyLight, k = s * 6;
        material.properties.set('keyDir', grid ? NO_LOCAL_LIGHT.keyDirection : [key[k], key[k + 1], key[k + 2]]);
        material.properties.set('keyColor', grid ? NO_LOCAL_LIGHT.keyColor : [key[k + 3], key[k + 4], key[k + 5]]);
    }

    /** The planner's view of an item's screen rectangle (graphics/spriteBatching.ts). */
    private readonly _boundsOf: BatchBoundsFn = (item, out, offset) => {
        const ref = this._itemRef[item];
        const kind = this._itemKind[item];
        if (kind === KIND_SPRITE) {
            if (!this._spriteBounded[ref]) return false;
            const r = this._spriteRects, at = ref * 4;
            out[offset] = r[at]; out[offset + 1] = r[at + 1]; out[offset + 2] = r[at + 2]; out[offset + 3] = r[at + 3];
            return true;
        }
        if (kind === KIND_TILE) return this._tileRect(ref, out, offset);
        return false;   // a particle system: its extent is the simulation's, not known here
    };

    /**
     * A tile draw's screen rectangle: its band's map-local bounds, moved exactly as `_drawTileBand`'s model
     * matrix moves the chunk (node origin, parallax, layer z offset). Off screen it is an empty rectangle at
     * infinity, which overlaps nothing.
     */
    private _tileRect(t: number, out: Float64Array, offset: number): boolean {
        const band = this._tileBands[t];
        if (!band || !(band.minX <= band.maxX)) return false;
        const layer = this._tileLayers[t];
        const cam = this._view.camera.position;
        const origin = this._tileNodes[t].worldPosition;
        const ox = origin[0] + cam[0] * (1 - layer.cfg.parallax[0]);
        const oy = origin[1] + cam[1] * (1 - layer.cfg.parallax[1]);
        const oz = origin[2] + layer.cfg.zOffset;
        const state = boxClipRect(band.minX + ox, band.minY + oy, oz, band.maxX + ox, band.maxY + oy, oz,
                                  this._rectViewProj, this._padX, this._padY, out, offset);
        if (state === CLIP_RECT_CULLED) {
            out[offset] = out[offset + 1] = out[offset + 2] = out[offset + 3] = Infinity;
            return true;
        }
        return state === CLIP_RECT_BOUNDED;
    }

    private _growSprites(n: number): void {
        if (n <= this._spriteKeys.length) return;
        const size = Math.max(64, n * 2);
        this._spriteMatrices = grown(this._spriteMatrices, new Float32Array(size * 16));
        this._spriteRects = grown(this._spriteRects, new Float64Array(size * 4));
        this._spriteBounded = grown(this._spriteBounded, new Uint8Array(size));
        this._spriteKeys = grown(this._spriteKeys, new Int32Array(size));
        this._spriteAdditive = grown(this._spriteAdditive, new Uint8Array(size));
        this._spriteLit = grown(this._spriteLit, new Uint8Array(size));
        this._litKeyLight = grown(this._litKeyLight, new Float64Array(size * 6));
    }

    // --- The draw list: reused pass to pass, its buffers only grow ------------------------------------
    private readonly _planner = new SpriteBatchPlanner();
    private readonly _memo = new PipelineMemo();
    private _quad: Mesh | null = null;
    private readonly _textureIds = new Map<string, number>();
    private _nextTextureId = 0;
    private readonly _uv = new Float32Array(4);
    private readonly _rasterProj = mat4.create();
    private readonly _rectViewProj = mat4.create();
    private _padX = 0;
    private _padY = 0;
    // Sprites, by slot.
    private _spriteCount = 0;
    private readonly _spriteNodes: SpriteNode[] = [];
    private _spriteMatrices = new Float32Array(0);
    private _spriteRects = new Float64Array(0);
    private _spriteBounded = new Uint8Array(0);
    private _spriteKeys = new Int32Array(0);
    private _spriteAdditive = new Uint8Array(0);
    private _spriteLit = new Uint8Array(0);
    /** Per lit sprite off the cluster grid: its strongest local light, direction then colour. */
    private _litKeyLight = new Float64Array(0);
    private readonly _litCombos = new Map<string, number>();
    /** -1 not yet decided this pass, else 0/1: see `_litGrid`. */
    private _litGridState = -1;
    private readonly _litPos = vec3.create();
    private readonly _litScratch: number[] = [0, 0, 0];
    private readonly _litAmbientOut: number[] = [0, 0, 0];
    // Particle systems and tile draws, by slot.
    private readonly _particleNodes: ParticleSystemNode[] = [];
    private readonly _ribbonNodes: RibbonSceneNode[] = [];
    private _tileCount = 0;
    private readonly _tileNodes: TilemapNode[] = [];
    private readonly _tileLayers: TilemapLayer[] = [];
    private readonly _tileChunks: TileChunk[] = [];
    /** Scratch for a chunk's world box (`_chunkVisible`). */
    private readonly _chunkMin: number[] = [0, 0, 0];
    private readonly _chunkMax: number[] = [0, 0, 0];
    private readonly _tileBands: (DepthBand | null)[] = [];
    private readonly _tileOffsets: number[] = [];
    private readonly _tileCounts: number[] = [];
    // The list before its (band, depth) sort, and after it.
    private _unsortedCount = 0;
    private _unsortedKind = new Uint8Array(0);
    private _unsortedRef = new Int32Array(0);
    private _unsortedBand = new Float64Array(0);
    private _unsortedDepth = new Float64Array(0);
    private _itemCount = 0;
    /** Sprites in the list: each gets a record. */
    private _recordCount = 0;
    private _itemKind = new Uint8Array(0);
    private _itemRef = new Int32Array(0);
    private _itemKeys = new Int32Array(0);
    private _itemAdditive = new Uint8Array(0);
    private readonly _argsort = new StableArgsort();
    private _sortKeys = new Float64Array(0);
    private _sortBands = new Float64Array(0);
    private _sortIndex = new Int32Array(0);

    /** The target this frame's 2D pass draws into (`render2DPass`). */
    private _passTarget: RenderTarget | undefined = undefined;

    /** Open the pass the tiles and sprites share. Loads and stores: this draws over the composited scene. */
    private _begin2DPass(): RenderPassEncoder {
        return this._passes.beginFullscreenPass(this._passTarget ?? this._targets.scene.renderTarget, '2d', false, undefined, false);
    }

    /** Frustum test for one chunk, in world space. `origin` is the owning node's world position. */
    private _chunkVisible(tilemap: Tilemap, layer: TilemapLayer, chunk: TileChunk, origin: vec3): boolean {
        if (!this._sys.visibility.frustumCulling) return true;
        // A parallaxed layer is drawn at a camera-dependent offset, so its world box moves with the
        // camera; culling it against the un-offset box would pop tiles in and out at the screen edge.
        if (layer.cfg.parallax[0] !== 1 || layer.cfg.parallax[1] !== 1) return true;
        tilemap.chunkWorldBox(chunk, origin, this._chunkMin, this._chunkMax);
        return this._sys.visibility.frustum.intersectsAABB(this._chunkMin, this._chunkMax);
    }

    private _drawTileBand(node: TilemapNode, layer: TilemapLayer, chunk: TileChunk,
                          indexOffset: number, indexCount: number,
                          pass?: RenderPassEncoder): void {
        const tilemap = node.tilemap;
        // A layer only Studio's stamp preview has draws from a tileset the map may not hold yet.
        const tileset = (tilemap.editorPreview?.map ?? tilemap).tilesetById(layer.cfg.tilesetId);
        if (!tileset || !chunk.mesh || indexCount <= 0) return;

        // The pipeline binds the program, but the uniforms below are written by name into the bound
        // program's block, so it still has to be current before them.
        if (!pass || !chunk.mesh.vertexBuffer || !chunk.mesh.indexBuffer) return;
        // A lit layer takes the scene's lights in a flat 2D frame that lights its lit content (frame2d.ts).
        const lit = layer.cfg.lit === true && this._view.lit2D;
        const program = lit ? 'tilemapLit' : 'tilemap';
        const pipeline = this._pipelines.get(program, lit ? TilemapLitProgram : TilemapProgram, {
            // Blended, depth-tested against the 3D scene, no depth writes (tiles are sorted, and a
            // written depth would occlude the band drawn after).
            cullMode: 'none',
            depthStencil: DEPTH_TEST,
            blend: DEFAULT_BLEND,
            vertex: 'tile',
        });
        pass.setPipeline(pipeline);
        this._shaderManager.bind(program);
        this._shaderManager.setUniform('u_view', this._view.camera.viewMatrix);
        this._shaderManager.setUniform('u_projection', this._projection.rasterProjection(this._view.camera.projectionMatrix));

        // Chunk meshes are in MAP-LOCAL space, so the node's world position belongs here — read off the
        // node, not `tilemap.origin`, which is stale until the scene ticks. Parallax and the layer z
        // offset ride in this matrix and ONLY here, never on the node's transform.
        const cam = this._view.camera.position;
        const origin = node.worldPosition;
        const model = this._tileModel;
        mat4.identity(model);
        model[12] = origin[0] + cam[0] * (1 - layer.cfg.parallax[0]);
        model[13] = origin[1] + cam[1] * (1 - layer.cfg.parallax[1]);
        model[14] = origin[2] + layer.cfg.zOffset;
        this._shaderManager.setUniform('u_model', model);
        this._shaderManager.setUniform('u_preExposure', this._view.drawPreExposure);

        const texture = TextureManager.Instance.getTexture(tileset.textureId)
            || TextureManager.Instance.getTexture('Null');
        if (lit) {
            // The tileset's normal map beside its atlas, when it has one that is loaded; else the tiles face the camera.
            const normal = tileset.normalTextureId ? TextureManager.Instance.getTexture(tileset.normalTextureId) : null;
            this._setTileLight(node, !!normal);
            pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0,
                [texture ?? this._bindGroups.fallbackTexture, normal ?? this._bindGroups.fallbackTexture]));
            pass.setBindGroup(3, this._bindGroups.frameLightingGroup(pipeline, false));
        } else {
            pass.setBindGroup(0, this._bindGroups.textureGroup(pipeline, 0, [texture ?? this._bindGroups.fallbackTexture]));
        }
        pass.setVertexBuffer(0, chunk.mesh.vertexBuffer);
        pass.setIndexBuffer(chunk.mesh.indexBuffer, 'uint16');
        pass.drawIndexed(indexCount, 1, indexOffset);
        frameStats.tilemapDraws++;
        frameStats.objects++;
    }

    /**
     * A lit tile band's light (tilemapLit.wgsl), into the bound program's block: the 2D ambient, the key directional
     * light, the frame's fixed light exposure, the light grid's addressing and the 2D occluder edges'.
     */
    private _setTileLight(node: TilemapNode, hasNormal: boolean): void {
        const sm = this._shaderManager;
        sm.setUniform('u_hasNormal', hasNormal ? 1 : 0);
        sm.setUniform('u_lightScale', FLAT_2D_LIGHT_SCALE);
        sm.setUniform('u_ambient2D', this._view.ambient2D);
        const scene = node.scene;
        const light = scene ? this._sys.lighting.frameLight(scene) : null;
        sm.setUniform('u_sunDir', light ? light.sunDirection : NO_LOCAL_LIGHT.keyDirection);
        sm.setUniform('u_sunColor', light ? light.sunColor : NO_LOCAL_LIGHT.keyColor);
        this._sys.lighting.lightGrid.uploadUniforms(sm);
        this._sys.lighting.occluders2D.uploadUniforms(sm, this._view.flat2D);
    }

    /** Builds a sprite's world matrix with its camera-facing billboard constraint applied (render/billboard.ts). */
    public spriteBillboardMatrix(node: SpriteNode): mat4 {
        return this._billboardInto(node, mat4.create());
    }

    /** {@link spriteBillboardMatrix} into `out`: the per-draw path's pooled matrix. */
    private _billboardInto(node: SpriteNode, out: mat4): mat4 {
        const cam = this._view.camera;
        return node.quadMatrixInto(out, cam);
    }

    /**
     * The world Y of a sprite's BASE, the bottom edge of its image: what a Y-sorted map orders it by. Its
     * origin less the share of its height below the pivot, so a character pivoted at its feet sorts by
     * where it stands; a centred unit sprite by its centre less half its scale, as it always did.
     */
    private _baseY(node: SpriteNode): number {
        const sprite = node.sprite;
        const size = sprite.quadSize(node.currentTile, this._quadSize);
        const py = sprite.flipY ? 1 - sprite.drawnPivot[1] : sprite.drawnPivot[1];
        return node.worldPosition[1] - py * size[1] * node.worldScale[1];
    }
    private readonly _quadSize: [number, number] = [1, 1];

    private readonly _spriteMatrix = mat4.create();
    /** A tile band's model matrix, rewritten per draw. */
    private readonly _tileModel = mat4.create();
}
