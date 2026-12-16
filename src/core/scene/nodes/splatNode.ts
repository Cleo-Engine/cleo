import { v4 as uuidv4 } from 'uuid';
import { mat4, vec3 } from 'gl-matrix';
import { Node } from "./node";
import { MAX_SH_DEGREE } from "../../../splats/container";
import { SplatStream } from "../../../splats/stream";
import { SplatSorter } from "../../../splats/sorter";

/** Picking: how wide a ray is, as an angle (radians). */
const PICK_ANGLE = 0.004;

/**
 * Gaussian Splats: a captured place or object, millions of small soft blobs of colour that together look like the
 * photographs they were made from, from any angle. Its splats come from a splat asset (src/splats), read in parts
 * as the scene starts; each part shows as soon as it arrives.
 *
 * Splats are unlit (their colour is the light they were captured in) and see-through at their edges: they are
 * drawn among the transparent things of the scene, farthest first, and hidden behind what is solid.
 */
export class SplatNode extends Node {
    /** The splat asset shown. */
    public splatsId: string = '';
    /** A multiplier on the colours. */
    public brightness: number = 1;
    /** A multiplier on every splat's size. */
    public splatScale: number = 1;
    /** The highest spherical harmonic degree drawn (lower costs less; the asset's own is the most). */
    public shDegree: number = MAX_SH_DEGREE;
    /** Splats fainter than this are not drawn. */
    public minOpacity: number = 0;
    /** Draw only what lies in this box (local metres). */
    public cropEnabled: boolean = false;
    public cropMin: [number, number, number] = [-10, -10, -10];
    public cropMax: [number, number, number] = [10, 10, 10];

    /** The asset's parts as they are read. */
    public readonly stream = new SplatStream();
    /** The draw order, worked out as the view moves. */
    public readonly sorter = new SplatSorter();

    private _splatInverse = mat4.create();
    private _splatInverseVersion = -1;
    private _splatBox = { min: vec3.create(), max: vec3.create() };
    private _splatBoxKey = '';
    private _splatSphere = { center: vec3.create(), radius: 0 };

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'splats', id);
    }

    /** Splats in the asset (0 before its header is read). */
    public get splatCount(): number { return this.stream.header?.count ?? 0; }
    /** Splats read so far. */
    public get loadedSplats(): number { return this.stream.loadedSplats; }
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

    /**
     * Keep its asset reading and its order fresh for a view from world `eye` looking along world `forward` (the
     * renderer calls this once a frame, before drawing).
     */
    public prepareView(eye: ArrayLike<number>, forward: ArrayLike<number>): void {
        const stream = this.stream;
        if (stream.assetId !== this.splatsId) stream.setAsset(this.splatsId);
        else stream.checkSources();
        if (!stream.header || !this.visible) return;
        const inv = this.localFrame();
        const e = vec3.transformMat4(vec3.create(), vec3.fromValues(eye[0], eye[1], eye[2]), inv);
        const f = vec3.transformMat4(vec3.create(), vec3.fromValues(eye[0] + forward[0], eye[1] + forward[1], eye[2] + forward[2]), inv);
        vec3.subtract(f, f, e);
        vec3.normalize(f, f);
        this.sorter.update(stream, [e[0], e[1], e[2]], [f[0], f[1], f[2]]);
    }

    // ---- Bounds and picking -------------------------------------------------------------------------------

    public override getBoundingBox(): { min: vec3, max: vec3 } {
        const header = this.stream.header;
        if (!header) return super.getBoundingBox();
        const key = `${this.transformVersion}|${this.stream.assetId}`;
        if (key !== this._splatBoxKey) {
            const m = this.worldTransform, b = header.bounds;
            vec3.set(this._splatBox.min, Infinity, Infinity, Infinity);
            vec3.set(this._splatBox.max, -Infinity, -Infinity, -Infinity);
            const p = vec3.create();
            for (let c = 0; c < 8; c++) {
                vec3.set(p, c & 1 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 4 ? b.max[2] : b.min[2]);
                vec3.transformMat4(p, p, m);
                vec3.min(this._splatBox.min, this._splatBox.min, p);
                vec3.max(this._splatBox.max, this._splatBox.max, p);
            }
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

    /** The splat centre a world ray passes nearest, within a cone a few pixels wide. `instance` is the splat. */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        const stream = this.stream;
        if (!stream.header || !this.visible) return null;
        const inv = this.localFrame();
        const o = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0], origin[1], origin[2]), inv);
        const far = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]), inv);
        const d = vec3.subtract(vec3.create(), far, o);
        const unit = vec3.length(d);
        if (!(unit > 0)) return null;
        vec3.scale(d, d, 1 / unit);
        const maxLocal = maxT * unit;
        const c = stream.centres;
        const count = stream.header.count;
        const minOpacity = Math.max(1 / 255, this.minOpacity);
        let bestT = Infinity, best = -1;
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
            best = i;
        }
        return best < 0 ? null : { t: bestT / unit, instance: best };
    }

    // ---- Saving -------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            splatsId: this.splatsId, brightness: this.brightness, splatScale: this.splatScale, shDegree: this.shDegree,
            minOpacity: this.minOpacity, cropEnabled: this.cropEnabled, cropMin: this.cropMin.slice(), cropMax: this.cropMax.slice(),
        };
    }

    public static readSettings(node: SplatNode, json: any): void {
        const num = (v: unknown, fallback: number, min = -Infinity, max = Infinity) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
        const vec = (v: unknown, fallback: [number, number, number]): [number, number, number] =>
            Array.isArray(v) && v.length === 3 && v.every(x => typeof x === 'number' && Number.isFinite(x)) ? [v[0], v[1], v[2]] : fallback;
        if (typeof json.splatsId === 'string') node.splatsId = json.splatsId;
        node.brightness = num(json.brightness, node.brightness, 0, 100);
        node.splatScale = num(json.splatScale, node.splatScale, 0.01, 10);
        node.shDegree = Math.round(num(json.shDegree, node.shDegree, 0, MAX_SH_DEGREE));
        node.minOpacity = num(json.minOpacity, node.minOpacity, 0, 1);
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
