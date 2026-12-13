import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { playFootstep, type FootstepOptions } from "../../../audio/footsteps";
import type { SurfaceData } from "../../../audio/surfaces";
import { clamp01, finiteOr } from "../../math";

export interface FootstepsOptions {
    /** The clip marker a step is: `footstep` by default; `'channel:name'` for another channel than `animation`. */
    event?: string;
    /** The surface (an id) for ground that names none, before the project's default. */
    fallbackSurface?: string | null;
    /** 0..1, every step's level on top of the pace's. */
    volume?: number;
    /** 0..1: how loud a step at a standstill is, against one at `fullSpeed`. */
    quietVolume?: number;
    /** m/s at which steps are at their full level. */
    fullSpeed?: number;
    /** Metres below the node the ground is looked for. */
    rayLength?: number;
    enabled?: boolean;
}

const DEFAULTS = { event: 'footstep', volume: 1, quietVolume: 0.35, fullSpeed: 5, rayLength: 1 };

/**
 * Footsteps that sound like the ground: placed under a character, it listens for its clip markers (`footstep` by
 * default, on any clip the character's animator plays) and plays the footstep sound of what the character stands on —
 * found with a ray down from this node, resolved through the project's surfaces (water, the collider stood on, the
 * landscape's dominant surface, the default) — as loud as the character moves.
 *
 * Put it at the character's feet (its origin is usually there). A script can step it by hand with {@link step}, or
 * use `Surfaces.footstep(node)` without a node of this kind.
 */
export class FootstepsNode extends Node {
    private _event: string;
    public fallbackSurface: string | null;
    private _volume: number;
    private _quietVolume: number;
    private _fullSpeed: number;
    private _rayLength: number;
    public enabled: boolean;

    private _unlisten: (() => void) | null = null;
    /** Its own measured speed, for a walker with no body. */
    private _speed = 0;
    private _lastPosition: vec3 | null = null;
    /** The surface the last step was on (null: none sounded). */
    private _lastSurface: SurfaceData | null = null;

    constructor(name: string, options: FootstepsOptions = {}, id: string = uuidv4()) {
        super(name, 'footsteps', id);
        this._event = typeof options.event === 'string' && options.event.trim() ? options.event.trim() : DEFAULTS.event;
        this.fallbackSurface = typeof options.fallbackSurface === 'string' && options.fallbackSurface ? options.fallbackSurface : null;
        this._volume = clamp01(finiteOr(options.volume, DEFAULTS.volume));
        this._quietVolume = clamp01(finiteOr(options.quietVolume, DEFAULTS.quietVolume));
        this._fullSpeed = Math.max(0.1, finiteOr(options.fullSpeed, DEFAULTS.fullSpeed));
        this._rayLength = Math.max(0.05, finiteOr(options.rayLength, DEFAULTS.rayLength));
        this.enabled = options.enabled !== false;
    }

    // -----------------------------------------------------------------------------------------------
    // Lifecycle: listen while live
    // -----------------------------------------------------------------------------------------------

    public onSpawn(): void { this._listen(); }
    public onDespawn(): void { this._stopListening(); }

    public update(delta: number, time: number): void {
        super.update(delta, time);
        // Its own pace, eased over a tenth of a second: what a step is as loud as when nothing above has a body.
        if (!(delta > 0)) return;
        const p = this.worldPosition;
        if (this._lastPosition) {
            const v = vec3.distance(p, this._lastPosition) / delta;
            this._speed += (v - this._speed) * Math.min(1, delta / 0.1);
            vec3.copy(this._lastPosition, p);
        } else this._lastPosition = vec3.clone(p);
    }

    /** Listen at its parent (where the character's markers bubble up to), counted, so the animator fires them. */
    private _listen(): void {
        this._stopListening();
        const at = this.parent ?? this;
        const name = this._event.includes(':') ? this._event : `animation:${this._event}`;
        this._unlisten = at.addEventListener(name, () => { if (this.enabled) this.step(); }, { owner: this });
    }

    private _stopListening(): void {
        this._unlisten?.();
        this._unlisten = null;
    }

    // -----------------------------------------------------------------------------------------------
    // Stepping
    // -----------------------------------------------------------------------------------------------

    /**
     * Play one step now, under this node (see FootstepOptions; anything left out is this node's). Returns the surface
     * stepped on, or null when nothing sounded.
     */
    public step(options: FootstepOptions = {}): SurfaceData | null {
        const body = this._walkerHasBody();
        this._lastSurface = playFootstep(this, {
            ...(body ? {} : { speed: this._speed }),
            volume: this._volume, quiet: this._quietVolume, fullSpeed: this._fullSpeed, rayLength: this._rayLength,
            fallback: this.fallbackSurface, ...options,
        });
        return this._lastSurface;
    }

    /** The surface the last step was on, or null when it made no sound. */
    public get lastSurface(): SurfaceData | null { return this._lastSurface; }

    /** m/s it measures itself moving at (eased): its walker's pace when that has no body of its own. */
    public get measuredSpeed(): number { return this._speed; }

    private _walkerHasBody(): boolean {
        for (let n: Node | null = this; n; n = n.parent) if ((n as unknown as { body?: unknown }).body) return true;
        return false;
    }

    // -----------------------------------------------------------------------------------------------
    // Properties
    // -----------------------------------------------------------------------------------------------

    /** The clip marker it steps on. */
    public get event(): string { return this._event; }
    public set event(value: string) {
        const next = typeof value === 'string' && value.trim() ? value.trim() : DEFAULTS.event;
        if (next === this._event) return;
        this._event = next;
        if (this._unlisten) this._listen();
    }

    public get volume(): number { return this._volume; }
    public set volume(v: number) { this._volume = clamp01(finiteOr(v, this._volume)); }
    public get quietVolume(): number { return this._quietVolume; }
    public set quietVolume(v: number) { this._quietVolume = clamp01(finiteOr(v, this._quietVolume)); }
    public get fullSpeed(): number { return this._fullSpeed; }
    public set fullSpeed(v: number) { this._fullSpeed = Math.max(0.1, finiteOr(v, this._fullSpeed)); }
    public get rayLength(): number { return this._rayLength; }
    public set rayLength(v: number) { this._rayLength = Math.max(0.05, finiteOr(v, this._rayLength)); }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            footsteps: {
                event: this._event,
                ...(this.fallbackSurface ? { fallbackSurface: this.fallbackSurface } : {}),
                volume: this._volume, quietVolume: this._quietVolume, fullSpeed: this._fullSpeed, rayLength: this._rayLength,
                ...(this.enabled ? {} : { enabled: false }),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new FootstepsNode(json.name, json.footsteps ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }

    /** Selection bounds: a small box around its origin. */
    public getBoundingBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.2, p[1] - 0.2, p[2] - 0.2), max: vec3.fromValues(p[0] + 0.2, p[1] + 0.2, p[2] + 0.2) };
    }
}
