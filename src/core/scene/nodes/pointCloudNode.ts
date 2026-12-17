import { v4 as uuidv4 } from 'uuid';
import { mat4, vec3 } from 'gl-matrix';
import { Node } from "./node";
import { parseGradient, type Gradient } from "../../math";
import { CLASS_SLOTS, defaultClassColor } from "../../../pointClouds/classes";
import { levelSpacing, readPoint, POINT_STRIDE, type OctreeNode, type PointRecord } from "../../../pointClouds/container";
import { selectNodes, type LodSelection } from "../../../pointClouds/lod";
import { PointCloudStream } from "../../../pointClouds/streamer";
import type { ContentAuth } from "../../assets/httpRanges";
import { BoundScanContent, ContentReveal, contentKeyOf, contentLoadState, readContentSource, streamKeyOf, writeContentSource, type ContentSourceFields, type ContentSourceKind } from "./contentSource";
import { URL_PAYLOAD_PREFIX } from "../../assets/payloadSources";
import type { BoundAssetAccess, BoundAssetRequest, BoundAssetState, BoundAssetTarget } from "../boundAsset";
import type { UrlUp } from "../../assets/remotePayloads";

/** What a point is coloured by. */
export type PointColorMode = 'rgb' | 'intensity' | 'elevation' | 'classification';
export const POINT_COLOR_MODES: readonly PointColorMode[] = ['rgb', 'intensity', 'elevation', 'classification'];
/** How big a point is drawn: a fixed number of pixels, or as far apart as its level's points are (then clamped). */
export type PointSizeMode = 'fixed' | 'adaptive';
export type PointShape = 'square' | 'round';

/** Height colours, low to high. */
export function defaultElevationGradient(): Gradient {
    return {
        color: [
            { t: 0, c: [0.1, 0.2, 0.75] }, { t: 0.25, c: [0.1, 0.7, 0.85] }, { t: 0.5, c: [0.2, 0.75, 0.25] },
            { t: 0.75, c: [0.95, 0.85, 0.2] }, { t: 1, c: [0.85, 0.2, 0.1] },
        ],
        alpha: [{ t: 0, a: 1 }, { t: 1, a: 1 }],
    };
}

/** Intensity as grey, dark to light. */
export function defaultIntensityGradient(): Gradient {
    return { color: [{ t: 0, c: [0.05, 0.05, 0.05] }, { t: 1, c: [1, 1, 1] }], alpha: [{ t: 0, a: 1 }, { t: 1, a: 1 }] };
}

/** The view a cloud chooses its nodes for (world space). */
export interface PointCloudView {
    eye: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective), or pixels per unit (orthographic). */
    projScale: number;
    orthographic: boolean;
    /** Whether a world box is in view (the frustum, occlusion). */
    inView(min: vec3, max: vec3): boolean;
}

/** Picking: how wide a ray is, as an angle (radians), so a far point is as easy to hit as a near one. */
const PICK_ANGLE = 0.004;
/** A pick's instance number packs the node and the point: node * PICK_NODE_STRIDE + point. */
const PICK_NODE_STRIDE = 2 ** 24;

/**
 * A Point Cloud: a scanned site, a building's survey, a lidar sweep: millions of coloured points, drawn as they
 * were measured. Its points come from a point cloud asset, an octree read a node at a time as the camera needs
 * them (src/pointClouds): close up, more of them; far away, a thinned-out few; never more than its point budget.
 *
 * Points are unlit: they show the colour they were scanned with, or their intensity, height or class. Eye-dome
 * lighting shades their edges so the shapes read without any light in the scene.
 */
