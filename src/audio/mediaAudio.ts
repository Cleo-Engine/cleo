// A media element's sound through Cleo's mixer: a Video node's soundtrack (src/modules/video) on a bus, at a volume,
// and for a screen in the world from where it stands. The element is taken into Howler's one Web Audio context
// (`createMediaElementSource`), so it is heard only through the graph from then on:
//
//   element -> gain (volume) -> [panner, a screen in the world] -> the bus's input (Mixer.inputFor)
//
// A device with no Web Audio keeps the element's own output, at the volume times the bus's fader chain.
//
// One route per element: an element can be taken into a context only once, so the route is kept on it.

import { Howler } from "howler";
import { AudioManager } from "./audioManager";
import type { SpatialSettings } from "./soundSettings";

const routes = new WeakMap<HTMLMediaElement, MediaAudio>();

export class MediaAudio {
    private readonly _gain: GainNode | null = null;
    private _panner: PannerNode | null = null;
    private _bus = '';
    private _volume = 1;

    private constructor(private readonly _element: HTMLMediaElement, ctx: AudioContext | null) {
        if (!ctx) return;
        const source = ctx.createMediaElementSource(_element);
        this._gain = ctx.createGain();
        source.connect(this._gain);
    }

    /** The route of `element`, made the first time it is asked for. */
    public static of(element: HTMLMediaElement): MediaAudio {
        let route = routes.get(element);
        if (!route) {
            // Howler makes its context with its first sound; a video may come before any. Its volume getter makes it.
            if (!Howler.ctx && !Howler.noAudio) Howler.volume();
            const audio = AudioManager.Instance;
            const ctx = audio.hasWebAudio ? Howler.ctx as AudioContext : null;
            route = new MediaAudio(element, ctx);
            routes.set(element, route);
        }
        return route;
    }

    /** Whether the sound goes through the mixer (else the element plays it itself, at {@link volume} x the bus faders). */
    public get mixed(): boolean { return this._gain !== null; }

    /**
     * Where the sound goes: `bus` (the mixer's; one it does not have plays on SFX) and, for a screen in the world, a
     * panner with `spatial`'s falloff (null: heard the same everywhere).
     */
    public route(bus: string, spatial: SpatialSettings | null): void {
        const gain = this._gain;
        if (!gain) { this._bus = bus; this._applyVolume(); return; }
        const ctx = gain.context;
        gain.disconnect();
        this._panner?.disconnect();
        this._panner = null;
        let out: AudioNode = gain;
        if (spatial) {
            const panner = ctx.createPanner();
            panner.panningModel = 'HRTF';
            panner.distanceModel = spatial.distanceModel;
            panner.refDistance = spatial.refDistance;
            panner.maxDistance = spatial.maxDistance;
            panner.rolloffFactor = spatial.rolloffFactor;
            gain.connect(panner);
            this._panner = panner;
            out = panner;
        }
        const input = AudioManager.Instance.mixer.inputFor(bus);
        if (input) out.connect(input);
        this._bus = bus;
        this._applyVolume();
    }

    /** 0..1, the sound's own level before the bus. */
    public get volume(): number { return this._volume; }
    public set volume(v: number) {
        this._volume = Math.max(0, Number.isFinite(v) ? v : 1);
        this._applyVolume();
    }

    /** Where a spatial route's sound comes from, in world space (the listener follows the active camera). */
    public setPosition(x: number, y: number, z: number): void {
        const p = this._panner;
        if (!p) return;
        if (p.positionX) { p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }
        else p.setPosition(x, y, z);
    }

    /** Let go of the bus (the node left the scene). The element stays taken into the context. */
    public disconnect(): void {
        this._gain?.disconnect();
        this._panner?.disconnect();
        this._panner = null;
    }

    private _applyVolume(): void {
        if (this._gain) { this._gain.gain.value = this._volume; this._element.volume = 1; return; }
        const bus = this._bus ? AudioManager.Instance.mixer.fallbackGain(this._bus) : 1;
        this._element.volume = Math.max(0, Math.min(1, this._volume * bus));
    }
}
