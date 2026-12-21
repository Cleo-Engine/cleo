import { cropKey, croppedBounds } from "./cropBounds";
import { v4 as uuidv4 } from 'uuid';
import { mat4, vec3 } from 'gl-matrix';
import { Node } from "./node";
import { MAX_SH_DEGREE } from "../../../splats/container";
import { SplatStream } from "../../../splats/stream";
import { SplatSorter } from "../../../splats/sorter";
import type { SplatSelection } from "../../../splats/lod";
import { BoundScanContent, ContentReveal, contentLoadState, streamKeyOf } from "./contentSource";
import { URL_PAYLOAD_PREFIX } from "../../assets/payloadSources";
import type { BoundAssetAccess, BoundAssetRequest, BoundAssetState, BoundAssetTarget } from "../boundAsset";

/** Picking: how wide a ray is, as an angle (radians). */
const PICK_ANGLE = 0.004;
/** A pick's instance number packs the tree node and the splat: node * PICK_NODE_STRIDE + splat. */
const PICK_NODE_STRIDE = 2 ** 20;
/** How large on screen (pixels) a node's merged splats may get at Detail 1 before its children replace it. */
const THRESHOLD_PX = 1.5;

/** A view a Gaussian Splats node chooses its detail for (the renderer's camera). */
export interface SplatView {
    /** The eye and the view's forward direction, world. */
    eye: ArrayLike<number>;
    forward: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective), or pixels per unit (orthographic). */
    projScale: number;
    orthographic: boolean;
    /** Whether a world box is in view (the frustum). */
    inView(min: vec3, max: vec3): boolean;
}

const NO_SELECTION: SplatSelection = { draw: [], want: [], keep: [], splats: 0 };

/**
 * How a capture's colours are shown. `exact`: as they were captured, the colours of the photographs it was made from,
 * drawn after the tone mapping. `scene`: as light in the scene, through its exposure, fog and tone mapping.
 */
export type SplatColours = 'exact' | 'scene';
export const SPLAT_COLOURS: readonly SplatColours[] = ['exact', 'scene'];

/**
 * Gaussian Splats: a captured place or object, millions of small soft blobs of colour that together look like the
 * photographs they were made from, from any angle. Its splats come from a splat asset (src/splats), a tree of detail
 * levels read as the view needs them: far away a region draws a few merged splats, close up its own.
 *
 * Splats are unlit (their colour is the light they were captured in) and see-through at their edges: they are
 * drawn among the transparent things of the scene, farthest first, and hidden behind what is solid.
 */
export class SplatNode extends Node implements BoundAssetTarget {
    /** The splat asset shown (unless a Data Binding shows another: {@link boundContent}). */
    public splatsId: string = '';
    /**
     * How its colours show. `exact` (the default): as captured, laid over the image after the tone mapping, so the
     * scene's exposure, fog and bloom never change them; what is solid in front still hides them. `scene`: as light in
     * the scene, exposed and tone mapped with it, for a capture that should sit in a scene's own light.
     */
    public colours: SplatColours = 'exact';
    /** A multiplier on the colours. */
    public brightness: number = 1;
    /** A multiplier on every splat's size. */
    public splatScale: number = 1;
    /** The highest spherical harmonic degree drawn (lower costs less; the asset's own is the most). */
    public shDegree: number = MAX_SH_DEGREE;
    /** Splats fainter than this are not drawn. */
    public minOpacity: number = 0;
    /** The most splats drawn at once: past it, far regions stay at a coarser level. */
    public splatBudget: number = 2_000_000;
    /** How fine to go: above 1, finer levels come in while they are already small on screen; below 1, later. */
    public detail: number = 1;
    /** Draw only what lies in this box (local metres). */
    public cropEnabled: boolean = false;
    public cropMin: [number, number, number] = [-10, -10, -10];
    public cropMax: [number, number, number] = [10, 10, 10];

