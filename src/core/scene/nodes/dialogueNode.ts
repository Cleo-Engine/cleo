import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { AudioManager } from "../../../audio/audioManager";
import { captionStore } from "../../../audio/captions";
import { DIALOGUE_CHANNEL, eventChannelOr, fireAudioEvent, type DialogueEventInfo } from "../../../audio/audioEvents";
import { defaultDialogue, dialogueLine, parseDialogue, type DialogueData, type DialogueLine } from "../../../audio/dialogue/dialogueData";
import { captionAt, lineDuration } from "../../../audio/dialogue/dialogueTimeline";
import { clamp01, finiteOr } from "../../math";
import { resolveNodePath } from "./nodePath";
import { mouthAt, voiceKey } from "../../../animation/face/mouthShapes";
import type { FaceController } from "../../../animation/faceController";

export interface DialogueNodeOptions {
    /** The `.dialogue` asset it was copied from (Studio's link); the copy in `dialogue` is what plays. */
    dialogueId?: string | null;
    dialogue?: Partial<DialogueData>;
    dialogueName?: string;
    playOnStart?: boolean;
    /** Voices placed at their speakers (or this node), heard by distance; off: heard flat, everywhere. */
    spatial?: boolean;
    /** Show its lines as captions (when the player has captions on). */
    captions?: boolean;
    /** 0..1 over every line's voice. */
    volume?: number;
    /** The event channel it fires on; absent, empty or not a channel name: `dialogue`. */
    channel?: string;
}

/** A line playing: its voice (a one-shot of its sample), when it began, how long it lasts, its caption. */
interface Playing {
    index: number;
    line: DialogueLine;
    sampleId: string;
    voice: number | null;
    elapsed: number;
    duration: number;
    caption: number | null;
    /** The speaker's face, which says the line (null: none, or nothing to say it with). */
    face: FaceController | null;
}

/**
 * Dialogue: plays a conversation (a `.dialogue` asset, embedded like a sequence: `dialogueId` records where the copy came
 * from) a line at a time — each line's voice at its speaker, its caption following the voice's timed segments, a gap,
 * then the next — or, in random mode, one bark each play, never the one before. Fires its lines at itself on its event
 * channel (`dialogue` unless it names another): DialogueStart, Line, each line's own event (`'fx:Reveal'` goes to
 * the fx channel), LineEnd, DialogueEnd.
 *
 *   talk.play()            // from the first line
 *   talk.playLine('greet') // one line
 *   talk.skip()            // on to the next line now
 */
export class DialogueNode extends Node {
    public dialogueId: string | null;
    private _dialogue: DialogueData;
    public dialogueName: string;
    public playOnStart: boolean;
    public spatial: boolean;
    public captions: boolean;
    private _volume: number;
    private _channel: string;

    private _playing: Playing | null = null;
    /** Seconds left of the gap before the next line, or -1. */
    private _gap = -1;
    /** Playing just one line (playLine): finish after it. */
    private _single = false;
    private _active = false;
    private _last = -1;
    private _finished = false;
    private _auditioning = false;
    private _lastFrame = -1;