export class PointCloudNode extends Node implements ContentSourceFields, BoundAssetTarget {
    /** The point cloud asset shown (when {@link contentSource} is `asset`). */
    public pointCloudId: string = '';
    /** Its asset, or a file read from {@link contentUrl} while the application runs (src/core/scene/nodes/contentSource.ts). */
    public contentSource: ContentSourceKind = 'asset';
    public contentUrl: string = '';
    public contentAuth: ContentAuth = 'none';
    /** A capture file read from the URL: built with this up axis ('auto': its format's), centred on the node or not. */
    public contentUp: UrlUp = 'auto';
    public contentCentre: boolean = true;
    /** Draw points as they arrive (true), or only once the view's are all read and uploaded (false). */
    public showWhileStreaming: boolean = false;
    public colorMode: PointColorMode = 'rgb';
    /** Colours for the elevation mode, low to high (sRGB). */
    public elevationGradient: Gradient = defaultElevationGradient();
    /** Colours for the intensity mode, dark to light (sRGB). */
    public intensityGradient: Gradient = defaultIntensityGradient();
    /** The elevation mode's range from the asset's bounds; off: `elevationMin`..`elevationMax` (local metres). */
    public elevationAuto: boolean = true;
    public elevationMin: number = 0;
    public elevationMax: number = 10;
    /** Each class code's colour (sRGB hex), codes 0..31. */
    public classColors: string[] = Array.from({ length: CLASS_SLOTS }, (_, i) => defaultClassColor(i));
    /** Class codes not drawn. */
    public hiddenClasses: number[] = [];
    /** Pixels (fixed), or a share of how far apart the points round it are (adaptive; above 1, so neighbours overlap). */
    public pointSize: number = 2.2;
    public sizeMode: PointSizeMode = 'adaptive';
    /** The adaptive size's bounds, in pixels. */
    public minPointSize: number = 1.5;
    public maxPointSize: number = 32;
    public shape: PointShape = 'round';
    /** The most points drawn. */
    public pointBudget: number = 2_000_000;
    /** Stop loading detail once points are this many pixels apart. */
    public detail: number = 1;
    /** Eye-dome lighting: how dark the edges get (0: off), and how far around a pixel it looks (pixels). */
    public edlStrength: number = 0.4;
    public edlRadius: number = 1.4;
    /** A multiplier on the colours. */
    public brightness: number = 1;
    /** Draw only what lies in this box (local metres). */
    public cropEnabled: boolean = false;
    public cropMin: [number, number, number] = [-10, -10, -10];
    public cropMax: [number, number, number] = [10, 10, 10];

    /** The asset's nodes as they are read. */
    public readonly stream = new PointCloudStream();
    /** When the content first showed, and its events. */
    public readonly contentReveal = new ContentReveal();
    /** What a Data Binding put in it instead of its asset (runtime only, never saved). */
    public readonly boundContent = new BoundScanContent();
    /** @experimental */
    public readonly boundAssetKind = 'pointCloud' as const;
    private _cutComplete = false;

