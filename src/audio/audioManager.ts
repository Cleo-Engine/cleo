import { Howler } from "howler";
import { v4 as uuidv4 } from 'uuid';
import { vec3 } from "gl-matrix";
import { Logger } from "../core/logger";
import { Sound } from "./sound";
import { Mixer } from "./buses";
import { DEFAULT_SOUND_SETTINGS, parseSoundSettings } from "./soundSettings";
import type { SoundSettings } from "./soundSettings";
import { AudioRecorder, audioRecorder, setAudioRecorder } from "./movieAudio";
import type { AudioLog } from "./movieAudio";
import { audioNow } from "./sound";
import { defaultAudioProjectSettings, parseAudioProjectSettings } from "./audioProjectSettings";
import type { AudioProjectSettings } from "./audioProjectSettings";
import { Environment } from "./environment";
import { blendEnvironments, decayStep, environmentOf, ENVIRONMENT_SILENT } from "./reverbPresets";
import type { EnvironmentParams } from "./reverbPresets";
import type { Scene } from "../core/scene/scene";
import { OneShots, type OneShotOptions } from "./oneShots";
import { surfaceLibrary } from "./surfaces";
import type { MusicPlayerHost } from "./music/musicPlayer";
import { configureCaptions } from "./captionsApi";
import { AudioClock } from "./audioClock";
import type { ListenerNode } from "../core/scene/nodes/listenerNode";

/**
 * The runtime registry of playable samples, and the audio stack's single entry point.
 *
 * Deliberately shaped like {@link TextureManager}: the same `addXFromBytes` / `addXFromFile` /
 * `getSource` / `serializeXBytes` / `removeX` surface, because every editor-side mechanism written
 * against that shape — the asset reconciler, the IndexedDB byte store, the publish packer — is then a
 * copy rather than a new design. A `Sound`'s id is the id its `SoundSampleAsset` is saved under, and it
 * is what a serialized `SoundNode` references.
 *
 * Registration is SYNCHRONOUS and decoding is not, the same invariant `TextureManager` documents: a
 * caller gets a usable id back immediately, so an import can serialize before the file has decoded.
 */
export class AudioManager {
    private static _instance: AudioManager | null = null;

    private readonly _sounds = new Map<string, Sound>();
    private readonly _mixer = new Mixer();
    /** Cached so a listener update that changes nothing does not touch the Web Audio graph every frame. */
    private readonly _listenerPosition = vec3.create();
    private readonly _listenerForward = vec3.fromValues(0, 0, -1);
    private readonly _listenerUp = vec3.fromValues(0, 1, 0);
    private _listenerSet = false;
    /** The audio clock at the last {@link frame}, so several scenes driving it in one frame advance it once. */
    private _lastFrame = -1;
    /** Whether the application was paused at the last frame, and the voices that pause paused (sample id -> voice ids). */
    private _appPaused = false;
    private readonly _pausedByApp = new Map<string, number[]>();
    /** The place's reverb on the live context (environment.ts), made when first needed. */
    private _environment: Environment | null = null;
    /** Audio-clock time the environment fell silent (it leaves the graph a moment later), or -1. */
    private _envSilentSince = -1;
    /** The reverb the listener is in now (zones over the project default). */
    private _place: EnvironmentParams = environmentOf({ preset: 'none' });
    /** The snapshots zones lay over the mix now, by name, and at what weight. */
    private _zoneOverlays = new Map<string, number>();
    /** The environment last logged into a recording movie. */
    private _recordedEnv: EnvironmentParams | null = null;

    private constructor() {
        // A bus added or removed can change where a sample's rack belongs: one on a missing bus plays on SFX until
        // its bus exists, and one on a deleted bus moves to SFX.
        this._mixer.onRoutesChanged(() => { for (const sound of this._sounds.values()) sound.rewire(); });
        // Howler suspends the context 30 s after its last voice stops, counting only its own voices: music stems and
        // stingers are buffer sources of their own, so an application whose only sound is music went silent half a
        // minute in, its clock (and every beat and event on it) stopped with it.
        Howler.autoSuspend = false;
        // Howler's first Howl "unlocks" audio, and for old Mobile Safari it then throws its context away and makes a new
        // one whenever the rate is not 44.1 kHz (howler.js `_unlockAudio`), which is every 48 kHz device (most PCs).
        // Everything built on the old one (the mixer's buses, every rack, the clock) is then on a closed context, and
        // the next sample's rack cannot connect to its bus ("cannot connect to an AudioNode belonging to a different
        // audio context"); the unload also drops every Howl. Cleo keeps the one context for the whole session.
        (Howler as unknown as { _mobileUnloaded: boolean })._mobileUnloaded = true;
    }

