import { v4 as uuidv4 } from 'uuid';
import { mat4, vec3 } from 'gl-matrix';
import { Node } from "./node";
import { mapSourceConfigVersion } from "../../data/mapSourceConfig";
import { MapContent, type DrawnTile, type MapSettings } from "../../../mapTiles/content";
import { mapDate, mapSource, type MapSourceDef } from "../../../mapTiles/sources";
import { MAX_MAP_LATITUDE, MAX_MAP_ZOOM, type MapPosition } from "../../../mapTiles/geo";
import type { TileBox, TileView } from "../../../mapTiles/select";

/**
 * How a map's colours are shown. `exact`: as the pictures are, laid over the image after the tone mapping, whatever the
 * exposure. `scene`: the ground's own colour, lit by the scene's lights and shadowed by what stands on it.
 */
export type MapColours = 'exact' | 'scene';
export const MAP_COLOURS: readonly MapColours[] = ['exact', 'scene'];

/** The widest a map goes round its place, metres: past it the Earth no longer fits a scene's numbers and depths well. */
export const MAX_MAP_RADIUS = 50_000;

/** Who made what a map shows, for the credits line. */
export interface MapCredit { text: string; url: string }

/** The view a map chooses its tiles for (world space). */
export interface MapTilesView {
    eye: ArrayLike<number>;
    /** Pixels a length of 1 covers at distance 1 (perspective), or pixels per unit (orthographic). */
    projScale: number;
    orthographic: boolean;
    /** Whether a world box is in view. */
    inView(min: vec3, max: vec3): boolean;
}

/**
 * A map of a real place: satellite or aerial pictures of the ground laid on its relief, read as the camera needs them
 * from a map source (src/mapTiles/sources.ts). The node's origin is the place at its latitude and longitude: east is
 * +X, up is +Y, north is -Z, one unit a metre.
 *
 * A Data Binding can write any of its properties while the application runs: the `date` of a satellite's last pass, the
 * place something is at, the source to show.
 */
export class MapTilesNode extends Node {
    /** The place at the node's origin, degrees. */
    public latitude: number = 36.1069;
    public longitude: number = -112.1129;
    /** The origin lies on the ground there; off: at `height` metres above sea level. */
    public onGround: boolean = true;
    public height: number = 0;
    /** How far round the place the map goes, metres. */
    public radius: number = 10_000;
    /** The map source of the pictures; '' for none (the relief alone). */
    public imagery: string = 'open:sentinel2-2016';
    /** A second one over it: a satellite's pass, a survey, a weather layer; '' for none. */
    public overlay: string = '';
    public overlayOpacity: number = 1;
    /** The day the sources that keep one for each show: YYYY-MM-DD, or a timestamp of that day; '' for yesterday. */
    public date: string = '';
    /** The map source of the heights; '' for flat ground at sea level. */
    public terrain: string = 'open:mapterhorn';
    /** Heights stretched up and down from the origin. */
    public exaggeration: number = 1;
    public colours: MapColours = 'exact';
    /** A multiplier on the colours. */
    public brightness: number = 1;
    /** How much the relief is shaded in Exact colours, as a printed map's is (0: not at all). Without pictures it is all there is to see. */
    public relief: number = 0;
    /** Above 1, finer tiles at the same distance; below, fewer. */
    public detail: number = 1;
    /** The deepest zoom read. */
    public maxZoom: number = 20;
    /** Megabytes of pictures kept on the GPU. */
    public memoryBudget: number = 256;
    /** The line on screen naming who made what is shown, which most sources ask for. Off: show {@link credits} yourself. */
    public showCredits: boolean = true;

    /** The tiles as they are read, chosen and laid out. */
    public readonly content = new MapContent();

    private _mtInverse = mat4.create();
    private _mtInverseVersion = -1;
    private _mtSources = new Map<string, MapSourceDef | null>();
    private _mtSourcesVersion = -1;
    private _mtBox = { min: vec3.create(), max: vec3.create() };
    private _mtSphere = { center: vec3.create(), radius: 0 };

    constructor(name: string, id: string = uuidv4()) {
        super(name, 'mapTiles', id);
    }

    // ---- What it is doing --------------------------------------------------------------------------------

    /** The tiles the last view drew. */
    public get drawnTiles(): number { return this.content.drawn.length; }
    /** Tiles still on their way for the last view: 0 once it is complete. */
    public get pendingTiles(): number { return this.content.toCome; }
    /** Why a source shows nothing; null while all is well. */
    public get problem(): string | null {
        for (const id of [this.imagery, this.overlay, this.terrain]) if (id && !this._source(id)) return `No map source '${id}' in the project`;
        return this.content.problem;
    }
    /** Who made what is on screen: show it (the credits line does) wherever the map is shown. */
    public get credits(): MapCredit[] {
        const out: MapCredit[] = [];
        for (const s of this.content.sources) if (s.attribution && !out.some(c => c.text === s.attribution)) out.push({ text: s.attribution, url: s.attributionUrl });
        return out;
    }