    private _pcSelection: LodSelection = { draw: [], want: [], points: 0 };
    private _pcInverse = mat4.create();
    private _pcInverseVersion = -1;
    private _pcBox = { min: vec3.create(), max: vec3.create() };
    private _pcBoxKey = '';
    private _pcSphere = { center: vec3.create(), radius: 0 };

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'pointCloud', id);
        this.contentReveal.observer = this.boundContent;
    }

    /** @experimental Where its bound content is (null: none asked for). */
    public get boundAssetState(): BoundAssetState | null { return this.boundContent.state; }

    /** @experimental Read the capture a Data Binding asks for instead of its asset (options: BoundScanOptions). */
    public applyBoundAsset(request: BoundAssetRequest<unknown>, signal: AbortSignal, access?: BoundAssetAccess): Promise<void> {
        return this.boundContent.apply(this.contentReveal, request, signal, access);
    }

    /** @experimental Show its own asset again. */
    public clearBoundAsset(): void { this.boundContent.clear(); }

    /** Whether it draws its content as it arrives. */
    private get _progressive(): boolean {
        return this.boundContent.key !== null ? this.boundContent.progressive : this.showWhileStreaming;
    }

    /** The id the stream reads: the asset's, or the address's. */
    public get contentKey(): string { return this.boundContent.key ?? contentKeyOf(this, this.pointCloudId); }
    /** The address's download state (null for an asset). */
    public get contentLoad() {
        const key = this.contentKey;
        return key.startsWith(URL_PAYLOAD_PREFIX) ? contentLoadState('pointCloud', key) : null;
    }
    /**
     * Whether the last view's nodes were all read (nothing more to read for it, or nothing more that fits): what a
     * node waits for before it first shows, unless it shows while streaming.
     */
    public get cutComplete(): boolean { return this._cutComplete; }
    /** Whether the renderer may draw it now. */
    public get contentShown(): boolean { return this._progressive || this.contentReveal.revealed; }

    /** The nodes chosen by the last {@link chooseNodes}, most important first. */
    public get drawn(): readonly number[] { return this._pcSelection.draw; }
    /** Points the last {@link chooseNodes} drew. */
    public get drawnPoints(): number { return this._pcSelection.points; }
    /** Points held in memory. */
    public get loadedPoints(): number { return this.stream.cachedPoints; }
    /** Nodes still to read for the view. */
    public get pendingNodes(): number { return this._pcSelection.want.length; }

    /** The local frame's inverse, kept until the node moves. */
    private _inverse(): mat4 {
        if (this._pcInverseVersion !== this.transformVersion) {
            mat4.invert(this._pcInverse, this.worldTransform);
            this._pcInverseVersion = this.transformVersion;
        }
        return this._pcInverse;
    }

    /** A local box's world box. */
    private _pcWorldBox(min: ArrayLike<number>, max: ArrayLike<number>, outMin: vec3, outMax: vec3): void {
        const m = this.worldTransform;
        vec3.set(outMin, Infinity, Infinity, Infinity);
        vec3.set(outMax, -Infinity, -Infinity, -Infinity);
        const p = vec3.create();
        for (let c = 0; c < 8; c++) {
            vec3.set(p, c & 1 ? max[0] : min[0], c & 2 ? max[1] : min[1], c & 4 ? max[2] : min[2]);
            vec3.transformMat4(p, p, m);
            vec3.min(outMin, outMin, p);
            vec3.max(outMax, outMax, p);
        }
    }

    /**
     * Choose the octree nodes `view` draws this frame within the point budget, and ask for the ones it still lacks
     * (the renderer calls this once a frame, before drawing). Returns the nodes to draw.
     */
    public chooseNodes(view: PointCloudView, frame: number): readonly number[] {
        const stream = this.stream;
        const key = this.contentKey;
        this.contentReveal.follow(key);
        // While a capture file builds, a node that shows while streaming draws the preview of what has arrived.
        const streamKey = streamKeyOf('pointCloud', key, this._progressive);
        const onPreview = streamKey !== key;
        if (stream.assetId !== streamKey) stream.setAsset(streamKey);
        else stream.checkSources();
        if (stream.status === 'error' || stream.status === 'missing') this.contentReveal.fail(this, stream.message ?? 'The point cloud could not be read');
        const header = stream.header;
        this._cutComplete = false;
        if (!header || stream.tree.length === 0 || !this.visible) {
            this._pcSelection = { draw: [], want: [], points: 0 };
            const load = this.contentLoad;
            if (load && load.total > 0) this.contentReveal.progress(this, load.phase === 'building' ? load.done : load.done / load.total * 0.5);
            return this._pcSelection.draw;
        }
        const inverse = this._inverse();
        const eye = vec3.transformMat4(vec3.create(), vec3.fromValues(view.eye[0], view.eye[1], view.eye[2]), inverse);
        const scale = this.worldScale;
        const worldScale = Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2])) || 1;
        const wMin = vec3.create(), wMax = vec3.create();
        const crop = this.cropEnabled;
        const inView = (min: readonly number[], size: number) => {
            if (crop) {
                for (let a = 0; a < 3; a++) if (min[a] > this.cropMax[a] || min[a] + size < this.cropMin[a]) return false;
            }
            this._pcWorldBox(min, [min[0] + size, min[1] + size, min[2] + size], wMin, wMax);
            return view.inView(wMin, wMax);
        };
        const selection = selectNodes(header, stream.tree, {
            // Perspective sizes are ratios of local lengths, which the node's scale does not change; an orthographic
            // view's are pixels per world unit, which it does.
            eye, projScale: view.orthographic ? view.projScale * worldScale : view.projScale, orthographic: view.orthographic, inView,
        }, i => stream.loaded(i), {
            budget: Math.max(1, this.pointBudget),
            minSpacingPx: Math.max(0.25, this.minPointSize / Math.max(0.05, this.detail)),
        });
        this._pcSelection = selection;
        stream.request(selection.want, selection.draw, frame);
        // Complete: nothing left to read for this view, or nothing more that can be (no read is out).
        this._cutComplete = !onPreview && selection.draw.length > 0 && (selection.want.length === 0 || stream.pending === 0);
        if (!this.contentReveal.revealed) {
            const wanted = stream.reads + selection.want.length;
            const base = key.startsWith(URL_PAYLOAD_PREFIX) ? 0.5 : 0;
            this.contentReveal.progress(this, base + (1 - base) * (wanted > 0 ? stream.reads / wanted : 0));
        }
        // Half as much again as is drawn stays in memory, so turning round does not read it all again.
        stream.evict(Math.max(this.pointBudget * 1.5, selection.points), new Set(selection.draw));
        return selection.draw;
    }

    /** Octree node `i` (its cube and level), or null before the asset's header is read. */
    public octreeNode(i: number): OctreeNode | null {
        return this.stream.tree[i] ?? null;
    }

    /** The point spacing at `level` (local metres). */
    public spacingAt(level: number): number {
        return this.stream.header ? levelSpacing(this.stream.header, level) : 1;
    }

    // ---- Bounds and picking -------------------------------------------------------------------------------

    public override getBoundingBox(): { min: vec3, max: vec3 } {
        const header = this.stream.header;
        if (!header) return super.getBoundingBox();
        const key = `${this.transformVersion}|${this.stream.version}`;
        if (key !== this._pcBoxKey) {
            this._pcWorldBox(header.bounds.min, header.bounds.max, this._pcBox.min, this._pcBox.max);
            this._pcBoxKey = key;
        }
        return this._pcBox;
    }

    /** The world matrix that makes a unit cube this node's box (its asset's bounds): what the selection outlines. */
    public selectionBox(out: mat4): mat4 | null {
        const bounds = this.stream.header?.bounds;
        if (!bounds) return null;
        const { min, max } = bounds;
        mat4.translate(out, this.worldTransform, [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2]);
        // Never flat: a wall scanned head on still has a face to outline.
        return mat4.scale(out, out, [0, 1, 2].map(a => Math.max(1e-4, max[a] - min[a])) as [number, number, number]);
    }

    public override getBoundingSphere(): { center: vec3; radius: number } {
        if (!this.stream.header) return super.getBoundingSphere();
        const box = this.getBoundingBox();
        vec3.lerp(this._pcSphere.center, box.min, box.max, 0.5);
        this._pcSphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._pcSphere;
    }

    /**
     * The drawn point a world ray passes nearest, within a cone a few pixels wide (or the point's own spacing,
     * whichever is wider): what the Raycaster asks instead of the node's box. `t` in units of `dir`.
     */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        const stream = this.stream;
        if (!stream.header || !this.visible || !this.contentShown) return null;
        const inv = this._inverse();
        const o = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0], origin[1], origin[2]), inv);
        const far = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]), inv);
        const d = vec3.subtract(vec3.create(), far, o);
        const unit = vec3.length(d);
        if (!(unit > 0)) return null;
        vec3.scale(d, d, 1 / unit);
        const maxLocal = maxT * unit;
        let best: { t: number; instance: number } | null = null;
        let bestT = Infinity;
        for (const index of this._pcSelection.draw) {
            const node = stream.tree[index];
            const bytes = stream.bytes(index);
            if (!node || !bytes) continue;
            if (!rayHitsCube(o, d, node.min, node.size, maxLocal)) continue;
            const spacing = levelSpacing(stream.header, node.level);
            const count = bytes.byteLength / POINT_STRIDE;
            for (let i = 0; i < count; i++) {
                const p = readPosition(bytes, i, node.min, node.size);
                const px = p[0] - o[0], py = p[1] - o[1], pz = p[2] - o[2];
                const t = px * d[0] + py * d[1] + pz * d[2];
                if (t <= 0 || t > maxLocal || t >= bestT) continue;
                if (this.cropEnabled && !insideCrop(p, this.cropMin, this.cropMax)) continue;
                const cx = px - d[0] * t, cy = py - d[1] * t, cz = pz - d[2] * t;
                const r = Math.max(spacing * 0.75, t * PICK_ANGLE);
                if (cx * cx + cy * cy + cz * cz > r * r) continue;
                if (this.hiddenClasses.length && this.hiddenClasses.includes(bytes[i * POINT_STRIDE + 11])) continue;
                bestT = t;
                best = { t: t / unit, instance: index * PICK_NODE_STRIDE + i };
            }
        }
        return best;
    }

    /** What a pick's `instance` hit: the point's world position, colour, intensity and class; null if it is gone. */
    public pointInfo(instance: number): (PointRecord & { world: [number, number, number] }) | null {
        const node = this.stream.tree[Math.floor(instance / PICK_NODE_STRIDE)];
        const bytes = node ? this.stream.bytes(node.index) : null;
        const i = instance % PICK_NODE_STRIDE;
        if (!node || !bytes || i >= bytes.byteLength / POINT_STRIDE) return null;
        const record = readPoint(bytes, i, node.min, node.size);
        const w = vec3.transformMat4(vec3.create(), vec3.fromValues(...record.position), this.worldTransform);
        return { ...record, world: [w[0], w[1], w[2]] };
    }

    // ---- Saving -------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            pointCloudId: this.pointCloudId, colorMode: this.colorMode,
            elevationGradient: this.elevationGradient, intensityGradient: this.intensityGradient,
            elevationAuto: this.elevationAuto, elevationMin: this.elevationMin, elevationMax: this.elevationMax,
            classColors: this.classColors.slice(), hiddenClasses: this.hiddenClasses.slice(),
            pointSize: this.pointSize, sizeMode: this.sizeMode, minPointSize: this.minPointSize, maxPointSize: this.maxPointSize,
            shape: this.shape, pointBudget: this.pointBudget, detail: this.detail,
            edlStrength: this.edlStrength, edlRadius: this.edlRadius, brightness: this.brightness,
            cropEnabled: this.cropEnabled, cropMin: this.cropMin.slice(), cropMax: this.cropMax.slice(),
            ...writeContentSource(this),
        };
    }

    public static readSettings(node: PointCloudNode, json: any): void {
        const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
        const vec = (v: unknown, fallback: [number, number, number]): [number, number, number] =>
            Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : fallback;
        if (typeof json.pointCloudId === 'string') node.pointCloudId = json.pointCloudId;
        readContentSource(node, json);
        if (POINT_COLOR_MODES.includes(json.colorMode)) node.colorMode = json.colorMode;
        if (json.elevationGradient) node.elevationGradient = parseGradient(json.elevationGradient, defaultElevationGradient());
        if (json.intensityGradient) node.intensityGradient = parseGradient(json.intensityGradient, defaultIntensityGradient());
        if (typeof json.elevationAuto === 'boolean') node.elevationAuto = json.elevationAuto;
        node.elevationMin = num(json.elevationMin, node.elevationMin);
        node.elevationMax = num(json.elevationMax, node.elevationMax);
        if (Array.isArray(json.classColors)) {
            node.classColors = Array.from({ length: CLASS_SLOTS }, (_, i) =>
                typeof json.classColors[i] === 'string' && /^#[0-9a-f]{6}$/i.test(json.classColors[i]) ? json.classColors[i] : defaultClassColor(i));
        }
        if (Array.isArray(json.hiddenClasses)) node.hiddenClasses = json.hiddenClasses.filter((c: unknown) => Number.isInteger(c) && (c as number) >= 0 && (c as number) < 256);
        node.pointSize = num(json.pointSize, node.pointSize, 0.1, 64);
        if (json.sizeMode === 'fixed' || json.sizeMode === 'adaptive') node.sizeMode = json.sizeMode;
        node.minPointSize = num(json.minPointSize, node.minPointSize, 0.5, 64);
        node.maxPointSize = num(json.maxPointSize, node.maxPointSize, 0.5, 128);
        if (json.shape === 'square' || json.shape === 'round') node.shape = json.shape;
        node.pointBudget = Math.round(num(json.pointBudget, node.pointBudget, 1000, 50_000_000));
        node.detail = num(json.detail, node.detail, 0.05, 8);
        node.edlStrength = num(json.edlStrength, node.edlStrength, 0, 10);
        node.edlRadius = num(json.edlRadius, node.edlRadius, 0.5, 4);
        node.brightness = num(json.brightness, node.brightness, 0, 100);
        if (typeof json.cropEnabled === 'boolean') node.cropEnabled = json.cropEnabled;
        node.cropMin = vec(json.cropMin, node.cropMin);
        node.cropMax = vec(json.cropMax, node.cropMax);
    }

    public static parse(parent: Node, json: any): void {
        const node = new PointCloudNode(json.name, json.id);
        PointCloudNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}

/** Whether the ray (o, unit d) enters the cube before `maxT`. */
function rayHitsCube(o: vec3, d: vec3, min: readonly number[], size: number, maxT: number): boolean {
    let t0 = 0, t1 = maxT;
    for (let a = 0; a < 3; a++) {
        const lo = min[a], hi = min[a] + size;
        if (Math.abs(d[a]) < 1e-12) { if (o[a] < lo || o[a] > hi) return false; continue; }
        let ta = (lo - o[a]) / d[a], tb = (hi - o[a]) / d[a];
        if (ta > tb) { const s = ta; ta = tb; tb = s; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) return false;
    }
    return true;
}

const scratch = [0, 0, 0];
/** Point `i`'s local position (into a shared scratch: copy it to keep it). */
function readPosition(bytes: Uint8Array, i: number, min: readonly number[], size: number): number[] {
    const o = i * POINT_STRIDE;
    const k = size / 65535;
    scratch[0] = min[0] + (bytes[o] | (bytes[o + 1] << 8)) * k;
    scratch[1] = min[1] + (bytes[o + 2] | (bytes[o + 3] << 8)) * k;
    scratch[2] = min[2] + (bytes[o + 4] | (bytes[o + 5] << 8)) * k;
    return scratch;
}

function insideCrop(p: readonly number[], min: readonly number[], max: readonly number[]): boolean {
    return p[0] >= min[0] && p[0] <= max[0] && p[1] >= min[1] && p[1] <= max[1] && p[2] >= min[2] && p[2] <= max[2];
}