    private _clock: AudioClock | null = null;
    /**
     * The audio clock as heard (audioClock.ts): what context time is leaving the speakers now, and the context time
     * heard at any `performance.now()` moment (an input event's `timeStamp`). What music events and musicTime run on,
     * and what a script times a press against the music with.
     */
    public get clock(): AudioClock {
        return this._clock ??= new AudioClock(() => (this.hasWebAudio ? Howler.ctx : null));
    }

    public static get Instance(): AudioManager {
        if (!AudioManager._instance) AudioManager._instance = new AudioManager();
        return AudioManager._instance;
    }

    public get mixer(): Mixer { return this._mixer; }

    private _settings: AudioProjectSettings = defaultAudioProjectSettings();
    /** The project's audio settings (audioProjectSettings.ts), as last {@link configure}d. */
    public get settings(): AudioProjectSettings { return this._settings; }
    /**
     * Take the project's audio settings: its mixer and spatial budget. Studio calls it whenever they change; a published
     * application once, before its first scene. Anything left out reads as the default.
     */
    public configure(raw: AudioProjectSettings | unknown): void {
        this._settings = parseAudioProjectSettings(raw);
        this._mixer.configure(this._settings.mixer);
        // A published application's surfaces come with its audio settings (`config.audio.surfaces`); Studio keeps its
        // own library and configures surfaceLibrary from it, so without a list only the default changes.
        const surfaces = raw && typeof raw === 'object' ? (raw as { surfaces?: unknown }).surfaces : undefined;
        if (Array.isArray(surfaces)) surfaceLibrary.configure(surfaces, this._settings.defaultSurface);
        else surfaceLibrary.setDefault(this._settings.defaultSurface);
        // The project's caption defaults; the player's own choice still wins (captionsApi.ts).
        configureCaptions(this._settings.captions);
    }

    private readonly _oneShots = new OneShots(id => this.getSound(id));
    /** What registers a sample asked for and not registered (a published application's). See {@link setSoundLoader}. */
    private _loader: ((id: string) => Promise<boolean> | null) | null = null;
    /** Each sample asked of the loader, and whether it registered it. */
    private readonly _requests = new Map<string, Promise<boolean>>();

    /**
     * Play a sample once where something happened (world space), or unplaced with `null`: a footstep, an impact. On
     * the sample's own bus with its effects, at most a few of one sample at once (a new one takes the oldest's place).
     * Returns the voice's id, or null when the sample is missing. See oneShots.ts.
     */
    public playAt(sampleId: string, position: ArrayLike<number> | null, options?: OneShotOptions): number | null {
        return this._oneShots.play(sampleId, position, options);
    }

    /** Stop every one-shot {@link playAt} started. */
    public stopOneShots(): void { this._oneShots.stopAll(); }

    /** Decoded buffers by sample id (a music stem's), or the decode under way. */
    private readonly _decoded = new Map<string, AudioBuffer | 'decoding' | 'failed'>();

    /**
     * A sample's decoded audio, for what plays it on its own sources (music): null until it has decoded, the decode
     * started by the first ask. From the sample's kept bytes (Studio), else from howler's own decode (a published
     * application keeps no bytes): a voice started and stopped in the same task, so nothing is heard.
     */
    public decodedBuffer(sampleId: string): AudioBuffer | null {
        const got = this._decoded.get(sampleId);
        if (got instanceof AudioBuffer) return got;
        if (got) return null;
        const sound = this._sounds.get(sampleId);
        const ctx = Howler.ctx as AudioContext | undefined;
        if (!sound || !ctx) return null;
        this._decoded.set(sampleId, 'decoding');
        const done = (buffer: AudioBuffer | null) => {
            if (this._sounds.get(sampleId) !== sound) { this._decoded.delete(sampleId); return; }
            this._decoded.set(sampleId, buffer ?? 'failed');
        };
        const source = sound.source;
        if (source) {
            ctx.decodeAudioData(source.bytes.slice().buffer as ArrayBuffer).then(done, () => done(null));
        } else {
            // A sample shipped without preload has not decoded yet: ask howler to now.
            const howl = sound.howl as any;
            if (typeof howl.state === 'function' && howl.state() === 'unloaded') howl.load();
            sound.onLoad(() => {
                const howl = sound.howl as any;
                try {
                    const voice = howl.play();
                    howl.volume(0, voice);
                    const buffer = howl._soundById?.(voice)?._node?.bufferSource?.buffer ?? null;
                    howl.stop(voice);
                    done(buffer instanceof AudioBuffer ? buffer : null);
                } catch { done(null); }
            });
        }
        return null;
    }

