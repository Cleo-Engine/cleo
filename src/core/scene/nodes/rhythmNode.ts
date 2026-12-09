import { vec3 } from "gl-matrix";
import { v4 as uuidv4 } from 'uuid';
import { Node } from "./node";
import { MusicNode } from "./musicNode";
import { AudioManager } from "../../../audio/audioManager";
import { InputSystem } from "../../../input/inputSystem";
import { eventChannelOr, fireAudioEvent, RHYTHM_CHANNEL, type RhythmEventInfo, type RhythmEventName } from "../../../audio/audioEvents";
import type { MusicChart } from "../../../audio/music/musicData";
import { tempoMap } from "../../../audio/music/tempoMap";
import {
    accuracyOf, createJudgeState, DEFAULT_JUDGE_WINDOWS, judgeFrame,
    type JudgeEvent, type JudgeState, type JudgeWindows, type Judgement, type LanePress, type NoteInstance, type NoteState,
} from "../../../audio/rhythm/judge";
import { noteInstances } from "../../../audio/rhythm/rhythmNotes";
import { ClickScheduler } from "../../../audio/rhythm/clickScheduler";
import { rhythmOffsets } from "../../../audio/rhythm/rhythmApi";
import { clamp, clamp01, finiteOr } from "../../math";

/** The judgement windows in milliseconds, as the node keeps them (half-widths: ± this much counts). */
export interface RhythmWindowsMs {
    perfect: number;
    great: number;
    good: number;
    bad: number;
    /** How early a hold may be let go of and still complete. */
    holdRelease: number;
}

export const DEFAULT_RHYTHM_WINDOWS_MS: Readonly<RhythmWindowsMs> = {
    perfect: DEFAULT_JUDGE_WINDOWS.perfect * 1000, great: DEFAULT_JUDGE_WINDOWS.great * 1000,
    good: DEFAULT_JUDGE_WINDOWS.good * 1000, bad: DEFAULT_JUDGE_WINDOWS.bad * 1000,
    holdRelease: DEFAULT_JUDGE_WINDOWS.holdRelease * 1000,
};

export interface RhythmNodeOptions {
    /** The Music node whose song it plays the chart of; absent: its parent when that is one, else the scene's first. */
    musicNodeId?: string | null;
    /** The chart (its name or id) among the song's; '' the first. */
    chart?: string;
    /** The input action each lane is played with, by lane. */
    laneActions?: string[];
    windows?: Partial<RhythmWindowsMs>;
    /** Seconds ahead `upcoming()` looks by default. */
    lookahead?: number;
    /** A tick on every note, on the beat: an assist for learning a chart, or for testing one. */
    assistTick?: boolean;
    /** The sample the assist plays (its id); absent: a synthesized tick. */
    assistSound?: string | null;
    assistVolume?: number;
    /** The event channel it fires on; absent, empty or not a channel name: `rhythm`. */
    channel?: string;
}

/** A note as a game draws it: where it is in time from what the player sees and hears now, and how it went. */
export interface RhythmNoteView {
    /** `serial.pass.index`: the same note in the same pass of the song, every frame. */
    id: string;
    lane: number;
    /** Its song beat (from bar 1 beat 1). */
    beat: number;
    /** Audio-clock seconds it is heard at. */
    at: number;
    /** Seconds until it should cross the hit line (negative once past), and until a hold's tail does. */
    timeUntil: number;
    endUntil: number;
    hold: boolean;
    state: NoteState;
    judgement: Judgement | null;
    /** Milliseconds the press was off (negative early), once hit. */
    offset: number | null;
    /** Its audio is already scheduled; otherwise a move could still replace it. */
    scheduled: boolean;
    tag?: string;
}

/** The rhythm events: also fired, each, as `Judgement` for a hit or a miss. */
export type { RhythmEventName };

const toWindows = (ms: RhythmWindowsMs): JudgeWindows => ({
    perfect: ms.perfect / 1000, great: ms.great / 1000, good: ms.good / 1000, bad: ms.bad / 1000, holdRelease: ms.holdRelease / 1000,
});

