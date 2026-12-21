// 2D SHADOWS. The flat 2D frame's occluder edges: every Light Occluder 2D's outline (LightOccluder2DNode), cut into
// the edges each light that Casts Shadows must test, which the lit tile and lit sprite programs read per pixel
// (shaders/wgsl/chunks/shadow2D.wgsl): a light does not reach a pixel when the segment between them crosses one of
// its edges (core/math.ts `segmentsCross2D`, the same test). Exact, hard edges at any zoom. No pass and no program
// of its own.
//
// WHICH EDGES. Per light record that casts: the edges of the occluders it can reach (within its range), and of a
// "lit inside" occluder only the edges facing AWAY from the light -- its far side -- so a pixel inside it crosses
// none of them and stays lit while one behind it crosses one. An occluder that holds the light shades nothing for it
// (a torch hung in a wall still lights). The key directional light (the 2D sun), when it casts, gets the edges
// facing away from it over the view, widened toward it by the view's diagonal.
//
// THE TEXTURE (rgba32float, textureLoad only), laid out as LightGrid's light data (lightGrid.ts): 256 texels a row,
// a texel's row and column a shift and a mask, rows grown by powers of two. Texel i < records: light RECORD i's
// header (first edge texel, edge count, casts, 0), in the order LightingPasses.packLightRecords writes the records,
// which is what the light loop's `cleoClusterLight` hands back; texel `records`: the sun's header; then the edges,
// one texel each (x0, y0, x1, y1). Rebuilt every frame, uploaded only when it changed.

import { device } from '../rhi/deviceHandle';
import { Texture } from '../texture';
import { MAX_LIGHTS } from '../lightGrid';
import { pointInConvexPolygon2D, segmentDistance2D } from '../../core/math';
import type { LightNode } from '../../core/scene/nodes/lightNode';
import type { LightOccluder2DNode } from '../../core/scene/nodes/lightOccluder2DNode';
import type { ShaderManager } from '../systems/shaderManager';

/** Texels a row (a power of two: the shader's mask and shift). */
export const OCCLUDER_DATA_WIDTH = 256;
/** The most edges one light tests per pixel: the shader's loop bound. Past it, edges are dropped (farthest last). */
export const MAX_OCCLUDER_EDGES_PER_LIGHT = 512;

/** One occluder's outline in the world: flat xy pairs, counter-clockwise (Shape2DNode.worldPolygon). */
export interface OccluderPolygon2D {
    readonly verts: ArrayLike<number>;
    readonly count: number;
    readonly insideLit: boolean;
    /** [minX, minY, maxX, maxY] */
    readonly bounds: readonly [number, number, number, number];
}

/** A light record as the edges are picked for it. */
export interface OccluderLight2D {
    readonly x: number;
    readonly y: number;
    readonly range: number;
    readonly casts: boolean;
}

/** What one frame's edges are: the texel data and where its parts are. */
export interface Occluders2DPlan {
    /** rgba texels, 4 floats each; `texels` of them are used. */
    readonly data: Float32Array;
    readonly texels: number;
    readonly records: number;
    /** Edges written for each record, then for the sun (tests read them). */
    readonly edgeCounts: readonly number[];
}

/** The occluders that block light this frame: shown and enabled, with a real outline. */
export function occluderPolygons2D(nodes: Iterable<LightOccluder2DNode>): OccluderPolygon2D[] {
    const out: OccluderPolygon2D[] = [];
    for (const node of nodes) {
        if (!node.visible || !node.enabled) continue;
        const verts = node.worldPolygon([]);
        const count = verts.length / 2;
        if (count < 3) continue;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let i = 0; i < count; i++) {
            const x = verts[i * 2], y = verts[i * 2 + 1];
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        out.push({ verts, count, insideLit: node.insideLit, bounds: [minX, minY, maxX, maxY] });
    }
    return out;
}

/**
 * The light records, walked as LightingPasses.packLightRecords walks them (no directional light, none unnumbered, at
 * most MAX_LIGHTS), and the key directional light: the view's sun when `viewSun` is given (render/viewSun.ts), else
 * the first: its direction toward it, and whether it casts.
 */