    /** What a MusicPlayer plays through: the live context, the samples' decoded audio and their racks. */
    public musicHost(): MusicPlayerHost {
        return {
            ctx: () => (this.hasWebAudio ? Howler.ctx : null),
            heard: () => this.clock.heardNow(),
            buffer: id => this.decodedBuffer(id),
            input: id => this._sounds.get(id)?.inputNode ?? null,
            slice: (id, name) => {
                const cut = this._sounds.get(id)?.slices.find(s => s.name === name);
                return cut ? { start: cut.start, end: cut.end } : null;
            },
        };
    }
    public get sounds(): Map<string, Sound> { return this._sounds; }

    /** Whether the browser gave howler a real Web Audio graph. False means no effects and no buses. */
    public get hasWebAudio(): boolean { return !!Howler.ctx && !Howler.noAudio; }

    // -----------------------------------------------------------------------------------------------
    // Registration
    // -----------------------------------------------------------------------------------------------

    /**
     * Register a sample from its compressed bytes and return the id it is stored under.
     * Returns undefined for empty bytes — a caller treats that as "this file was not audio".
     */
    public addSoundFromBytes(
        bytes: Uint8Array, mime: string, settings?: SoundSettings, id?: string,
    ): string | undefined {
        if (!bytes || bytes.length === 0) return undefined;
        const identifier = id || uuidv4();

        // Replacing an existing id has to free the old one, or its Howl keeps the blob URL alive and
        // keeps playing. This is the path a re-import of the same asset takes.
        this._sounds.get(identifier)?.delete();

        try {
            const sound = new Sound(identifier, bytes, mime, settings ?? { ...DEFAULT_SOUND_SETTINGS }, this._mixer);
            this._sounds.set(identifier, sound);
            this._decoded.delete(identifier);
            return identifier;
        } catch (err) {
            Logger.print('warn', ['Failed to create sound', identifier, err], 'Audio');
            return undefined;
        }
    }

    /**
     * Register a sample from a Blob of its compressed bytes, keeping no copy of them: howler decodes it and
     * the blob: URL is let go. What a published application does with the sounds it reads from data.bin; such a
     * sample has no {@link Sound.source}, so it cannot be saved or published again.
     */
    public addSoundFromBlob(blob: Blob, mime: string, settings?: SoundSettings, id?: string): string | undefined {
        if (!blob || blob.size === 0) return undefined;
        const identifier = id || uuidv4();
        this._sounds.get(identifier)?.delete();
        try {
            const sound = new Sound(identifier, blob, mime, settings ?? { ...DEFAULT_SOUND_SETTINGS }, this._mixer, { retainSource: false });
            this._sounds.set(identifier, sound);
            this._decoded.delete(identifier);
            return identifier;
        } catch (err) {
            Logger.print('warn', ['Failed to create sound', identifier, err], 'Audio');
            return undefined;
        }
    }

    /**
     * Register a sample from a picked or dropped file. Returns the id SYNCHRONOUSLY so a caller can
     * assign it straight away, but the sample itself only exists once the file has been read.
     *
     * That gap is why `onRegistered` exists, and callers must use it. `TextureManager.addTextureFromFile`
     * can register its `Texture` object up front and fill it in later; a `Sound` cannot, because its Howl
     * is built around a blob URL over the bytes. So anything that reacts to the registry changing —
     * Studio's asset reconciler, which mints both record halves — has to be told when the read lands,
     * not when this returns. Firing that notification early is a silent failure: the reconciler runs
     * against a registry that does not hold the sample yet, mints nothing, and never runs again.
     */
    public addSoundFromFile(
        file: File,
        settings?: SoundSettings,
        id?: string,
        onRegistered?: (id: string | undefined) => void,
    ): string | undefined {
        if (!file) return undefined;
        const identifier = id || uuidv4();

        file.arrayBuffer()
            .then(buffer => {
                const registered = this.addSoundFromBytes(
                    new Uint8Array(buffer),
                    file.type || mimeOfName(file.name),
                    settings,
                    identifier,
                );
                onRegistered?.(registered);
            })
            .catch(() => {
                Logger.print('warn', ['Failed to read sound file:', file.name], 'Audio');
                onRegistered?.(undefined);
            });

        return identifier;
    }