function parseWindows(raw: Partial<RhythmWindowsMs> | undefined): RhythmWindowsMs {
    const r = raw ?? {};
    const perfect = clamp(finiteOr(r.perfect, DEFAULT_RHYTHM_WINDOWS_MS.perfect), 1, 500);
    const great = clamp(finiteOr(r.great, DEFAULT_RHYTHM_WINDOWS_MS.great), perfect, 500);
    const good = clamp(finiteOr(r.good, DEFAULT_RHYTHM_WINDOWS_MS.good), great, 500);
    const bad = clamp(finiteOr(r.bad, DEFAULT_RHYTHM_WINDOWS_MS.bad), good, 500);
    const holdRelease = clamp(finiteOr(r.holdRelease, DEFAULT_RHYTHM_WINDOWS_MS.holdRelease), 0, 2000);
    return { perfect, great, good, bad, holdRelease };
}

const sameWindows = (a: RhythmWindowsMs, b: RhythmWindowsMs): boolean =>
    a.perfect === b.perfect && a.great === b.great && a.good === b.good && a.bad === b.bad && a.holdRelease === b.holdRelease;

/**
 * Plays a rhythm chart over a Music node's song: the notes of one of the song's charts, judged against the player's
 * presses on each lane's input action, on the audio clock as heard (each press at the moment it was made, the
 * player's calibration taken off). Draws nothing: a game reads `upcoming()` and draws its own notes, and listens for
 * `Hit`, `Miss`, `ComboBreak`... fired at this node on its event channel (`rhythm` unless it names another).
 *
 *   for (const note of rhythm.upcoming()) drawNote(note.lane, note.timeUntil * speed)
 *   @onEvent('rhythm:Hit') hit(info) { this.flash(info.lane, info.judgement) }
 *
 * It judges while the scene plays, before scripts update, so a handler and `onUpdate` see this frame's results. The
 * chart follows the music: a looping section replays its notes each pass, a move brings the new section's notes.
 */
export class RhythmNode extends Node {
    public musicNodeId: string | null;
    public chart: string;
    public laneActions: string[];
    private _windows: RhythmWindowsMs;
    public lookahead: number;
    public assistTick: boolean;
    public assistSound: string | null;
    public assistVolume: number;
    private _channel: string;

    private _state: JudgeState | null = null;
    private _instances: NoteInstance[] = [];
    /** Presses a script made (`press`/`release`), with their perf time, waiting for the next judge frame. */
    private _manual: { lane: number; time: number; down: boolean }[] = [];
    private _clicks: ClickScheduler | null = null;
    private _chartStarted = false;
    private _chartEnded = false;

    constructor(name: string, options: RhythmNodeOptions = {}, id: string = uuidv4()) {
        super(name, 'rhythm', id);
        this.musicNodeId = typeof options.musicNodeId === 'string' && options.musicNodeId ? options.musicNodeId : null;
        this.chart = typeof options.chart === 'string' ? options.chart : '';
        this.laneActions = Array.isArray(options.laneActions) ? options.laneActions.map(a => (typeof a === 'string' ? a : '')) : [];
        this._windows = parseWindows(options.windows);
        this.lookahead = clamp(finiteOr(options.lookahead, 3), 0.25, 30);
        this.assistTick = options.assistTick === true;
        this.assistSound = typeof options.assistSound === 'string' && options.assistSound ? options.assistSound : null;
        this.assistVolume = clamp01(finiteOr(options.assistVolume, 0.8));
        this._channel = typeof options.channel === 'string' ? options.channel : '';
    }

    /** The event channel it fires on, as typed: '' (or a name that can't be a channel) fires on `rhythm`. */
    public get channel(): string { return this._channel; }
    public set channel(v: string) { this._channel = typeof v === 'string' ? v.trim() : ''; }
    /** The channel its events are on now: {@link channel} when it names one, else `rhythm`. */
    public get eventChannel(): string { return eventChannelOr(this._channel, RHYTHM_CHANNEL); }