    // ---- Places ------------------------------------------------------------------------------------------

    /**
     * Where a place is in the scene. `height` in metres above sea level; without one, on the ground (at sea level where
     * no heights have been read yet). Null until the map knows its own place's height: a frame or two after it starts.
     */
    public toScene(latitude: number, longitude: number, height?: number): vec3 | null {
        const at = this.content.toLocal(latitude, longitude, height ?? null);
        return at ? vec3.transformMat4(vec3.create(), at, this.worldTransform) : null;
    }

    /** The place a point of the scene is at. Null until the map knows its own place's height. */
    public toMap(point: ArrayLike<number>): MapPosition | null {
        const p = vec3.transformMat4(vec3.create(), vec3.fromValues(point[0], point[1], point[2]), this._inverse());
        return this.content.toMap(p[0], p[1], p[2]);
    }

    /** The ground's height at a place, metres above sea level, from the best heights read there so far; null before any. */
    public heightAt(latitude: number, longitude: number): number | null {
        return this.content.heightAt(latitude, longitude);
    }

    // ---- Drawing -----------------------------------------------------------------------------------------

    /** Choose the tiles `view` draws this frame and ask for the ones it lacks (the renderer calls this once a frame, before drawing). */
    public chooseTiles(view: MapTilesView, frame: number): readonly DrawnTile[] {
        const inverse = this._inverse();
        const eye = vec3.transformMat4(vec3.create(), vec3.fromValues(view.eye[0], view.eye[1], view.eye[2]), inverse);
        const scale = this.worldScale;
        const worldScale = Math.max(Math.abs(scale[0]), Math.abs(scale[1]), Math.abs(scale[2])) || 1;
        const min = vec3.create(), max = vec3.create();
        const local: TileView = {
            // Perspective sizes are ratios of local lengths, which the node's scale does not change; an orthographic
            // view's are pixels per world unit, which it does.
            eye, projScale: view.orthographic ? view.projScale * worldScale : view.projScale, orthographic: view.orthographic,
            inView: box => { this._tileBoxInWorld(box, min, max); return view.inView(min, max); },
        };
        return this.content.choose(this._settings(), local, frame);
    }

    /** The radius it is drawn to. */
    public get drawnRadius(): number { return Math.min(MAX_MAP_RADIUS, Math.max(10, this.radius)); }

    private _settings(): MapSettings {
        const finite = (v: number, fallback: number) => (Number.isFinite(v) ? v : fallback);
        return {
            // A binding may write anything: what is no place at all stays the last corner of the map.
            latitude: Math.min(MAX_MAP_LATITUDE, Math.max(-MAX_MAP_LATITUDE, finite(this.latitude, 0))),
            longitude: ((((finite(this.longitude, 0) + 180) % 360) + 360) % 360) - 180,
            height: this.onGround ? null : finite(this.height, 0),
            radius: this.drawnRadius,
            imagery: this._source(this.imagery, 'imagery'), overlay: this.overlayOpacity > 0 ? this._source(this.overlay, 'imagery') : null,
            terrain: this._source(this.terrain, 'terrain'), date: mapDate(this.date),
            exaggeration: Math.max(0, finite(this.exaggeration, 1)), detail: this.detail,
            maxZoom: Math.min(MAX_MAP_ZOOM, Math.max(0, Math.round(this.maxZoom))),
            budget: Math.max(16, this.memoryBudget) * 1048576,
        };
    }

    /** The source with that id, looked up once until the project's sources change. */
    private _source(id: string, holds?: MapSourceDef['holds']): MapSourceDef | null {
        if (this._mtSourcesVersion !== mapSourceConfigVersion()) {
            this._mtSources.clear();
            this._mtSourcesVersion = mapSourceConfigVersion();
        }
        let source = this._mtSources.get(id);
        if (source === undefined) this._mtSources.set(id, source = mapSource(id));
        return source && (!holds || source.holds === holds) ? source : null;
    }

    private _inverse(): mat4 {
        if (this._mtInverseVersion !== this.transformVersion) {
            mat4.invert(this._mtInverse, this.worldTransform);
            this._mtInverseVersion = this.transformVersion;
        }
        return this._mtInverse;
    }

    /** A local box's world box. */
    private _tileBoxInWorld(box: TileBox, outMin: vec3, outMax: vec3): void {
        const m = this.worldTransform;
        for (let a = 0; a < 3; a++) {
            let lo = m[12 + a], hi = lo;
            for (let b = 0; b < 3; b++) {
                const x = m[b * 4 + a] * box.min[b], y = m[b * 4 + a] * box.max[b];
                lo += Math.min(x, y);
                hi += Math.max(x, y);
            }
            outMin[a] = lo;
            outMax[a] = hi;
        }
    }

