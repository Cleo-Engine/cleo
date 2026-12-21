/**
 * Surfaces: what the ground and the things in the world are made of, as far as sound is concerned. A surface is a
 * project asset (`.surface` in Studio) with the sound a footstep on it makes and the sound something hitting it makes;
 * colliders, a landscape's surfaces and water each name one by id, and the project names a default.
 *
 * This module is the data, the library an application resolves ids through, and the resolver itself. It imports no node
 * classes (the scene is read through the small structural types below), so the node modules and the audio ones can
 * both use it without a cycle.
 */

import { clamp, clamp01, finiteOr } from '../core/math';

/** One sound a surface makes: a sample, or a slice of it (a random one each time with `'*'`), with its level. */
export interface SoundChoice {
    /** The sample asset's id. */
    sampleId: string;
    /** `''` the whole sample, a slice's name, or `'*'` a different slice each play, never the one before. */
    slice: string;
    /** dB on top of the sample's own, -60..12. */
    volume: number;
    /** Semitones each play's pitch moves by, up to, either way. 0..12. */
    pitchVariation: number;
    /** 0..1: each play is quieter by a random share up to this. */
    volumeVariation: number;
}

export interface SurfaceData {
    id: string;
    name: string;
    /** What a footstep on it sounds like. */
    footsteps?: SoundChoice;
    /** What something hitting it sounds like. */
    impacts?: SoundChoice;
    /** m/s: a hit slower than this makes no sound. */
    impactMinSpeed: number;
    /** m/s: a hit this fast or faster is at its full volume. */
    impactFullSpeed: number;
    /** A tint for the asset in Studio's explorer, `#rrggbb`. The engine ignores it. */
    color?: string;
}

export const DEFAULT_IMPACT_MIN_SPEED = 1;
export const DEFAULT_IMPACT_FULL_SPEED = 8;

/** A point at least this deep in water is on the water's surface, whatever the bed is made of. */
export const SURFACE_WATER_DEPTH = 0.03;

const DEFAULT_CHOICE: SoundChoice = { sampleId: '', slice: '', volume: 0, pitchVariation: 0, volumeVariation: 0 };

/** A sound choice from anything; undefined when it names no sample. */
export function parseSoundChoice(raw: unknown): SoundChoice | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Partial<SoundChoice>;
    if (typeof r.sampleId !== 'string' || !r.sampleId) return undefined;
    return {
        sampleId: r.sampleId,
        slice: typeof r.slice === 'string' ? r.slice : '',
        volume: clamp(finiteOr(r.volume, 0), -60, 12),
        pitchVariation: clamp(finiteOr(r.pitchVariation, 0), 0, 12),
        volumeVariation: clamp01(finiteOr(r.volumeVariation, 0)),
    };
}

/** A new sound choice for a sample, at its own level with no variation. */
export function soundChoice(sampleId: string, patch: Partial<SoundChoice> = {}): SoundChoice {
    return parseSoundChoice({ ...DEFAULT_CHOICE, ...patch, sampleId })!;
}

/** A surface from anything (a `.surface` file, a published application's list); null without an id. */
export function parseSurface(raw: unknown): SurfaceData | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id) return null;
    const footsteps = parseSoundChoice(r.footsteps);
    const impacts = parseSoundChoice(r.impacts);
    const min = Math.max(0, finiteOr(r.impactMinSpeed, DEFAULT_IMPACT_MIN_SPEED));
    return {
        id: r.id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'Surface',
        ...(footsteps ? { footsteps } : {}),
        ...(impacts ? { impacts } : {}),
        impactMinSpeed: min,
        impactFullSpeed: Math.max(min + 0.1, finiteOr(r.impactFullSpeed, DEFAULT_IMPACT_FULL_SPEED)),
        ...(typeof r.color === 'string' && /^#[0-9a-f]{6}$/i.test(r.color) ? { color: r.color } : {}),
    };
}

/** The samples a surface plays: what publishing collects, and what the reference graph links it to. */
export function surfaceSampleIds(surface: Pick<SurfaceData, 'footsteps' | 'impacts'>): string[] {
    const out: string[] = [];
    if (surface.footsteps?.sampleId) out.push(surface.footsteps.sampleId);
    if (surface.impacts?.sampleId && !out.includes(surface.impacts.sampleId)) out.push(surface.impacts.sampleId);
    return out;
}

/**
 * How loud a hit is, 0..1, from how fast it struck: silent under the surface's minimum speed, full at its full speed,
 * and rising with the square root between (a loudness curve: a gentle tap is still clearly a tap).
 */