    // -----------------------------------------------------------------------------------------------
    // What it plays
    // -----------------------------------------------------------------------------------------------

    /** The Music node it follows: the one it names, else its parent when that is one, else the scene's first. */
    public get music(): MusicNode | null {
        const scene = this.scene;
        if (this.musicNodeId && scene) {
            const named = scene.getNodeById(this.musicNodeId);
            if (named instanceof MusicNode) return named;
        }
        if (this.parent instanceof MusicNode) return this.parent;
        if (scene) for (const m of scene.musics) return m;
        return null;
    }

    /** The chart it plays: the one named, else the song's first; null when the song has none. */
    public get chartData(): MusicChart | null {
        const charts = this.music?.music.charts ?? [];
        if (!charts.length) return null;
        return (this.chart && (charts.find(c => c.id === this.chart) ?? charts.find(c => c.name === this.chart))) || charts[0];
    }

    /** How many lanes the chart has. */
    public get lanes(): number { return this.chartData?.lanes.length ?? 0; }

    /** The judgement windows, in milliseconds. */
    public get windows(): RhythmWindowsMs { return { ...this._windows }; }
    public set windows(v: Partial<RhythmWindowsMs>) {
        const next = parseWindows({ ...this._windows, ...v });
        if (sameWindows(next, this._windows)) return;
        this._windows = next;
        this._notifyChange('component', 'windows');
    }

    // -----------------------------------------------------------------------------------------------
    // The score
    // -----------------------------------------------------------------------------------------------

    public get combo(): number { return this._state?.combo ?? 0; }
    public get maxCombo(): number { return this._state?.maxCombo ?? 0; }
    /** The sum of the weights of the notes judged so far (a Perfect is 1, a Miss 0). */
    public get score(): number { return this._state?.score ?? 0; }
    /** 0..1: the score over the notes judged so far. */
    public get accuracy(): number { return this._state ? accuracyOf(this._state) : 1; }
    /** How many of each judgement so far. */
    public get counts(): Readonly<Record<Judgement, number>> {
        return this._state?.counts ?? { Perfect: 0, Great: 0, Good: 0, Bad: 0, Miss: 0 };
    }
    /** Notes judged so far (hit or missed). */
    public get judged(): number { return this._state?.judged ?? 0; }

    /** Start the score over: every note from now on is judged afresh. */
    public reset(): void {
        this._state = null;
        this._manual = [];
        this._chartStarted = false;
        this._chartEnded = false;
        this._clicks?.stopAll();
    }

    // -----------------------------------------------------------------------------------------------
    // Input of a script's own
    // -----------------------------------------------------------------------------------------------

    /**
     * Press a lane, as if its action had been: for input the lanes' actions do not carry (an on-screen pad of the
     * game's own, a network peer). `time`: when, ms on the `performance.now()` clock; now by default.
     */
    public press(lane: number, time: number = performance.now()): void { this._manual.push({ lane, time, down: true }); }
    /** Let a lane go (ends a hold). */
    public release(lane: number, time: number = performance.now()): void { this._manual.push({ lane, time, down: false }); }

    // -----------------------------------------------------------------------------------------------
    // Reading the notes
    // -----------------------------------------------------------------------------------------------