    // ---- Bounds and picking ------------------------------------------------------------------------------

    /** The map's box in its own frame: its circle, from the lowest to the highest ground drawn. */
    private _localBox(): TileBox {
        const r = this.drawnRadius;
        let low = 0, high = 0;
        for (const t of this.content.drawn) { low = Math.min(low, t.surface.mesh.min[1]); high = Math.max(high, t.surface.mesh.max[1]); }
        return { min: [-r, low, -r], max: [r, high, r] };
    }

    public override getBoundingBox(): { min: vec3, max: vec3 } {
        this._tileBoxInWorld(this._localBox(), this._mtBox.min, this._mtBox.max);
        return this._mtBox;
    }

    public override getBoundingSphere(): { center: vec3; radius: number } {
        const box = this.getBoundingBox();
        vec3.lerp(this._mtSphere.center, box.min, box.max, 0.5);
        this._mtSphere.radius = vec3.distance(box.min, box.max) / 2;
        return this._mtSphere;
    }

    /** The world matrix that makes a unit cube this node's box: what the selection outlines. */
    public selectionBox(out: mat4): mat4 | null {
        const { min, max } = this._localBox();
        mat4.translate(out, this.worldTransform, [0, (min[1] + max[1]) / 2, 0]);
        return mat4.scale(out, out, [max[0] - min[0], Math.max(1, max[1] - min[1]), max[2] - min[2]]);
    }

    /** Where a world ray meets the ground as it is drawn: what the Raycaster asks instead of the node's box. `t` in units of `dir`. */
    public raycastNode(origin: ArrayLike<number>, dir: ArrayLike<number>, maxT: number): { t: number; instance: number } | null {
        if (!this.visible || this.content.drawn.length === 0) return null;
        const inverse = this._inverse();
        const o = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0], origin[1], origin[2]), inverse);
        const end = vec3.transformMat4(vec3.create(), vec3.fromValues(origin[0] + dir[0], origin[1] + dir[1], origin[2] + dir[2]), inverse);
        const d = vec3.subtract(vec3.create(), end, o);
        const unit = vec3.length(d);
        if (!(unit > 0)) return null;
        vec3.scale(d, d, 1 / unit);
        const at = this.content.raycast(o, d, maxT * unit, this.drawnRadius);
        return at === null ? null : { t: at / unit, instance: 0 };
    }

    /** Stop reading and let go of every tile (the node leaves its scene). */
    public releaseStreams(): void { this.content.release(); }

    // ---- Saving ------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            latitude: this.latitude, longitude: this.longitude, onGround: this.onGround, height: this.height, radius: this.radius,
            imagery: this.imagery, overlay: this.overlay, overlayOpacity: this.overlayOpacity, date: this.date,
            terrain: this.terrain, exaggeration: this.exaggeration,
            colours: this.colours, brightness: this.brightness, relief: this.relief,
            detail: this.detail, maxZoom: this.maxZoom, memoryBudget: this.memoryBudget, showCredits: this.showCredits,
        };
    }

    public static readSettings(node: MapTilesNode, json: any): void {
        const num = (v: unknown, fallback: number, min: number, max: number) =>
            typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback;
        const text = (v: unknown, fallback: string) => (typeof v === 'string' ? v : fallback);
        node.latitude = num(json.latitude, node.latitude, -MAX_MAP_LATITUDE, MAX_MAP_LATITUDE);
        node.longitude = num(json.longitude, node.longitude, -180, 180);
        if (typeof json.onGround === 'boolean') node.onGround = json.onGround;
        node.height = num(json.height, node.height, -12_000, 100_000);
        node.radius = num(json.radius, node.radius, 10, MAX_MAP_RADIUS);
        node.imagery = text(json.imagery, node.imagery);
        node.overlay = text(json.overlay, node.overlay);
        node.overlayOpacity = num(json.overlayOpacity, node.overlayOpacity, 0, 1);
        node.date = text(json.date, node.date);
        node.terrain = text(json.terrain, node.terrain);
        node.exaggeration = num(json.exaggeration, node.exaggeration, 0, 20);
        if (MAP_COLOURS.includes(json.colours)) node.colours = json.colours;
        node.brightness = num(json.brightness, node.brightness, 0, 8);
        node.relief = num(json.relief, node.relief, 0, 1);
        node.detail = num(json.detail, node.detail, 0.1, 4);
        node.maxZoom = Math.round(num(json.maxZoom, node.maxZoom, 0, MAX_MAP_ZOOM));
        node.memoryBudget = num(json.memoryBudget, node.memoryBudget, 16, 4096);
        if (typeof json.showCredits === 'boolean') node.showCredits = json.showCredits;
    }

    public static parse(parent: Node, json: any): void {
        const node = new MapTilesNode(json.name, json.id);
        MapTilesNode.readSettings(node, json);
        Node.finishParse(node, parent, json);
    }
}