    constructor(name: string, options: DialogueNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'dialogue', id);
        this.dialogueId = typeof options.dialogueId === 'string' && options.dialogueId ? options.dialogueId : null;
        this._dialogue = options.dialogue ? parseDialogue(options.dialogue) : defaultDialogue();
        this.dialogueName = typeof options.dialogueName === 'string' && options.dialogueName ? options.dialogueName : name;
        this.playOnStart = options.playOnStart === true;
        this.spatial = options.spatial !== false;
        this.captions = options.captions !== false;
        this._volume = clamp01(finiteOr(options.volume, 1));
        this._channel = typeof options.channel === 'string' ? options.channel : '';
    }

    /** The event channel it fires on, as typed: '' (or a name that can't be a channel) fires on `dialogue`. */
    public get channel(): string { return this._channel; }
    public set channel(v: string) { this._channel = typeof v === 'string' ? v.trim() : ''; }
    /** The channel its events are on now: {@link channel} when it names one, else `dialogue`. */
    public get eventChannel(): string { return eventChannelOr(this._channel, DIALOGUE_CHANNEL); }

    public get dialogue(): DialogueData { return this._dialogue; }
    public set dialogue(d: DialogueData) {
        this._dialogue = parseDialogue(d);
        this._notifyChange('component', 'dialogue');
    }

    public get volume(): number { return this._volume; }
    public set volume(v: number) { this._volume = clamp01(finiteOr(v, this._volume)); }

    // -----------------------------------------------------------------------------------------------
    // Lifecycle
    // -----------------------------------------------------------------------------------------------

    public onStart(): void { if (this.playOnStart) this.play(); }
    public onDespawn(): void { this.stop(); }

    /** Once a frame, from the scene's audio pass (Studio drives it while previewing): the lines, gaps and captions. */
    public frame(gamePaused: boolean): void {
        const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
        const dt = this._lastFrame < 0 ? 0 : Math.min(0.25, now - this._lastFrame);
        this._lastFrame = now;
        if (!this._active || gamePaused) return;
        if (this._gap >= 0) {
            this._gap -= dt;
            if (this._gap < 0) this._advance();
            return;
        }
        const p = this._playing;
        if (!p) return;
        p.elapsed += dt;
        const sound = p.sampleId ? AudioManager.Instance.getSound(p.sampleId) : undefined;
        // Where the voice is: its playhead, into its slice; else the time since the line began.
        let t = p.elapsed;
        if (sound && p.voice !== null && sound.voiceAlive(p.voice)) {
            const cut = p.line.slice ? sound.slices.find(s => s.name === p.line.slice) : undefined;
            t = Math.max(0, sound.seek(p.voice) - (cut?.start ?? 0));
        }
        if (p.caption !== null) captionStore.update(p.caption, captionAt(p.line, t));
        if (p.face) this._say(p, t, sound);
        const voiceDone = !sound || p.voice === null || !sound.voiceAlive(p.voice);
        if (p.elapsed >= p.duration && voiceDone) this._endLine();
    }

    // -----------------------------------------------------------------------------------------------
    // Playing
    // -----------------------------------------------------------------------------------------------

    private get _soundOn(): boolean { return this._scene?.soundsEnabled !== false || this._auditioning; }

    /**
     * In sequence mode, play the lines in order from the first (or `from`, an id or index); in random mode, one line,
     * never the one before.
     */
    public play(from?: string | number): void {
        if (!this._soundOn) return;
        const d = this._dialogue;
        if (!d.lines.length) return;
        this.stop(false);
        this._active = true;
        this._finished = false;
        this._single = d.mode === 'random';
        let index = 0;
        if (from !== undefined) index = typeof from === 'number' ? from : Math.max(0, d.lines.findIndex(l => l.id === from));
        else if (d.mode === 'random') {
            const pool = d.lines.map((_, i) => i).filter(i => d.lines.length < 2 || i !== this._last);
            index = pool[Math.floor(Math.random() * pool.length)];
        }
        this._fire('DialogueStart', d.lines[index] ?? null, index);
        this._startLine(index);
    }

    /** Play one line (an id or index), then finish. */
    public playLine(which: string | number): void {
        if (!this._soundOn) return;
        const line = dialogueLine(this._dialogue, which);
        if (!line) return;
        this.stop(false);
        this._active = true;
        this._finished = false;
        this._single = true;
        const index = this._dialogue.lines.indexOf(line);
        this._fire('DialogueStart', line, index);
        this._startLine(index);
    }

    /** Play whatever the scene's sound setting (Studio's preview of the node). */
    public audition(from?: string | number): void {
        this._auditioning = true;
        try { this.play(from); } finally { this._auditioning = false; }
    }

    /** End the line playing now, and go on to the next (after the gap). */
    public skip(): void {
        if (this._gap >= 0) { this._gap = -1; this._advance(); return; }
        if (this._playing) this._endLine();
    }

    /** Stop: the voice cut, the caption gone. `announce` fires DialogueEnd (when it was playing). */
    public stop(announce = true): void {
        const p = this._playing;
        this._quiet(p);
        if (p) {
            const sound = p.sampleId ? AudioManager.Instance.getSound(p.sampleId) : undefined;
            if (sound && p.voice !== null) sound.stopVoice(p.voice, 0.05);
            if (p.caption !== null) captionStore.remove(p.caption);
        }
        const was = this._active;
        this._playing = null;
        this._gap = -1;
        this._active = false;
        if (was && announce) { this._finished = true; this._fire('DialogueEnd', null, -1); }
    }

    public get isPlaying(): boolean { return this._active; }
    /** It played through to its end (not stopped by hand). */
    public get finished(): boolean { return this._finished; }
    /** The line playing, or null. */
    public get currentLine(): DialogueLine | null { return this._playing?.line ?? null; }

    private _speakerOf(line: DialogueLine) { return this._dialogue.speakers.find(s => s.id === line.speaker) ?? null; }

    /** A speaker's node: its path under this node's parent, else anywhere in the scene. */
    private _speakerNode(path: string): Node | null {
        if (!path) return null;
        const near = this.parent ? resolveNodePath(this.parent, path) : null;
        return near ?? (this._scene ? resolveNodePath(this._scene.root, path) : null);
    }

    private readonly _mouth = new Map<string, number>();

    /**
     * The speaker's face says the line `t` seconds into its voice: the mouth shapes baked for it, else (a line never
     * baked) the jaw opening as loud as the voice is.
     */
    private _say(p: Playing, t: number, sound: ReturnType<typeof AudioManager.Instance.getSound>): void {
        // A mouth baked from another voice than the line's now says other sounds: the voice's loudness says more.
        const mouth = p.line.mouth;
        const fits = mouth && (!mouth.voice || mouth.voice === voiceKey(p.line.sampleId, p.line.slice));
        if (mouth && fits) mouthAt(mouth, t, this._mouth);
        else {
            this._mouth.clear();
            if (sound && p.voice !== null && sound.voiceAlive(p.voice)) {
                const level = sound.voiceLevel(p.voice) / Math.max(1e-3, this._volume);
                const open = clamp01((level - 0.04) * 2.2);
                if (open > 0) this._mouth.set('viseme_aa', open);
            }
        }
        p.face!.setSpeech(this._mouth);
    }

    /** The line's speaker stops saying it. */
    private _quiet(p: Playing | null): void {
        p?.face?.setSpeech(null);
    }

    private _startLine(index: number): void {
        const line = this._dialogue.lines[index];
        if (!line) { this._finish(); return; }
        this._last = index;
        const speaker = this._speakerOf(line);
        const speakerNode = speaker ? this._speakerNode(speaker.node) : null;
        const sound = line.sampleId ? AudioManager.Instance.getSound(line.sampleId) : undefined;
        let voice: number | null = null;
        let voiceSeconds = 0;
        if (sound) {
            const cut = line.slice ? sound.slices.find(s => s.name === line.slice) : undefined;
            voiceSeconds = cut ? cut.end - cut.start : sound.duration;
            let at: ArrayLike<number> | null = null;
            if (this.spatial) at = (speakerNode ?? this).worldPosition;
            voice = AudioManager.Instance.playAt(line.sampleId, at, { slice: line.slice, volume: this._volume });
        }
        const caption = this.captions && (line.text || line.segments.length)
            ? captionStore.show(captionAt(line, 0), { kind: 'dialogue', ...(speaker ? { speaker: speaker.name, color: speaker.color } : {}) })
            : null;
        this._playing = { index, line, sampleId: line.sampleId, voice, elapsed: 0, duration: lineDuration(line, voiceSeconds), caption, face: speakerNode ? Node.faceControllerOf(speakerNode) : null };
        this._fire('Line', line, index);
        if (line.event) this._fire(line.event, line, index);
    }

    private _endLine(): void {
        const p = this._playing;
        if (!p) return;
        this._quiet(p);
        if (p.caption !== null) captionStore.remove(p.caption);
        const sound = p.sampleId ? AudioManager.Instance.getSound(p.sampleId) : undefined;
        if (sound && p.voice !== null && sound.voiceAlive(p.voice)) sound.stopVoice(p.voice, 0.05);
        this._fire('LineEnd', p.line, p.index);
        this._playing = null;
        const more = !this._single && p.index + 1 < this._dialogue.lines.length;
        if (!more) { this._finish(); return; }
        this._gap = this._dialogue.gap;
        this._next = p.index + 1;
    }

    private _next = 0;
    private _advance(): void { this._startLine(this._next); }

    private _finish(): void {
        this._active = false;
        this._playing = null;
        this._gap = -1;
        this._finished = true;
        this._fire('DialogueEnd', null, -1);
    }

    private _fire(name: string, line: DialogueLine | null, index: number): void {
        fireAudioEvent(name, this.eventChannel, this, (event): DialogueEventInfo => {
            const speaker = line ? this._speakerOf(line) : null;
            return {
                source: 'dialogue', event, dialogue: this.dialogueName, node: this,
                line: line?.id ?? '', index, speaker: speaker?.name ?? '', text: line?.text ?? '',
            };
        });
    }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        return {
            dialogue: {
                dialogueId: this.dialogueId, dialogueName: this.dialogueName, dialogue: structuredClone(this._dialogue),
                playOnStart: this.playOnStart, spatial: this.spatial, captions: this.captions, volume: this._volume,
                ...(this._channel ? { channel: this._channel } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new DialogueNode(json.name, json.dialogue ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }

    public getBoundingBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.3, p[1] - 0.3, p[2] - 0.3), max: vec3.fromValues(p[0] + 0.3, p[1] + 0.3, p[2] + 0.3) };
    }
}