    /**
     * The notes to draw: every note heard within the next `seconds` (the node's `lookahead` by default), and those
     * just past still within reach of a press, in time order, optionally of one lane. `timeUntil` counts to the moment
     * a note should cross the hit line as seen (the player's visual calibration included).
     */
    public upcoming(seconds: number = this.lookahead, lane?: number): RhythmNoteView[] {
        const music = this.music, chart = this.chartData;
        if (!music || !chart) return [];
        const clock = AudioManager.Instance.clock;
        const offsets = rhythmOffsets();
        const seen = clock.heardNow() + offsets.visual;
        const w = toWindows(this._windows);
        const from = seen - w.bad - 0.05, to = seen + Math.max(0, seconds);
        const instances = this._state && this._instances.length && this._covers(from, to)
            ? this._instances
            : noteInstances(chart, tempoMap(music.music), music.timeline(from - 1, to), from, to);
        const out: RhythmNoteView[] = [];
        for (const n of instances) {
            if (n.at > to || n.end < from) continue;
            if (lane !== undefined && n.lane !== lane) continue;
            const judged = this._state?.notes.get(n.key);
            out.push({
                id: n.key, lane: n.lane, beat: n.beat, at: n.at, timeUntil: n.at - seen, endUntil: n.end - seen, hold: n.hold,
                state: judged?.state ?? 'pending', judgement: judged?.judgement ?? null,
                offset: judged?.offset === null || judged?.offset === undefined ? null : judged.offset * 1000,
                scheduled: n.scheduled, ...(n.tag ? { tag: n.tag } : {}),
            });
        }
        return out;
    }

    /** The window the last judge frame built its instances for. */
    private _built: { from: number; to: number } | null = null;
    private _covers(from: number, to: number): boolean {
        const b = this._built;
        return !!b && b.from <= from + 1e-9 && b.to >= to - 1e-9;
    }

    // -----------------------------------------------------------------------------------------------
    // Judging (Scene.update, before scripts)
    // -----------------------------------------------------------------------------------------------

    /** Judge this frame's presses and the notes passed. Scene.update calls it once a frame while the game plays. */
    public judgeFrame(): void {
        const music = this.music, chart = this.chartData;
        if (!music || !chart || !music.isPlaying) {
            // A song that stopped (not one held by a pause) ends the chart.
            if (this._chartStarted && !this._chartEnded && music && !music.isPlaying && !music.isPaused) this._endChart(music);
            this._manual = [];
            return;
        }
        const clock = AudioManager.Instance.clock;
        clock.sync();
        const offsets = rhythmOffsets();
        const input = InputSystem.instance;
        const frameTime = input.frameTime > 0 ? input.frameTime : performance.now();
        // What input has been read up to, on the audio clock, as the player's presses are judged (offset taken off).
        const cutoff = clock.ctxAtPerf(frameTime) - offsets.audio;
        const w = toWindows(this._windows);
        const seen = clock.heardNow() + offsets.visual;
        const from = Math.min(cutoff, seen) - w.bad - 0.25;
        // A little past the lookahead, so `upcoming()` later this frame reuses these rather than building its own.
        const to = Math.max(cutoff, seen) + Math.max(this.lookahead, 0.5) + 0.1;
        const map = tempoMap(music.music);
        this._instances = noteInstances(chart, map, music.timeline(from - 1, to), from, to);
        this._built = { from, to };

        if (!this._state) this._state = createJudgeState(cutoff);
        if (!this._chartStarted) {
            this._chartStarted = true;
            this._fire('ChartStart', null, chart, cutoff);
        }

        const presses: LanePress[] = [];
        for (let lane = 0; lane < this.laneActions.length; lane++) {
            const action = this.laneActions[lane];
            if (!action) continue;
            for (const p of input.presses(action)) presses.push({ lane, at: clock.ctxAtPerf(p.time) - offsets.audio, down: p.down });
        }
        for (const m of this._manual) presses.push({ lane: m.lane, at: clock.ctxAtPerf(m.time) - offsets.audio, down: m.down });
        this._manual = [];
        presses.sort((a, b) => a.at - b.at);

        const events = judgeFrame(this._state, this._instances, presses, cutoff, w);
        for (const e of events) this._fireJudge(e, chart);

        if (this.assistTick) this._scheduleTicks(music);
        else this._clicks?.stopAll();

        // The chart ends when nothing is left to judge and the song plays nothing more.
        if (!this._chartEnded && this._state.judged > 0) {
            const state = this._state;
            const pending = this._instances.some(n => n.at + w.bad >= cutoff && (state.notes.get(n.key)?.state ?? 'pending') === 'pending');
            if (!pending) {
                const spans = music.timeline(cutoff, cutoff + 30);
                const last = spans[spans.length - 1];
                const songEnds = !last || (!last.section.loop && !last.section.next && last.ctxEnd < cutoff + 30);
                if (songEnds && noteInstances(chart, map, spans, cutoff, cutoff + 30).length === 0) this._endChart(music);
            }
        }
    }