    /**
     * The sample registered under `id`, or undefined. With a {@link setSoundLoader loader}, an absent id is asked of it
     * (once): the sample is there a moment later.
     */
    public getSound(id: string): Sound | undefined {
        const sound = this._sounds.get(id);
        if (!sound && this._loader) void this.requestSound(id);
        return sound;
    }

    /** Whether a sample is registered under `id` (asking no loader). */
    public hasSound(id: string): boolean { return this._sounds.has(id); }

    /**
     * Register samples as they are first asked for: `loader` is given an id {@link getSound} has not got, once, and
     * resolves whether it registered one under it (a published application loads each scene's sounds with the scene,
     * and this one late: a script that plays a sample no scene of it lists). Null stops it.
     *
     * @experimental
     */
    public setSoundLoader(loader: ((id: string) => Promise<boolean> | null) | null): void {
        this._loader = loader;
        this._requests.clear();
    }

    /**
     * Resolves whether sample `id` is registered: at once when it is, else once the {@link setSoundLoader loader} has
     * tried. Null without a loader.
     *
     * @experimental
     */
    public requestSound(id: string): Promise<boolean> | null {
        if (this._sounds.has(id)) return Promise.resolve(true);
        if (!this._loader) return null;
        let request = this._requests.get(id);
        if (!request) {
            request = (this._loader(id) ?? Promise.resolve(false)).catch(() => false);
            this._requests.set(id, request);
        }
        return request;
    }

    /** The compressed bytes a sample was built from, or null. Mirrors `TextureManager.getSource`. */
    public getSource(id: string): { bytes: Uint8Array; mime: string } | null {
        return this._sounds.get(id)?.source ?? null;
    }

    /**
     * Every registered sample's original bytes, for the bundle exporter and the publish packer.
     * Pass `ids` to take only what a build actually references.
     */
    public serializeSoundBytes(
        ids?: Iterable<string>,
    ): { id: string; bytes: Uint8Array; mime: string; settings: SoundSettings }[] {
        const wanted = ids ? new Set(ids) : null;
        const out: { id: string; bytes: Uint8Array; mime: string; settings: SoundSettings }[] = [];
        for (const [id, sound] of this._sounds) {
            if (wanted && !wanted.has(id)) continue;
            const source = sound.source;
            if (!source) continue;
            out.push({ id, bytes: source.bytes, mime: source.mime, settings: sound.settings });
        }
        return out;
    }

    public removeSound(id: string): void {
        this._requests.delete(id);
        const sound = this._sounds.get(id);
        if (!sound) return;
        // Unlike a texture — whose GPU object other holders may still draw — a sample has exactly one
        // owner, so removing it really does free it.
        sound.delete();
        this._sounds.delete(id);
        this._decoded.delete(id);
    }

    /** Retune a registered sample. No-op for an unknown id, which is routine during a load. */
    public applySettings(id: string, settings: SoundSettings): void {
        this._sounds.get(id)?.applySettings(parseSoundSettings(settings));
    }

    // -----------------------------------------------------------------------------------------------
    // Global control
    // -----------------------------------------------------------------------------------------------

    /**
     * Place the listener. Driven once per frame by the scene's late audio pass, from the active camera.
     *
     * Skips the write when nothing moved: `Howler.pos`/`orientation` walk every live voice's panner, and
     * a stationary camera would otherwise pay for that on every frame of the application.
     */
    /** Where the listener was last placed (the origin before the first frame). A Sound node steals its farthest voice by it. */
    public get listenerPosition(): Readonly<vec3> { return this._listenerPosition; }
    /** Where the listener faces (world). */
    public get listenerForward(): Readonly<vec3> { return this._listenerForward; }

    /** The Listener node a script chose to be heard from (`Audio.listener`), or null. The scene asks for it each frame. */
    public chosenListener: ListenerNode | null = null;

