import { mat4, vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { boxBlendFractions, boxInverseMatrix, boxWeight, boxWorldBounds } from "./boxVolume";
import {
    environmentOf, parseEnvironmentParams, reverbPreset, REVERB_PRESETS, type EnvironmentParams, type EnvironmentSetting,
} from "../../../audio/reverbPresets";

/** No side goes below this, so the box never inverts. */
export const MIN_REVERB_ZONE_SIZE = 0.01;

export interface ReverbZoneOptions {
    size?: [number, number, number];
    blendDistance?: number;
    priority?: number;
    enabled?: boolean;
    /** A preset id (REVERB_PRESETS), or `custom` for `params`. */
    preset?: string;
    params?: Partial<EnvironmentParams>;
    /** A mixer snapshot laid over the mix while the listener is inside, at the zone's weight. '' for none. */
    snapshot?: string;
}

/**
 * A region with a sound of its own: while the LISTENER is inside the box, the place's reverb (the environment aux)
 * becomes the zone's, eased in over `blendDistance` at the faces, and its mixer snapshot (if it names one) lies over
 * the mix as strongly. A cave, a hall, a corridor, the inside of a tent.
 *
 * Where zones overlap they apply in `priority` order, lowest first, each blended over the result so far by its weight
 * (the larger box first at equal priority, so the more specific one wins); under them all is the project's default
 * environment. The box is `size` (full extents, local units) centred on the node, under its full transform: the same
 * box as an exposure volume (boxVolume.ts).
 */
export class ReverbZoneNode extends Node {
    private _size: [number, number, number];
    private _blendDistance: number;
    public priority: number;
    public enabled: boolean;
    private _preset: string;
    private _params: EnvironmentParams;
    private _snapshot: string;
    private _invScratch: mat4 = mat4.create();

    constructor(name: string, options: ReverbZoneOptions = {}, id: string = uuidv4()) {
        super(name, 'reverbZone', id);
        this._size = [10, 4, 10];
        if (options.size) this.size = options.size;
        this._blendDistance = Math.max(0, options.blendDistance ?? 2);
        this.priority = Number.isFinite(options.priority) ? options.priority! : 0;
        this.enabled = options.enabled ?? true;
        this._preset = 'room';
        this._params = { ...reverbPreset('room')!.params };
        if (options.params) this._params = parseEnvironmentParams(options.params, this._params);
        if (options.preset) this.preset = options.preset;
        this._snapshot = typeof options.snapshot === 'string' ? options.snapshot : '';
    }

    public get size(): [number, number, number] { return this._size; }
    public set size(v: [number, number, number]) {
        const s = (x: number) => Math.max(MIN_REVERB_ZONE_SIZE, Number.isFinite(+x) ? +x : 0);
        this._size = [s(v[0]), s(v[1]), s(v[2])];
    }

    /** Feather width in world units: the zone fades to nothing over this distance inside the faces. */
    public get blendDistance(): number { return this._blendDistance; }
    public set blendDistance(v: number) { this._blendDistance = Math.max(0, +v || 0); }

    /**
     * Which place it sounds like: a preset id (`room`, `hall`, `corridor`, `cave`, `cathedral`, `forest`,
     * `underwater`, `none`) or `custom`. Picking a preset copies its params, so switching to `custom` starts from it.
     */
    public get preset(): string { return this._preset; }
    public set preset(v: string) {
        if (v === 'custom') { this._preset = 'custom'; return; }
        const p = reverbPreset(v);
        if (!p) return;
        this._preset = p.id;
        this._params = { ...p.params };
    }

    /** Seconds the tail rings. Setting a param makes the zone `custom`. */
    public get decay(): number { return this._params.decay; }
    public set decay(v: number) { this._setParam({ decay: v }); }
    /** Seconds before the tail starts. */
    public get preDelay(): number { return this._params.preDelay; }
    public set preDelay(v: number) { this._setParam({ preDelay: v }); }
    /** Hz above which the tail's highs are cut. */
    public get damping(): number { return this._params.damping; }
    public set damping(v: number) { this._setParam({ damping: v }); }
    /** dB of reverb heard. */
    public get wet(): number { return this._params.wet; }
    public set wet(v: number) { this._setParam({ wet: v }); }

    /** The mixer snapshot laid over the mix inside the zone, by id or name; '' for none. */
    public get snapshot(): string { return this._snapshot; }
    public set snapshot(v: string) { this._snapshot = typeof v === 'string' ? v.trim() : ''; }

    /** The reverb the zone plays. */
    public get environment(): EnvironmentParams { return environmentOf(this.setting); }
    /** The zone's place as stored: a preset, or custom params. */
    public get setting(): EnvironmentSetting {
        return this._preset === 'custom' ? { preset: 'custom', params: { ...this._params } } : { preset: this._preset };
    }

    /** world -> volume unit cube (containment = |xyz| <= 0.5). */
    public get invVolumeMatrix(): mat4 { return boxInverseMatrix(this._invScratch, this.worldTransform, this._size); }

    /** How much of the zone applies at a world point: 1 inside, easing to 0 at the faces, 0 outside or disabled. */
    public weightAt(p: vec3): number {
        if (!this.enabled) return 0;
        return boxWeight(p, this.invVolumeMatrix, boxBlendFractions(this._size, this.worldScale, this._blendDistance));
    }

    /** World volume of the box, for ordering equal priorities. */
    public get worldVolume(): number {
        const ws = this.worldScale;
        return Math.abs(this._size[0] * ws[0] * this._size[1] * ws[1] * this._size[2] * ws[2]);
    }

    public getBoundingBox(): { min: vec3, max: vec3 } { return boxWorldBounds(this.worldTransform, this._size); }

    private _setParam(p: Partial<EnvironmentParams>): void {
        this._params = parseEnvironmentParams({ ...this._params, ...p }, this._params);
        this._preset = 'custom';
    }

    protected _serializePayload(): any {
        return {
            reverbZone: {
                size: [...this._size], blendDistance: this._blendDistance, priority: this.priority, enabled: this.enabled,
                preset: this._preset, ...(this._preset === 'custom' ? { params: { ...this._params } } : {}),
                ...(this._snapshot ? { snapshot: this._snapshot } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new ReverbZoneNode(json.name, json.reverbZone ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }
}

/** Every preset id a zone takes, `custom` last. */
export const REVERB_ZONE_PRESETS: readonly string[] = [...REVERB_PRESETS.map(p => p.id), 'custom'];