export function occluderLights2D(lights: Iterable<LightNode>, viewSun?: LightNode | null): { records: OccluderLight2D[]; sun: { toward: [number, number, number]; casts: boolean } | null } {
    const records: OccluderLight2D[] = [];
    let sun: { toward: [number, number, number]; casts: boolean } | null = null;
    const sunOf = (node: LightNode) => {
        // Toward the light: against the way it shines (its forward).
        const f = node.worldForward;
        return { toward: [-f[0], -f[1], -f[2]] as [number, number, number], casts: node.castShadows };
    };
    if (viewSun) sun = sunOf(viewSun);
    for (const node of lights) {
        if (node.type === 'directional') {
            if (!sun && viewSun === undefined) sun = sunOf(node);
            continue;
        }
        if (node.index < 0) continue;
        if (records.length >= MAX_LIGHTS) break;
        const p = node.worldPosition;
        records.push({ x: p[0], y: p[1], range: Number((node.light as { range?: number }).range) || 0, casts: node.castShadows });
    }
    return { records, sun };
}

/** Distance from (x, y) to the box [minX, minY, maxX, maxY] (0 inside it). */
function boxDistance(b: readonly number[], x: number, y: number): number {
    const dx = Math.max(b[0] - x, 0, x - b[2]), dy = Math.max(b[1] - y, 0, y - b[3]);
    return Math.hypot(dx, dy);
}

/**
 * Lay the frame's edges out (see the file comment). `view` is the world rectangle the camera sees (min x, min y,
 * max x, max y). Null when nothing can cast: no occluder, or no light (nor the sun) that Casts Shadows.
 */
export function planOccluders2D(polys: readonly OccluderPolygon2D[],
                                lights: ReturnType<typeof occluderLights2D>,
                                view: readonly [number, number, number, number]): Occluders2DPlan | null {
    const { records, sun } = lights;
    const sunToward = sun && sun.casts ? sunDirection2D(sun.toward) : null;
    if (polys.length === 0 || (!records.some(r => r.casts && r.range > 0) && !sunToward)) return null;

    const headers = records.length + 1;
    const edges: number[] = [];
    const counts: number[] = [];
    const head = new Float32Array(headers * 4);
    const pushEdge = (ax: number, ay: number, bx: number, by: number) => { edges.push(ax, ay, bx, by); };

    records.forEach((light, i) => {
        const first = headers + edges.length / 4;
        let n = 0;
        if (light.casts && light.range > 0) {
            for (const poly of polys) {
                if (n >= MAX_OCCLUDER_EDGES_PER_LIGHT) break;
                if (boxDistance(poly.bounds, light.x, light.y) > light.range) continue;
                if (pointInConvexPolygon2D(poly.verts, poly.count, light.x, light.y)) continue;
                for (let k = 0; k < poly.count && n < MAX_OCCLUDER_EDGES_PER_LIGHT; k++) {
                    const j = (k + 1) % poly.count;
                    const ax = poly.verts[k * 2], ay = poly.verts[k * 2 + 1], bx = poly.verts[j * 2], by = poly.verts[j * 2 + 1];
                    // Counter-clockwise: the light to an edge's left is on its inner side, so the edge faces away.
                    if (poly.insideLit && (bx - ax) * (light.y - ay) - (by - ay) * (light.x - ax) <= 0) continue;
                    if (segmentDistance2D(light.x, light.y, ax, ay, bx, by) > light.range) continue;
                    pushEdge(ax, ay, bx, by);
                    n++;
                }
            }
        }
        head[i * 4] = first; head[i * 4 + 1] = n; head[i * 4 + 2] = light.casts && n > 0 ? 1 : 0;
        counts.push(n);
    });

    // The sun: over the view, and as far toward the sun as the view is across (what can shade a pixel in it).
    const s = records.length;
    let sunCount = 0;
    const sunFirst = headers + edges.length / 4;
    if (sunToward) {
        const reach = Math.hypot(view[2] - view[0], view[3] - view[1]);
        const ox = sunToward[0] * reach, oy = sunToward[1] * reach;
        const swept = [Math.min(view[0], view[0] + ox), Math.min(view[1], view[1] + oy),
                       Math.max(view[2], view[2] + ox), Math.max(view[3], view[3] + oy)];
        for (const poly of polys) {
            if (sunCount >= MAX_OCCLUDER_EDGES_PER_LIGHT) break;
            const b = poly.bounds;
            if (b[2] < swept[0] || b[0] > swept[2] || b[3] < swept[1] || b[1] > swept[3]) continue;
            for (let k = 0; k < poly.count && sunCount < MAX_OCCLUDER_EDGES_PER_LIGHT; k++) {
                const j = (k + 1) % poly.count;
                const ax = poly.verts[k * 2], ay = poly.verts[k * 2 + 1], bx = poly.verts[j * 2], by = poly.verts[j * 2 + 1];
                // Its outward normal (by - ay, ax - bx) turned from the sun: the far side.
                if (poly.insideLit && (by - ay) * sunToward[0] + (ax - bx) * sunToward[1] >= 0) continue;
                pushEdge(ax, ay, bx, by);
                sunCount++;
            }
        }
    }
    head[s * 4] = sunFirst; head[s * 4 + 1] = sunCount; head[s * 4 + 2] = sunToward && sunCount > 0 ? 1 : 0;
    counts.push(sunCount);

    const texels = headers + edges.length / 4;
    const data = new Float32Array(Math.ceil(texels / OCCLUDER_DATA_WIDTH) * OCCLUDER_DATA_WIDTH * 4);
    data.set(head, 0);
    data.set(edges, headers * 4);
    return { data, texels, records: records.length, edgeCounts: counts };
}