    public setListener(position: vec3, forward: vec3, up: vec3): void {
        const moved = !this._listenerSet
            || !vec3.exactEquals(position, this._listenerPosition)
            || !vec3.exactEquals(forward, this._listenerForward)
            || !vec3.exactEquals(up, this._listenerUp);
        if (!moved) return;

        vec3.copy(this._listenerPosition, position);
        vec3.copy(this._listenerForward, forward);
        vec3.copy(this._listenerUp, up);
        this._listenerSet = true;

        audioRecorder()?.listener(position, forward, up);
        Howler.pos(position[0], position[1], position[2]);
        Howler.orientation(forward[0], forward[1], forward[2], up[0], up[1], up[2]);
    }

    /**
     * The audio pass's once-a-frame work, whether or not the scene has sound nodes (music, dialogue and the mixer's
     * own motion run without any): voices on buses that pause with the application pause and resume with it. Called by
     * every scene's audio pass; a second call in the same frame does nothing.
     */
    public frame(appPaused: boolean, scene?: Scene | null): void {
        const now = audioNow();
        if (Math.abs(now - this._lastFrame) < 0.001) return;
        const dt = this._lastFrame < 0 ? 0 : Math.min(0.25, Math.max(0, now - this._lastFrame));
        this._lastFrame = now;
        if (appPaused !== this._appPaused) {
            this._appPaused = appPaused;
            if (appPaused) this._pauseWithApp(); else this._resumeWithApp();
        }
        this._updatePlace(scene ?? null, now);
        this._mixer.frame(now, dt, this._mixer.config.ducking.some(r => r.enabled) ? this._voiceLevels() : undefined);
    }

    /** Whether the application is paused, as the last audio pass saw it (what pauses the buses that pause with it). */
    public get appPaused(): boolean { return this._appPaused; }

    /** Whether what plays on `bus` pauses with the application: its chain to master has a bus marked to. */
    public busPausesWithApp(bus: string): boolean {
        return this._mixer.pausingBuses().has(this._mixer.routeOf(bus));
    }

    /** The reverb the listener hears now: the reverb zones that reach it over the project's default environment. */
    public get place(): EnvironmentParams { return this._place; }

    /**
     * Blend the reverb zones at the listener over the project's environment, play it on the environment aux (taking the
     * stage out of the graph once it has been silent a second, so an application with no reverb runs no convolver), lay
     * the zones' snapshots over the mix at their weights, and log what changed into a recording movie.
     */
    private _updatePlace(scene: Scene | null, now: number): void {
        const zones = scene ? scene.reverbZonesAt(this._listenerPosition) : [];
        const place = blendEnvironments(environmentOf(this._settings.environment), zones.map(z => ({ params: z.zone.environment, weight: z.weight })));
        this._place = place;

        const overlays = new Map<string, number>();
        for (const { zone, weight } of zones) if (zone.snapshot) overlays.set(zone.snapshot, Math.max(overlays.get(zone.snapshot) ?? 0, weight));
        for (const [name, weight] of overlays) {
            if (Math.abs((this._zoneOverlays.get(name) ?? 0) - weight) > 0.005) this._mixer.overlay(name, weight, 0.1);
        }
        for (const name of this._zoneOverlays.keys()) if (!overlays.has(name)) this._mixer.clearOverlay(name, 0.3);
        this._zoneOverlays = overlays;

        const audible = place.wet > ENVIRONMENT_SILENT;
        this._recordEnvironment(audible ? place : null);
        const graph = this._mixer.graph;
        const bus = this._mixer.config.buses.find(b => b.role === 'environment');
        if (!graph || !bus) return;
        if (audible) {
            this._envSilentSince = -1;
            if (!this._environment) this._environment = new Environment(graph.context);
            if (graph.bus(bus.id)?.environment?.input !== this._environment.input) graph.setEnvironmentStage(bus.id, this._environment.stage);
            this._environment.setParams(place);
        } else if (this._environment && graph.bus(bus.id)?.environment) {
            this._environment.setParams({ ...place, wet: -80 });
            if (this._envSilentSince < 0) this._envSilentSince = now;
            else if (now - this._envSilentSince > 1) graph.setEnvironmentStage(bus.id, null);
        }
    }