export function impactLevel(speed: number, minSpeed: number, fullSpeed: number): number {
    if (!(speed >= minSpeed)) return 0;
    if (fullSpeed <= minSpeed) return 1;
    return Math.sqrt(clamp01((speed - minSpeed) / (fullSpeed - minSpeed)));
}

/**
 * How loud a step is, 0..1, from how fast the walker moves: `quiet` at a standstill, rising to 1 at `fullSpeed` m/s.
 */
export function stepLevel(speed: number, quiet: number, fullSpeed: number): number {
    if (!(fullSpeed > 0)) return 1;
    return clamp01(quiet + (1 - quiet) * clamp01(speed / fullSpeed));
}

// -----------------------------------------------------------------------------------------------
// The library
// -----------------------------------------------------------------------------------------------

/**
 * The project's surfaces by id, and its default: what every id in the scene resolves through. A published application
 * configures it from `config.audio.surfaces` (AudioManager.configure); Studio from its asset library.
 */
export class SurfaceLibrary {
    private _byId = new Map<string, SurfaceData>();
    private _defaultId: string | null = null;
    private _version = 0;

    /** Replace every surface, and the default (an id; one the list lacks is no default). */
    public configure(list: readonly unknown[] | null | undefined, defaultId?: string | null): void {
        this._byId.clear();
        for (const raw of list ?? []) {
            const s = parseSurface(raw);
            if (s) this._byId.set(s.id, s);
        }
        this._defaultId = typeof defaultId === 'string' && defaultId ? defaultId : null;
        this._version++;
    }

    /** Set the default alone. */
    public setDefault(id: string | null): void {
        this._defaultId = id || null;
        this._version++;
    }

    public get(id: string | null | undefined): SurfaceData | null {
        return id ? this._byId.get(id) ?? null : null;
    }

    /** The first surface with this name, case ignored. */
    public byName(name: string): SurfaceData | null {
        const want = name.trim().toLowerCase();
        for (const s of this._byId.values()) if (s.name.toLowerCase() === want) return s;
        return null;
    }

    public get list(): SurfaceData[] { return [...this._byId.values()]; }
    public get size(): number { return this._byId.size; }
    /** The default's id, when the library has it. */
    public get defaultId(): string | null { return this._defaultId && this._byId.has(this._defaultId) ? this._defaultId : null; }
    /** Bumped on every change. */
    public get version(): number { return this._version; }
    /** Whether any surface makes an impact sound: until one does, nothing listens for contacts. */
    public get anyImpacts(): boolean {
        for (const s of this._byId.values()) if (s.impacts) return true;
        return false;
    }
}

/** The one library an application resolves surfaces through. */
export const surfaceLibrary = new SurfaceLibrary();

// -----------------------------------------------------------------------------------------------
// The resolver
// -----------------------------------------------------------------------------------------------

/** A node as the resolver reads it: a collider names its surface; any node has a parent. */
export interface SurfaceNodeLike {
    readonly nodeType?: string;
    readonly parent: SurfaceNodeLike | null;
    readonly surface?: string | null;
}

/** The parts of a scene the resolver reads. */
export interface SurfaceSceneLike {
    readonly waterVolumes: Iterable<{ readonly soundSurface: string | null; depthAt(p: ArrayLike<number>): number }>;
    readonly landscapes: Iterable<{ surfaceAt(p: ArrayLike<number>): string | null }>;
}

/**
 * What a world point is made of, as a surface id (null when nothing says, not even the project's default):
 *  1. water, when the point is more than 3 cm under a water volume that names a surface;
 *  2. the hit node's nearest collider (it, or the first ancestor that is one) that names a surface;
 *  3. a landscape's dominant surface there, when the hit was the landscape (`hit === null`) or nothing says
 *     (`hit` undefined, a point alone); a hit node with no surface of its own does not reach through to the ground;
 *  4. the project's default.
 */
export function resolveSurfaceId(
    scene: SurfaceSceneLike | null | undefined, point: ArrayLike<number>, hit?: SurfaceNodeLike | null,
    library: SurfaceLibrary = surfaceLibrary,
): string | null {
    if (scene) {
        for (const water of scene.waterVolumes) {
            if (water.soundSurface && library.get(water.soundSurface) && water.depthAt(point) > SURFACE_WATER_DEPTH) return water.soundSurface;
        }
    }
    if (hit) {
        for (let n: SurfaceNodeLike | null = hit; n; n = n.parent) {
            if (n.nodeType === 'collider' && n.surface && library.get(n.surface)) return n.surface;
        }
    } else if (scene) {
        for (const landscape of scene.landscapes) {
            const id = landscape.surfaceAt(point);
            if (id && library.get(id)) return id;
        }
    }
    return library.defaultId;
}