/** The sun's direction in the plane, unit; null when it shines (nearly) straight into the screen. */
export function sunDirection2D(toward: readonly number[]): [number, number] | null {
    const l = Math.hypot(toward[0], toward[1]);
    return l < 0.02 ? null : [toward[0] / l, toward[1] / l];
}

/** The frame's occluder edges: built in the flat 2D frame (render/frame2d.ts), read by tilemapLit and spriteLit. */
export class Occluders2D {
    private _texture: Texture | null = null;
    private _rows = 0;
    private _plan: Occluders2DPlan | null = null;
    private _uploaded: Float32Array | null = null;
    /** How far a pixel's ray toward the sun reaches: the view's diagonal, twice over. */
    private _sunReach = 0;
    private readonly _info: number[] = [0, 0, 0, 0];

    /** Whether this frame has edges to shade with. */
    public get active(): boolean { return this._plan !== null; }
    public get plan(): Occluders2DPlan | null { return this._plan; }

    /**
     * The texture, allocated on first use (one empty row until a build): bound in every frame that binds the
     * lighting group to a program that reads it, 3D included, where the block says off and it is never read.
     */
    public get texture(): Texture {
        if (!this._texture) {
            this._texture = new Texture({
                format: 'rgba32float', loadOnly: true, mipMap: false,
                minFilter: 'nearest', magFilter: 'nearest', mipMapFilter: 'nearest', wrapping: 'clamp',
            });
            this._texture.create(null, OCCLUDER_DATA_WIDTH, 1);
            this._rows = 1;
        }
        return this._texture;
    }

    /** Build this frame's edges for `view` (world min x, min y, max x, max y). Uploads only when they changed. */
    public build(occluders: Iterable<LightOccluder2DNode>, lights: Iterable<LightNode>, view: readonly [number, number, number, number],
                 sun?: LightNode | null): void {
        const plan = planOccluders2D(occluderPolygons2D(occluders), occluderLights2D(lights, sun), view);
        this._plan = plan;
        this._sunReach = 2 * Math.hypot(view[2] - view[0], view[3] - view[1]);
        if (!plan) return;
        const prev = this._uploaded;
        if (prev && prev.length === plan.data.length && prev.every((v, i) => v === plan.data[i])) return;
        const texture = this.texture;
        const rows = plan.data.length / (OCCLUDER_DATA_WIDTH * 4);
        if (rows > this._rows) {
            let next = Math.max(4, this._rows);
            while (next < rows) next *= 2;
            texture.create(null, OCCLUDER_DATA_WIDTH, next);
            this._rows = next;
        }
        device.writeTexture(texture.rhiTexture, plan.data, OCCLUDER_DATA_WIDTH, rows, 0, 0, 0, 0);
        this._uploaded = plan.data;
    }

    /** No edges this frame (nothing lit, or a 3D frame): the shaders are told shadows are off. */
    public clear(): void { this._plan = null; }

    /**
     * Push the block to the CURRENTLY BOUND program (tilemapLit or spriteLit), by member name like
     * LightGrid.uploadUniforms. `use` false (a 3D frame, an unlit 2D one) writes shadows off.
     */
    public uploadUniforms(shaderManager: ShaderManager, use: boolean): void {
        const p = use ? this._plan : null;
        const info = this._info;
        info[0] = p ? 1 : 0;
        info[1] = p ? p.records : 0;
        info[2] = p ? this._sunReach : 0;
        info[3] = 0;
        shaderManager.setUniform('u_shadow2DInfo', info);
    }

    public dispose(): void {
        this._texture?.delete();
        this._texture = null;
        this._rows = 0;
        this._plan = null;
        this._uploaded = null;
    }
}