    /** Log the place into a recording movie when it changed enough to hear. */
    private _recordEnvironment(place: EnvironmentParams | null): void {
        const recorder = audioRecorder();
        if (!recorder) return;
        const last = this._recordedEnv;
        if (!place && !last) return;
        if (place && last && decayStep(place.decay) === decayStep(last.decay) && Math.abs(place.wet - last.wet) < 0.25
            && Math.abs(place.preDelay - last.preDelay) < 0.002 && Math.abs(Math.log(place.damping / last.damping)) < 0.03) return;
        this._recordedEnv = place ? { ...place } : null;
        recorder.env(place);
    }

    /** Each bus's loudest sample voice now (linear, by the bus its sample names): what ducking rules trigger on. */
    private _voiceLevels(): Map<string, number> {
        const out = new Map<string, number>();
        for (const sound of this._sounds.values()) {
            const voices = sound.playingVoices();
            if (voices.length === 0) continue;
            let loudest = 0;
            for (const voice of voices) loudest = Math.max(loudest, sound.voiceLevel(voice));
            const bus = sound.settings.bus;
            if (loudest > (out.get(bus) ?? 0)) out.set(bus, loudest);
        }
        return out;
    }

    private _pauseWithApp(): void {
        const buses = this._mixer.pausingBuses();
        if (buses.size === 0) return;
        for (const [id, sound] of this._sounds) {
            if (!buses.has(this._mixer.routeOf(sound.settings.bus))) continue;
            const voices = sound.playingVoices();
            if (voices.length === 0) continue;
            for (const voice of voices) sound.pause(voice);
            this._pausedByApp.set(id, voices);
        }
    }

    private _resumeWithApp(): void {
        for (const [id, voices] of this._pausedByApp) {
            const sound = this._sounds.get(id);
            if (sound) for (const voice of voices) sound.resume(voice);
        }
        this._pausedByApp.clear();
    }

    /**
     * Start recording a movie's sound (movieAudio.ts): from here every voice is virtual, timed by `clock`
     * (movie seconds), and logged instead of played; the live output is muted meanwhile. Voices already
     * sounding are stopped first, since the movie cannot account for them.
     */
    public beginRecording(clock: () => number): AudioRecorder {
        this.endRecording(0);
        this.stopAll();
        const audible = this._place.wet > ENVIRONMENT_SILENT;
        this._recordedEnv = audible ? { ...this._place } : null;
        const recorder = new AudioRecorder(clock, this._mixer.liveConfig(), Howler.volume(), this._recordedEnv);
        setAudioRecorder(recorder);
        this._mixer.beginRecording();
        // Seeded with where the listener already is: it only logs a move.
        if (this._listenerSet) recorder.listener(this._listenerPosition, this._listenerForward, this._listenerUp);
        Howler.mute(true);
        return recorder;
    }

    /**
     * End the recording begun by {@link beginRecording}: its log, closed at `duration` movie seconds and
     * timed from `origin` (the clock's reading at the movie's first frame; a pre-roll comes before it).
     */
    public endRecording(duration: number, origin = 0): AudioLog | null {
        const recorder = audioRecorder();
        if (!recorder) return null;
        setAudioRecorder(null);
        Howler.mute(false);
        return recorder.finish(duration, origin);
    }

    /** Stop every voice of every sample. What leaving play mode calls. */
    public stopAll(): void {
        for (const sound of this._sounds.values()) sound.stop();
        this._pausedByApp.clear();
    }

    /** Silence everything without stopping it — the tab lost focus, or Studio paused. */
    public suspend(): void { Howler.mute(true); }
    public resume(): void { Howler.mute(false); }

    /** Free every sample. For a project close, where the next project's ids may collide with these. */
    public clear(): void {
        for (const sound of this._sounds.values()) sound.delete();
        this._sounds.clear();
        this._listenerSet = false;
    }
}

/** Best-effort MIME from a filename, for the browsers that hand over a File with an empty `type`. */
export function mimeOfName(name: string): string {
    const ext = name.slice(name.lastIndexOf('.')).toLowerCase();
    switch (ext) {
        case '.mp3': return 'audio/mpeg';
        case '.wav': return 'audio/wav';
        case '.ogg': return 'audio/ogg';
        case '.opus': return 'audio/opus';
        case '.flac': return 'audio/flac';
        case '.aac': return 'audio/aac';
        case '.m4a': return 'audio/mp4';
        case '.webm': return 'audio/webm';
        default: return 'audio/mpeg';
    }
}