    private _endChart(music: MusicNode): void {
        this._chartEnded = true;
        const chart = this.chartData;
        this._fire('ChartEnd', null, chart, music.heardTime);
    }

    private _scheduleTicks(music: MusicNode): void {
        const am = AudioManager.Instance;
        this._clicks ??= new ClickScheduler({
            ctx: () => (am.hasWebAudio ? am.musicHost().ctx() : null),
            output: () => am.mixer.inputFor('sfx'),
            buffer: id => am.decodedBuffer(id),
            input: id => am.sounds.get(id)?.inputNode ?? null,
        });
        const ctx = am.musicHost().ctx();
        if (!ctx) return;
        const now = ctx.currentTime;
        const keep = new Set<string>();
        for (const n of this._instances) {
            if (!n.scheduled || n.at <= now || n.at > now + 0.3) continue;
            keep.add(n.key);
            this._clicks.schedule(n.key, n.at, { volume: this.assistVolume, sampleId: this.assistSound });
        }
        this._clicks.update(now, keep);
        void music;
    }

    private _fireJudge(e: JudgeEvent, chart: MusicChart): void {
        const name = e.kind;
        this._fire(name, e, chart, e.time);
        if (name === 'Hit' || name === 'Miss') this._fire('Judgement', e, chart, e.time);
    }

    private _fire(name: RhythmEventName, e: JudgeEvent | null, chart: MusicChart | null, time: number): void {
        fireAudioEvent(name, this.eventChannel, this, (event): RhythmEventInfo => ({
            source: 'rhythm', event, rhythm: this.name, node: this, chart: chart?.name ?? '',
            lane: e?.lane ?? -1, beat: e?.note?.beat ?? 0, judgement: e?.judgement ?? null,
            offset: e?.offset === null || e?.offset === undefined ? null : e.offset * 1000,
            combo: e ? e.combo : this.combo, score: this.score, accuracy: this.accuracy, time,
            note: e?.note?.key ?? '', ...(e?.completed !== undefined ? { completed: e.completed } : {}),
            ...(e?.note?.tag ? { tag: e.note.tag } : {}),
        }));
    }

    public onDespawn(): void { this._clicks?.stopAll(); }

    // -----------------------------------------------------------------------------------------------
    // Serialization
    // -----------------------------------------------------------------------------------------------

    protected _serializePayload(): any {
        const windows = sameWindows(this._windows, DEFAULT_RHYTHM_WINDOWS_MS) ? undefined : { ...this._windows };
        return {
            rhythm: {
                musicNodeId: this.musicNodeId, chart: this.chart, laneActions: [...this.laneActions],
                ...(windows ? { windows } : {}),
                lookahead: this.lookahead,
                ...(this.assistTick ? { assistTick: true } : {}),
                ...(this.assistSound ? { assistSound: this.assistSound } : {}),
                assistVolume: this.assistVolume,
                ...(this._channel ? { channel: this._channel } : {}),
            },
        };
    }

    public static parse(parent: Node, json: any) {
        const node = new RhythmNode(json.name, json.rhythm ?? {}, json.id);
        Node.finishParse(node, parent, json);
    }

    public getBoundingBox(): { min: vec3, max: vec3 } {
        const p = this.worldPosition;
        return { min: vec3.fromValues(p[0] - 0.3, p[1] - 0.3, p[2] - 0.3), max: vec3.fromValues(p[0] + 0.3, p[1] + 0.3, p[2] + 0.3) };
    }
}
