import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { AudioManager } from "../../../audio/audioManager";
import { MusicPlayer } from "../../../audio/music/musicPlayer";
import { defaultMusic, parseMusic, type MusicData, type MusicQuantize } from "../../../audio/music/musicData";
import { clamp01, finiteOr } from "../../math";

export interface MusicNodeOptions {
    /** The `.music` asset it was copied from (Studio's link); the copy in `music` is what plays. */
    musicId?: string | null;
    music?: Partial<MusicData>;
    /** Its name, for the events it fires. */
    musicName?: string;
    playOnStart?: boolean;
    /** 0..1 over every stem and stinger. */
    volume?: number;
    /** 0..1: which intensity-ranged stems are heard. */
    intensity?: number;
    /** Holds while the game is paused, and goes on when it resumes. */
    pausesWithGame?: boolean;
}

/**
 * Adaptive music: plays a song (a `.music` asset, embedded like a sequence: `musicId` records where the copy came from)
 * on the audio clock — sections that loop or lead on, moves between them on the beat or the bar by the song's rules,
 * stems faded in by `intensity` or by script, stingers on the beat — and fires its sections, bars, beats and markers
 * on the `audio` event channel at itself (`@onMusicEvent`).
 *
 *   music.goTo('Combat')          // when the song's rule from the section playing says (the next bar, say)
 *   music.intensity = 0.8         // the stems for a tense moment
 *   music.stinger('Victory')
 */
export class MusicNode extends Node {
    public musicId: string | null;
    private _music: MusicData;
    public musicName: string;
    public playOnStart: boolean;
    public pausesWithGame: boolean;
    private _volume: number;
    private _intensity: number;
    private _player: MusicPlayer | null = null;
    private _pausedByGame = false;
    private _auditioning = false;

    constructor(name: string, options: MusicNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'music', id);
        this.musicId = typeof options.musicId === 'string' && options.musicId ? options.musicId : null;
        this._music = options.music ? parseMusic(options.music) : defaultMusic();
        this.musicName = typeof options.musicName === 'string' && options.musicName ? options.musicName : name;
        this.playOnStart = options.playOnStart !== false;
        this.pausesWithGame = options.pausesWithGame === true;
        this._volume = clamp01(finiteOr(options.volume, 1));
        this._intensity = clamp01(finiteOr(options.intensity, 1));
    }

    /** The song it plays (its own copy). Setting it takes effect at the next change; what plays goes on. */
    public get music(): MusicData { return this._music; }
    public set music(data: MusicData) {
        this._music = parseMusic(data);
        this._player?.setData(this._music);
        this._notifyChange('component', 'music');
    }

    private _ensurePlayer(): MusicPlayer {
        if (!this._player) {
            this._player = new MusicPlayer(this._music, AudioManager.Instance.musicHost(), this.musicName, this);
            this._player.volume = this._volume;
            this._player.intensity = this._intensity;
        }
        return this._player;
    }

    // -----------------------------------------------------------------------------------------------
    // Lifecycle
    // -----------------------------------------------------------------------------------------------

    public onStart(): void { if (this.playOnStart) this.play(); }
    public onDespawn(): void { this.stop(0.25); }

    /**
     * Once a frame, from the scene's audio pass: the player's clock (scheduling and events), and the game's pause for
     * music that holds with it.
     */
    public frame(gamePaused: boolean): void {
        const player = this._player;
        if (!player) return;
        if (this.pausesWithGame && gamePaused !== this._pausedByGame) {
            this._pausedByGame = gamePaused;
            if (gamePaused) player.pause(); else player.resume();
        }
        player.update();
    }

    // -----------------------------------------------------------------------------------------------
    // Playing
    // -----------------------------------------------------------------------------------------------

    /**
     * Start from a section (its name or id; the song's start by default), or move to it if already playing. Silent while
     * the scene has its sound off (Studio, authoring) unless auditioned.
     */
    public play(section?: string): void {
        if (this._scene?.soundsEnabled === false && !this._auditioning) return;
        this._ensurePlayer().play(section ?? null);
    }

    /** Play whatever the scene's sound setting: Studio's preview of the node. */
    public audition(section?: string): void {
        this._auditioning = true;
        try { this.play(section); } finally { this._auditioning = false; }
    }

    /** Move to a section by the song's rules, or `at` (now, beat, bar, end) and `fade` overriding them. */
    public goTo(section: string, options?: { at?: MusicQuantize; fade?: number }): void {
        if (!this._player?.isPlaying) { this.play(section); return; }
        this._player.goTo(section, options);
    }

    /** Fade out over `fade` seconds and stop. */
    public stop(fade = 0.5): void { this._player?.stop(fade); }
    public pause(): void { this._player?.pause(); }
    public resume(): void { this._player?.resume(); }

    /** Lay a stinger (its name) over the music on its beat or bar. Returns whether it was scheduled. */
    public stinger(name: string): boolean { return this._player?.stinger(name) ?? false; }

    /** A stem's level (its name), dB on top of its own, ramped over `seconds`. */
    public setLayer(stem: string, db: number, seconds = 1): void { this._ensurePlayer().setLayer(stem, db, seconds); }

    /** 0..1: which intensity-ranged stems are heard (each fades in or out over a second). */
    public get intensity(): number { return this._intensity; }
    public set intensity(v: number) {
        this._intensity = clamp01(finiteOr(v, this._intensity));
        if (this._player) this._player.intensity = this._intensity;
    }

    /** 0..1 over every stem and stinger. */
    public get volume(): number { return this._volume; }
    public set volume(v: number) {
        this._volume = clamp01(finiteOr(v, this._volume));
        if (this._player) this._player.volume = this._volume;
    }

    public get isPlaying(): boolean { return !!this._player?.isPlaying; }
    /** The section heard now (its name), '' when silent. */
    public get section(): string { return this._player?.section ?? ''; }
    /** 1-based bar and beat within the section heard now. */
    public get bar(): number { return this._player?.bar ?? 1; }
    public get beat(): number { return this._player?.beat ?? 1; }
    /** Seconds into the section heard now. */
    public get sectionTime(): number { return this._player?.position ?? 0; }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            music: {
                musicId: this.musicId, musicName: this.musicName, music: structuredClone(this._music),
                playOnStart: this.playOnStart, volume: this._volume, intensity: this._intensity,
                ...(this.pausesWithGame ? { pausesWithGame: true } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new MusicNode(json.name, json.music ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }

    public getBoundingBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.3, p[1] - 0.3, p[2] - 0.3), max: vec3.fromValues(p[0] + 0.3, p[1] + 0.3, p[2] + 0.3) };
    }
}