    /** The asset's tree, read as the view asks for it. */
    public readonly stream = new SplatStream();
    /** The draw order, worked out as the view moves (where the GPU does not sort). */
    public readonly sorter = new SplatSorter();
    /** When the content first showed, and its events. */
    public readonly contentReveal = new ContentReveal();
    /** What a Data Binding put in it instead of its asset (runtime only, never saved). */
    public readonly boundContent = new BoundScanContent();
    /** @experimental */
    public readonly boundAssetKind = 'splat' as const;

    private _splatInverse = mat4.create();
    private _splatInverseVersion = -1;
    private _splatBox = { min: vec3.create(), max: vec3.create() };
    private _splatBoxKey = '';
    private _splatSphere = { center: vec3.create(), radius: 0 };
    private _splatSelection: SplatSelection = NO_SELECTION;
    private _cutComplete = false;

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'splats', id);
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
        return this.boundContent.key !== null && this.boundContent.progressive;
    }

    /** The id the stream reads: the asset's, or the address's. */
    public get contentKey(): string { return this.boundContent.key ?? this.splatsId; }
    /** The address's download state (null for an asset). */
    public get contentLoad() {
        const key = this.contentKey;
        return key.startsWith(URL_PAYLOAD_PREFIX) ? contentLoadState('splats', key) : null;
    }
    /**
     * Whether the last view's splats were all read (nothing more to read for it, or nothing more that fits): what a
     * node waits for before it first shows, unless it shows its content progressively.
     */
    public get cutComplete(): boolean { return this._cutComplete; }
    /** Whether the renderer may draw it now. */
    public get contentShown(): boolean { return this._progressive || this.contentReveal.revealed; }

    /** The capture's own splats (0 before its header is read). */
    public get splatCount(): number { return this.stream.header?.count ?? 0; }
    /** Splats in memory now, merged ones included. */
    public get loadedSplats(): number { return this.stream.loadedSplats; }
    /** Splats the last view chose to draw. */
    public get drawnSplats(): number { return this._splatSelection.splats; }
    /** The tree nodes the last view chose to draw. */
    public get drawnNodes(): readonly number[] { return this._splatSelection.draw; }
    /** Tree nodes the last view still waits for. */
    public get pendingNodes(): number { return this._splatSelection.want.length; }
    /** The degree drawn: the lower of the asset's and {@link shDegree}. */
    public get drawnShDegree(): number {
        return Math.max(0, Math.min(this.stream.header?.shDegree ?? 0, Math.round(this.shDegree)));
    }

    /** The local frame's inverse, kept until the node moves. */
    public localFrame(): mat4 {
        if (this._splatInverseVersion !== this.transformVersion) {
            mat4.invert(this._splatInverse, this.worldTransform);
            this._splatInverseVersion = this.transformVersion;
        }
        return this._splatInverse;
    }

    /** A local box's world box. */
    private _splatWorldBox(b: ArrayLike<number>, o: number, outMin: vec3, outMax: vec3): void {
        const m = this.worldTransform;
        vec3.set(outMin, Infinity, Infinity, Infinity);
        vec3.set(outMax, -Infinity, -Infinity, -Infinity);
        const p = vec3.create();
        for (let c = 0; c < 8; c++) {
            vec3.set(p, b[o + (c & 1 ? 3 : 0)], b[o + 1 + (c & 2 ? 3 : 0)], b[o + 2 + (c & 4 ? 3 : 0)]);
            vec3.transformMat4(p, p, m);
            vec3.min(outMin, outMin, p);
            vec3.max(outMax, outMax, p);
        }
    }

    /**
     * Choose the tree nodes `view` draws this frame within the splat budget, and ask for the ones it still lacks (the
     * renderer calls this once a frame, before drawing; `frame` counts frames). Returns the nodes to draw.
     */
    public chooseNodes(view: SplatView, frame: number): readonly number[] {
        const stream = this.stream;
        const key = this.contentKey;
        this.contentReveal.follow(key);
        // While a capture file builds, a node that shows its content progressively draws the preview of what has arrived.
        const streamKey = streamKeyOf('splats', key, this._progressive);
        const onPreview = streamKey !== key;
        if (stream.assetId !== streamKey) stream.setAsset(streamKey);
        else stream.checkSources();
        if (stream.status === 'error' || stream.status === 'missing') this.contentReveal.fail(this, stream.message ?? 'The splats could not be read');
        const header = stream.header;
        this._cutComplete = false;
        if (!header || !this.visible) {
            this._splatSelection = NO_SELECTION;
            const load = this.contentLoad;
            if (load && load.total > 0) this.contentReveal.progress(this, load.phase === 'building' ? load.done : load.done / load.total * 0.5);
            return this._splatSelection.draw;
        }
        const inverse = this.localFrame();
        const eye = vec3.transformMat4(vec3.create(), vec3.fromValues(view.eye[0], view.eye[1], view.eye[2]), inverse);
        const scale = this.worldScale;
        const worldScale = Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2])) || 1;
        const bounds = header.nodes.bounds;
        const wMin = vec3.create(), wMax = vec3.create();
        const crop = this.cropEnabled;
        const inView = (i: number) => {
            if (crop) {
                for (let a = 0; a < 3; a++) {
                    if (bounds[i * 6 + a] > this.cropMax[a] || bounds[i * 6 + 3 + a] < this.cropMin[a]) return false;
                }
            }
            this._splatWorldBox(bounds, i * 6, wMin, wMax);
            return view.inView(wMin, wMax);
        };
        this._splatSelection = stream.select({
            // Perspective sizes are ratios of local lengths, which the node's scale does not change; an orthographic
            // view's are pixels per world unit, which it does.
            eye, projScale: view.orthographic ? view.projScale * worldScale : view.projScale, orthographic: view.orthographic, inView,
        }, {
            budget: Math.max(1, this.splatBudget),
            thresholdPx: THRESHOLD_PX / Math.max(0.05, this.detail),
        }, frame);
        const selection = this._splatSelection;
        // Complete: nothing left to read for this view, or nothing more that fits (no read went out).
        this._cutComplete = !onPreview && selection.draw.length > 0 && (selection.want.length === 0 || stream.pending === 0);
        if (!this.contentReveal.revealed) {
            const wanted = stream.reads + selection.want.length;
            const base = key.startsWith(URL_PAYLOAD_PREFIX) ? 0.5 : 0;
            this.contentReveal.progress(this, base + (1 - base) * (wanted > 0 ? stream.reads / wanted : 0));
        }
        return selection.draw;
    }

    /** The view's eye and forward in the capture's own frame (forward unit length). */
    public localView(eye: ArrayLike<number>, forward: ArrayLike<number>): { eye: number[]; forward: number[] } {
        const inv = this.localFrame();
        const e = vec3.transformMat4(vec3.create(), vec3.fromValues(eye[0], eye[1], eye[2]), inv);
        const f = vec3.transformMat4(vec3.create(), vec3.fromValues(eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]), inv);
        vec3.subtract(f, f, e);
        vec3.normalize(f, f);
        return { eye: [e[0], e[1], e[2]], forward: [f[0], f[1], f[2]] };
    }

    // ---- Bounds and picking -------------------------------------------------------------------------------

    public override getBoundingBox(): { min: vec3, max: vec3 } {
        const header = this.stream.header;
        if (!header) return super.getBoundingBox();
        const key = `${this.transformVersion}|${this.stream.assetId}|${cropKey(this)}`;
        if (key !== this._splatBoxKey) {
            // What it draws: the capture's box, cut to the crop box while that is on.
            const b = croppedBounds(header.bounds.min, header.bounds.max, this);
            this._splatWorldBox([...b.min, ...b.max], 0, this._splatBox.min, this._splatBox.max);
            this._splatBoxKey = key;
        }
        return this._splatBox;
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
        vec3.lerp(this._splatSphere.center, box.min, box.max, 0.5);
        this._splatSphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._splatSphere;
    }

    /**
     * The drawn splat centre a world ray passes nearest, within a cone a few pixels wide. `instance` packs the tree
     * node and the splat in it (`node * 2^20 + splat`).
     */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        const stream = this.stream;
        if (!stream.header || !this.visible || !this.contentShown) return null;
        const inv = this.localFrame();
        const o = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0], origin[1], origin[2]), inv);
        const far = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]), inv);
        const d = vec3.subtract(vec3.create(), far, o);
        const unit = vec3.length(d);
        if (!(unit > 0)) return null;
        vec3.scale(d, d, 1 / unit);
        const maxLocal = maxT * unit;
        const minOpacity = Math.max(1 / 255, this.minOpacity);
        let bestT = Infinity, best = -1;
        // What is drawn: the last view's nodes, or every node in memory before any view chose.
        const nodes = this._splatSelection.draw.length > 0 ? this._splatSelection.draw
            : stream.header.partCounts.map((_, i) => i).filter(i => stream.resident(i));
        for (const node of nodes) {
            const c = stream.centresOf(node);
            if (!c) continue;
            const count = c.length / 4;
            for (let i = 0; i < count; i++) {
                const k = i * 4;
                if (c[k + 3] < minOpacity) continue;
                const px = c[k] - o[0], py = c[k + 1] - o[1], pz = c[k + 2] - o[2];
                const t = px * d[0] + py * d[1] + pz * d[2];
                if (t <= 0 || t > maxLocal || t >= bestT) continue;
                if (this.cropEnabled && (c[k] < this.cropMin[0] || c[k] > this.cropMax[0] || c[k + 1] < this.cropMin[1]
                    || c[k + 1] > this.cropMax[1] || c[k + 2] < this.cropMin[2] || c[k + 2] > this.cropMax[2])) continue;
                const qx = px - d[0] * t, qy = py - d[1] * t, qz = pz - d[2] * t;
                const r = t * PICK_ANGLE + 0.01;
                if (qx * qx + qy * qy + qz * qz > r * r) continue;
                bestT = t;
                best = node * PICK_NODE_STRIDE + i;
            }
        }
        return best < 0 ? null : { t: bestT / unit, instance: best };
    }

    // ---- Saving -------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            splatsId: this.splatsId, brightness: this.brightness, splatScale: this.splatScale, shDegree: this.shDegree,
            minOpacity: this.minOpacity, splatBudget: this.splatBudget, detail: this.detail,
            cropEnabled: this.cropEnabled, cropMin: this.cropMin.slice(), cropMax: this.cropMax.slice(),
            // Written only when not the default, so a node saved before the choice existed keeps its bytes.
            ...(this.colours !== 'exact' ? { colours: this.colours } : {}),
        };
    }

    public static readSettings(node: SplatNode, json: any): void {
        const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
        const vec = (v: unknown, fallback: [number, number, number]): [number, number, number] =>
            Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : fallback;
        if (typeof json.splatsId === 'string') node.splatsId = json.splatsId;
        if (SPLAT_COLOURS.includes(json.colours)) node.colours = json.colours;
        node.brightness = num(json.brightness, node.brightness, 0, 100);
        node.splatScale = num(json.splatScale, node.splatScale, 0.01, 10);
        node.shDegree = Math.round(num(json.shDegree, node.shDegree, 0, MAX_SH_DEGREE));
        node.minOpacity = num(json.minOpacity, node.minOpacity, 0, 1);
        node.splatBudget = Math.round(num(json.splatBudget, node.splatBudget, 1000, 100_000_000));
        node.detail = num(json.detail, node.detail, 0.05, 8);
        if (typeof json.cropEnabled === 'boolean') node.cropEnabled = json.cropEnabled;
        node.cropMin = vec(json.cropMin, node.cropMin);
        node.cropMax = vec(json.cropMax, node.cropMax);
    }

    public static parse(parent: Node, json: any): void {
        const node = new SplatNode(json.name, json.id);
        SplatNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}
