/**
 * Plays a piece of music (musicData.ts) on Web Audio: every stem a buffer source on the music's clock, started together at a
 * scheduled audio time, looping a section's bars with the source's own loop points (so a hidden tab never drifts or
 * gaps), moving between sections on the beat, the bar or the section's end by the music's transition rules, with stingers
 * laid over on the beat. Each stem plays into its sample's own effect rack, so its bus, the ducking and the mixer apply.
 *
 * Events (audioEvents.ts) fire as the HEARD clock passes them (audioClock.ts: what is leaving the speakers, not
 * what the audio thread has rendered), on the player's channel: Section, Transition, Bar, Beat, Stinger, Loop,
 * MusicStart, MusicEnd; and each event-track event by its name, on its track's channel (or the one its name says).
 * Driven by `update()` once a frame. Scheduling stays on the rendered clock (`currentTime`), which is what
 * `start(when)` takes.
 *
 * Every segment (a section started at an audio time) has a serial, and every pass of a looping one a number, so a
 * moment of the music is the same `serial.pass` however it is looked at: a script can key what it shows for a moment
 * of the music by them, and a pause and resume carries them on.
 */

import { eventChannelOr, fireAudioEvent, MUSIC_CHANNEL, type MusicEventInfo } from '../audioEvents';
import { hasScriptListeners } from '../../core/events/hub';
import type { MusicData, MusicQuantize, MusicSection, MusicStem } from './musicData';
import {
    barSeconds, beatSeconds, crossings, eventTrackTimes, firstSection, loopPass, loopPlan, loopPosition, loopRange, passEnd, passPosition,
    passStart, sectionLength, sectionNamed, sectionStart, trackCrossings, transitionFor, untilBoundary, type LoopPlan,
} from './musicTime';
import { tempoMap } from './tempoMap';

/** What the player plays through: the context, each sample's decoded buffer and where its audio goes in. */
export interface MusicPlayerHost {
    ctx(): BaseAudioContext | null;
    /** The context time being heard now (audioClock.ts); absent: `currentTime`, what is rendered. */
    heard?(): number;
    /** A sample's decoded buffer: null until it has decoded (the player waits to start). */
    buffer(sampleId: string): AudioBuffer | null;
    /** Where a sample's audio goes in (its effect rack, then its bus). */
    input(sampleId: string): AudioNode | null;
    /** A sample's slice, in seconds, for a stinger that plays one. */
    slice?(sampleId: string, name: string): { start: number; end: number } | null;
}

/** Seconds ahead a change is scheduled: room for the audio thread. */
export const MUSIC_LEAD = 0.05;
/** Seconds ahead a section's end is looked at, to start what follows it on time. */
const HORIZON = 0.3;

interface Segment {
    section: MusicSection;
    /** Audio time it starts at, and the section position it starts from there. */
    startedAt: number;
    startPos: number;
    /** Audio time it stops at (Infinity: until told). */
    until: number;
    /** Each stem's sources; `stopAt`: one that stops by itself then (the rest of a section before its loop takes over). */
    sources: { src: AudioBufferSourceNode; gain: GainNode; stopAt?: number }[];
    /** What follows a non-looping section at its end has been scheduled. */
    followed: boolean;
    /** Which segment of the music's playback this is (1, 2, ...), and the pass number its first pass carries. */
    serial: number;
    passBase: number;
}

/**
 * A stretch of playback on the audio clock: from `ctxStart` to `ctxEnd` the music plays on from `musicStart` (seconds
 * from bar 1 beat 1), in `section`, in pass `pass` of segment `serial`. `scheduled`: its audio is already set to
 * play; otherwise it is what the music's own flow (a loop going round, a section's `next`) will play if nothing
 * changes it.
 */
export interface MusicSpan {
    ctxStart: number;
    ctxEnd: number;
    musicStart: number;
    section: MusicSection;
    serial: number;
    pass: number;
    scheduled: boolean;
}

const dbToGain = (db: number): number => (db <= -80 ? 0 : Math.pow(10, db / 20));

/** How far ahead {@link MusicPlayer.timeline} predicts, at most: a long chain of short sections stays cheap. */
const MAX_PREDICTED_SPANS = 256;

export class MusicPlayer {
    private _segments: Segment[] = [];
    private _stemGains = new Map<string, GainNode>();
    private _layers = new Map<string, number>();
    private _intensity = 1;
    private _volume = 1;
    private _events: { at: number; name: string; extra: Partial<MusicEventInfo>; section: MusicSection | null }[] = [];
    private _heard = -1;
    private _pending: { section: string | null; pos: number; fade: number; serial?: number; passBase?: number } | null = null;
    private _paused: { section: string; pos: number; serial: number; passBase: number } | null = null;
    /** The last segment serial handed out. */
    private _serial = 0;
    /** The event channel it fires on (a valid channel name: the Music node keeps it so). */
    public channel: string = MUSIC_CHANNEL;

    constructor(private _data: MusicData, private readonly _host: MusicPlayerHost,
                public name = 'Music', public node: object | null = null) {}

    public get data(): MusicData { return this._data; }
    /** Take new music (an edit): what plays keeps playing until the next change. */
    public setData(data: MusicData): void { this._data = data; for (const stem of data.stems) this._applyStemGain(stem, 0.05); }

    /** What the audio thread has rendered: what scheduling (`start(when)`) works in. */
    private _now(): number { return this._host.ctx()?.currentTime ?? 0; }
    /** What is being heard: what positions and events follow. */
    private _heardNow(): number {
        const ctx = this._host.ctx();
        if (!ctx) return 0;
        return this._host.heard ? this._host.heard() : ctx.currentTime;
    }
    /** The context time heard now (audioClock.ts), or the rendered time without a clock. */
    public get heardTime(): number { return this._heardNow(); }

    /** Whether every stem has decoded. */
    public get ready(): boolean {
        if (!this._host.ctx()) return false;
        return this._data.stems.every(s => !!this._host.buffer(s.sampleId));
    }

    /** Whether it is playing (or about to). */
    public get isPlaying(): boolean { return this._segments.length > 0 || !!this._pending; }
    public get isPaused(): boolean { return !!this._paused; }
    /** The music time (seconds from bar 1 beat 1) a paused player holds, where `resume` goes on from; null when not paused. */
    public get pausedTime(): number | null {
        const p = this._paused;
        if (!p) return null;
        const section = sectionNamed(this._data, p.section);
        return section ? sectionStart(this._data, section) + p.pos : null;
    }

    /** The segment heard at audio time `t`: the latest one started by then. */
    private _segmentAt(t: number): Segment | null {
        let found: Segment | null = null;
        for (const s of this._segments) if (s.startedAt <= t + 1e-6 && t < s.until) found = s;
        return found;
    }

    /** Section position of `seg` at audio time `t` (going round its loop bars for a loop, held at the end otherwise). */
    private _posAt(seg: Segment, t: number): number {
        const played = seg.startPos + Math.max(0, t - seg.startedAt);
        if (seg.section.loop) return loopPosition(this._plan(seg.section, seg.startPos), played);
        return Math.min(played, sectionLength(this._data, seg.section));
    }

    /** How a looping section plays on from `startPos` (musicTime.ts loopPlan). */
    private _plan(section: MusicSection, startPos: number): LoopPlan { return loopPlan(this._data, section, startPos); }

    /** The section heard now (its name), '' when silent. */
    public get section(): string { return this._segmentAt(this._heardNow())?.section.name ?? ''; }
    /** Seconds into the section heard now. */
    public get position(): number { const t = this._heardNow(), seg = this._segmentAt(t); return seg ? this._posAt(seg, t) : 0; }
    /** 1-based bar and beat within the section heard now. */
    public get bar(): number { return this._barBeat().bar; }
    public get beat(): number { return this._barBeat().beat; }

    private _barBeat(): { bar: number; beat: number } {
        const d = this._data, map = tempoMap(d);
        if (map.constant) {
            const pos = this.position;
            return {
                bar: Math.floor(pos / barSeconds(d) + 1e-6) + 1,
                beat: Math.floor((pos % barSeconds(d)) / beatSeconds(d) + 1e-6) + 1,
            };
        }
        const t = this._heardNow(), seg = this._segmentAt(t);
        if (!seg) return { bar: 1, beat: 1 };
        const where = map.barAt(map.beatAtSeconds(sectionStart(d, seg.section) + this._posAt(seg, t)) + 1e-6);
        return { bar: where.bar - seg.section.startBar + 1, beat: Math.floor(where.beatInBar + 1e-6) + 1 };
    }

    /**
     * The music time (seconds from bar 1 beat 1) playing at audio time `t`, or null when nothing plays then. A loop
     * going round comes back to its section's start; a move to another section jumps to where that one lies.
     */
    public musicTimeAt(t: number): number | null {
        const seg = this._segmentAt(t);
        return seg ? sectionStart(this._data, seg.section) + this._posAt(seg, t) : null;
    }

    /** The music time heard now, or null when silent. */
    public get musicTime(): number | null { return this.musicTimeAt(this._heardNow()); }

    /** The audio time of the beat nearest audio time `t` in the section playing then, or null when silent. */
    public nearestBeat(t: number): number | null {
        const seg = this._segmentAt(t);
        if (!seg) return null;
        const d = this._data, map = tempoMap(d);
        const start = sectionStart(d, seg.section), here = start + this._posAt(seg, t);
        return t + (map.secondsAtBeat(Math.round(map.beatAtSeconds(here))) - here);
    }

    /**
     * The music's playback between audio times `from` and `to`, as spans in order: the passes of what is scheduled
     * (each looping segment's passes, cut where a move ends it), then, past the last scheduled audio, what the music
     * will play by itself if nothing changes it (a loop going round, a section leading on to its `next`). A move
     * (`goTo`) can still replace the predicted part: each span says whether it is `scheduled`.
     */
    public timeline(from: number, to: number): MusicSpan[] {
        const out: MusicSpan[] = [];
        if (!(to > from)) return out;
        const d = this._data;
        for (const seg of this._segments) {
            const length = sectionLength(d, seg.section);
            if (!(length > 0)) continue;
            const end = seg.section.loop ? seg.until : Math.min(seg.until, seg.startedAt + (length - seg.startPos));
            this._spansOf(out, seg.section, seg.startedAt, seg.startPos, end, seg.serial, seg.passBase, from, to, true);
        }
        // Past the last scheduled audio: what follows a section that ends by itself.
        const last = this._segments[this._segments.length - 1];
        if (last && !last.section.loop && last.until === Infinity && !last.followed) {
            let at = last.startedAt + (sectionLength(d, last.section) - last.startPos);
            let section = sectionNamed(d, last.section.next);
            let serial = this._serial;
            for (let guard = 0; section && at < to && guard < MAX_PREDICTED_SPANS; guard++) {
                serial++;
                const length = sectionLength(d, section);
                if (!(length > 0)) break;
                if (section.loop) { this._spansOf(out, section, at, 0, Infinity, serial, 0, from, to, false); break; }
                this._spansOf(out, section, at, 0, at + length, serial, 0, from, to, false);
                at += length;
                section = sectionNamed(d, section.next);
            }
        }
        return out;
    }

    /** The passes of one segment (real or predicted) that overlap [from, to], pushed onto `out`. */
    private _spansOf(out: MusicSpan[], section: MusicSection, startedAt: number, startPos: number, end: number,
                     serial: number, passBase: number, from: number, to: number, scheduled: boolean): void {
        const length = sectionLength(this._data, section);
        const lo = Math.max(from, startedAt), hi = Math.min(to, end);
        if (!(hi > lo)) return;
        if (!section.loop) {
            const musicStart = sectionStart(this._data, section) + startPos;
            out.push({ ctxStart: startedAt, ctxEnd: end, musicStart, section, serial, pass: passBase, scheduled });
            return;
        }
        // Pass k of the segment: played seconds [passStart, passEnd), the way in and then each time round its loop bars.
        const p = this._plan(section, startPos);
        if (!(p.loopLength > 0) || !(length > 0)) return;
        const k0 = loopPass(p, startPos + (lo - startedAt));
        const k1 = loopPass(p, startPos + (hi - startedAt) - 1e-9);
        for (let k = k0; k <= k1; k++) {
            const ctxStart = Math.max(startedAt, startedAt + (passStart(p, k) - startPos));
            const ctxEnd = Math.min(end, startedAt + (passEnd(p, k) - startPos));
            if (!(ctxEnd > ctxStart)) continue;
            const posStart = k === 0 ? startPos : passPosition(p, k);
            out.push({
                ctxStart, ctxEnd, musicStart: sectionStart(this._data, section) + posStart,
                section, serial, pass: passBase + k, scheduled,
            });
        }
    }

    // -----------------------------------------------------------------------------------------------
    // Playing
    // -----------------------------------------------------------------------------------------------

    /** Start from a section (its id or name; the music's start by default), or move to it if already playing. */
    public play(section?: string | null): void {
        this._paused = null;
        if (this._segments.length) { if (section) this.goTo(section); return; }
        this._pending = { section: section ?? null, pos: 0, fade: 0 };
        this._tryStart();
    }

    private _tryStart(): void {
        const p = this._pending;
        if (!p || !this.ready) return;
        this._pending = null;
        const section = sectionNamed(this._data, p.section) ?? firstSection(this._data);
        if (!section) return;
        // The clock is heard from now on, whenever the first update comes: nothing at the start is missed.
        const heard = this._heardNow();
        if (this._heard < 0 || this._heard > heard) this._heard = heard;
        const at = this._now() + MUSIC_LEAD;
        this._event(at, 'MusicStart', {}, section);
        this._startAt(section, p.pos, at, p.fade, p.serial, p.passBase);
    }

    private _startAt(section: MusicSection, pos: number, at: number, fadeIn: number, serial?: number, passBase = 0): Segment {
        const ctx = this._host.ctx()!;
        const d = this._data;
        const seg: Segment = {
            section, startedAt: at, startPos: pos, until: Infinity, sources: [], followed: false,
            serial: serial ?? ++this._serial, passBase,
        };
        const start = d.offset + sectionStart(d, section), length = sectionLength(d, section);
        // A loop goes round its loop bars with the source's own loop points: a start before them plays the bars ahead once
        // (Web Audio plays from the offset to loopEnd, then loops). A start past them plays the rest of the section on a
        // source of its own, then the loop from its start.
        const range = section.loop ? loopRange(d, section) : null;
        const tailEnd = range && pos >= range.end - 1e-9 ? at + Math.max(0, length - pos) : null;
        const loopOn = (src: AudioBufferSourceNode, buffer: AudioBuffer) => {
            src.loop = true;
            src.loopStart = start + range!.start;
            src.loopEnd = Math.min(buffer.duration, start + range!.end);
        };
        for (const stem of d.stems) {
            const buffer = this._host.buffer(stem.sampleId);
            const out = this._stemGain(stem);
            if (!buffer || !out) continue;
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            const gain = ctx.createGain();
            if (fadeIn > 0) { gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + fadeIn); }
            src.connect(gain).connect(out);
            if (range && tailEnd === null) loopOn(src, buffer);
            src.start(at, Math.min(buffer.duration, start + pos));
            if (!section.loop) src.stop(at + Math.max(0, length - pos));
            if (tailEnd === null) { seg.sources.push({ src, gain }); continue; }
            src.stop(tailEnd);
            seg.sources.push({ src, gain, stopAt: tailEnd });
            const round = ctx.createBufferSource();
            round.buffer = buffer;
            round.connect(gain);
            loopOn(round, buffer);
            round.start(tailEnd, Math.min(buffer.duration, start + range!.start));
            seg.sources.push({ src: round, gain });
        }
        this._segments.push(seg);
        this._event(at, 'Section', {}, section);
        return seg;
    }

    /** End a segment at audio time `at`, fading over `fade` seconds. */
    private _endSegment(seg: Segment, at: number, fade: number): void {
        seg.until = Math.min(seg.until, at);
        for (const { src, gain } of seg.sources) {
            try {
                gain.gain.cancelScheduledValues(at);
                gain.gain.setValueAtTime(gain.gain.value, at);
                if (fade > 0) gain.gain.linearRampToValueAtTime(0, at + fade);
                src.stop(at + fade + 0.01);
            } catch { /* already stopped */ }
        }
    }

    /** When a change asked for `at` lands, from now: the next beat, bar or section end of what plays then. */
    private _landing(at: MusicQuantize): { seg: Segment | null; time: number } {
        const t = this._now() + MUSIC_LEAD;
        const seg = this._segmentAt(t) ?? this._segments[this._segments.length - 1] ?? null;
        if (!seg) return { seg: null, time: t };
        if (seg.startedAt > t) return { seg, time: seg.startedAt };
        const wait = untilBoundary(this._data, seg.section, this._posAt(seg, t), at);
        return { seg, time: t + wait };
    }

    /**
     * Move to another section (id or name): when its rule from the section playing says (on the beat, the bar, the end),
     * or `at` overriding it, crossfading over the rule's fade. A move already waiting is replaced.
     */
    public goTo(section: string, options: { at?: MusicQuantize; fade?: number } = {}): void {
        const target = sectionNamed(this._data, section);
        if (!target) return;
        if (!this._segments.length) { this.play(target.id); return; }
        // A move not heard yet gives way to this one.
        const now = this._now();
        for (const seg of [...this._segments]) {
            if (seg.startedAt > now + MUSIC_LEAD * 0.5 && this._segments.length > 1) {
                for (const { src } of seg.sources) { try { src.stop(); } catch { /* */ } }
                this._segments.splice(this._segments.indexOf(seg), 1);
                this._events = this._events.filter(e => e.at < seg.startedAt - 1e-6);
                const prev = this._segments[this._segments.length - 1];
                if (prev) this._restoreSources(prev);
            }
        }
        const from = this._segmentAt(now + MUSIC_LEAD) ?? this._segments[this._segments.length - 1];
        const rule = transitionFor(this._data, from?.section.id ?? null, target.id);
        const at = options.at ?? rule.at;
        const fade = options.fade ?? rule.fade;
        const { seg, time } = this._landing(at);
        if (seg) this._endSegment(seg, time, fade);
        this._event(time, 'Transition', { from: seg?.section.name ?? '', to: target.name }, target);
        this._startAt(target, 0, time, fade);
    }

    /** A segment cut short by a move that was then replaced plays on: its stop and fade taken back. */
    private _restoreSources(seg: Segment): void {
        const ctx = this._host.ctx();
        if (!ctx) return;
        const now = ctx.currentTime;
        // A later stop() replaces an earlier one (Web Audio): back to the section's own end, or none for a loop.
        const end = seg.section.loop ? now + 1e6 : seg.startedAt + (sectionLength(this._data, seg.section) - seg.startPos);
        for (const { src, gain, stopAt } of seg.sources) {
            try { src.stop(stopAt ?? end); } catch { /* */ }
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(1, now);
        }
        seg.until = Infinity;
        seg.followed = false;
    }

    /** Fade everything out over `fade` seconds and stop. */
    public stop(fade = 0.5): void {
        const now = this._now();
        this._pending = null;
        this._paused = null;
        if (!this._segments.length) return;
        const last = this._segmentAt(now) ?? this._segments[0];
        for (const seg of this._segments) {
            if (seg.startedAt > now) { for (const { src } of seg.sources) { try { src.stop(); } catch { /* */ } } }
            else this._endSegment(seg, now, fade);
        }
        this._segments = [];
        this._events = [];
        this._fire('MusicEnd', now, last.section, {});
    }

    /**
     * Hold where it is (an application paused): resumes from the same place, as the same segment and pass, so whatever
     * keys moments of the music by them finds them again.
     */
    public pause(): void {
        const now = this._now();
        const seg = this._segmentAt(now);
        if (!seg) return;
        const pos = this._posAt(seg, now);
        const pass = seg.section.loop
            ? seg.passBase + loopPass(this._plan(seg.section, seg.startPos), seg.startPos + Math.max(0, now - seg.startedAt) + 1e-9)
            : seg.passBase;
        for (const s of this._segments) {
            if (s.startedAt > now) { for (const { src } of s.sources) { try { src.stop(); } catch { /* */ } } }
            else this._endSegment(s, now, 0.03);
        }
        this._segments = [];
        this._events = [];
        this._paused = { section: seg.section.id, pos, serial: seg.serial, passBase: pass };
    }

    public resume(): void {
        const p = this._paused;
        if (!p) return;
        this._paused = null;
        this._pending = { section: p.section, pos: p.pos, fade: 0.03, serial: p.serial, passBase: p.passBase };
        this._heard = this._now() + MUSIC_LEAD;
        this._tryStartQuiet();
    }

    /** Start the pending section without a Section event (a resume is not a new section). */
    private _tryStartQuiet(): void {
        const p = this._pending;
        if (!p || !this.ready) return;
        this._pending = null;
        const section = sectionNamed(this._data, p.section);
        if (!section) return;
        const at = this._now() + MUSIC_LEAD;
        this._startAt(section, p.pos, at, p.fade, p.serial, p.passBase);
        this._events = this._events.filter(e => !(e.name === 'Section' && Math.abs(e.at - at) < 1e-6));
    }

    /**
     * Play from music time `musicSeconds` (seconds from bar 1 beat 1), in the section that holds it (the first section,
     * from its start, when none does), at once: Studio's preview starting where the ruler was clicked. A new
     * playback: the sections and passes it plays are new segments.
     */
    public playFrom(musicSeconds: number): void {
        const d = this._data;
        const t = Math.max(0, Number.isFinite(musicSeconds) ? musicSeconds : 0);
        let section = d.sections.find(s => t >= sectionStart(d, s) - 1e-9 && t < sectionStart(d, s) + sectionLength(d, s));
        let pos = section ? t - sectionStart(d, section) : 0;
        if (!section) { section = firstSection(d) ?? undefined; pos = 0; }
        if (!section) return;
        const now = this._now();
        for (const seg of this._segments) {
            if (seg.startedAt > now) { for (const { src } of seg.sources) { try { src.stop(); } catch { /* */ } } }
            else this._endSegment(seg, now, 0.02);
        }
        this._segments = [];
        this._events = [];
        this._paused = null;
        this._heard = -1;
        this._pending = { section: section.id, pos, fade: 0.01 };
        this._tryStart();
    }

    /** Lay a stinger (id or name) over the music, on its beat or bar. Returns whether it was scheduled. */
    public stinger(name: string): boolean {
        const s = this._data.stingers.find(x => x.id === name) ?? this._data.stingers.find(x => x.name === name);
        const ctx = this._host.ctx();
        if (!s || !ctx) return false;
        const buffer = this._host.buffer(s.sampleId), input = this._host.input(s.sampleId);
        if (!buffer || !input) return false;
        const { seg, time } = this._landing(s.at);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const gain = ctx.createGain();
        gain.gain.value = dbToGain(s.volume) * this._volume;
        src.connect(gain).connect(input);
        const cut = s.slice && this._host.slice ? this._host.slice(s.sampleId, s.slice) : null;
        if (cut) src.start(time, cut.start, Math.max(0.01, cut.end - cut.start));
        else src.start(time);
        this._event(time, 'Stinger', { name: s.name }, seg?.section ?? null);
        return true;
    }

    // -----------------------------------------------------------------------------------------------
    // Layers
    // -----------------------------------------------------------------------------------------------

    /** A stem's level (id or name), dB on top of its own, ramped over `seconds`. */
    public setLayer(stem: string, db: number, seconds = 1): void {
        const s = this._data.stems.find(x => x.id === stem) ?? this._data.stems.find(x => x.name === stem);
        if (!s) return;
        this._layers.set(s.id, db);
        this._applyStemGain(s, seconds);
    }

    /** 0..1: stems with an intensity range are heard only inside it (fading over a second). */
    public get intensity(): number { return this._intensity; }
    public set intensity(v: number) {
        this._intensity = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1));
        for (const stem of this._data.stems) if (stem.intensity) this._applyStemGain(stem, 1);
    }

    /** 0..1 over every stem and stinger. */
    public get volume(): number { return this._volume; }
    public set volume(v: number) {
        this._volume = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 1));
        for (const stem of this._data.stems) this._applyStemGain(stem, 0.05);
    }

    private _stemLevel(stem: MusicStem): number {
        const inRange = !stem.intensity || (this._intensity >= stem.intensity[0] && this._intensity <= stem.intensity[1]);
        return inRange ? dbToGain(stem.volume + (this._layers.get(stem.id) ?? 0)) * this._volume : 0;
    }

    private _stemGain(stem: MusicStem): GainNode | null {
        const existing = this._stemGains.get(stem.id);
        if (existing) return existing;
        const ctx = this._host.ctx(), input = this._host.input(stem.sampleId);
        if (!ctx || !input) return null;
        const g = ctx.createGain();
        g.gain.value = this._stemLevel(stem);
        g.connect(input);
        this._stemGains.set(stem.id, g);
        return g;
    }

    private _applyStemGain(stem: MusicStem, seconds: number): void {
        const g = this._stemGains.get(stem.id);
        const ctx = this._host.ctx();
        if (!g || !ctx) return;
        const t = ctx.currentTime;
        g.gain.cancelScheduledValues(t);
        g.gain.setValueAtTime(g.gain.value, t);
        g.gain.setTargetAtTime(this._stemLevel(stem), t, Math.max(0.005, seconds / 4.6));
    }

    // -----------------------------------------------------------------------------------------------
    // The clock
    // -----------------------------------------------------------------------------------------------

    /** Once a frame: start what waits on a decode, schedule what follows a section's end, fire what the clock passed. */
    public update(): void {
        if (this._pending) this._tryStart();
        const now = this._now();
        const d = this._data;
        // What follows a section that does not loop, scheduled ahead of its end.
        const last = this._segments[this._segments.length - 1];
        if (last && !last.section.loop && !last.followed && last.until === Infinity) {
            const end = last.startedAt + (sectionLength(d, last.section) - last.startPos);
            if (end - now <= HORIZON) {
                last.followed = true;
                last.until = end;
                const next = sectionNamed(d, last.section.next);
                if (next) this._startAt(next, 0, end, 0);
                else this._event(end, 'MusicEnd', {}, last.section);
            }
        }
        // Events follow what is HEARD, which trails what is rendered by the output latency.
        const heard = this._heardNow();
        if (this._heard < 0) this._heard = heard;
        if (heard > this._heard) { this._fireBetween(this._heard, heard); this._heard = heard; }
        // Done with what has ended, once it has been heard to its end.
        this._segments = this._segments.filter(s => s.until > heard);
    }

    private _event(at: number, name: string, extra: Partial<MusicEventInfo>, section: MusicSection | null): void {
        this._events.push({ at, name, extra, section });
        this._events.sort((a, b) => a.at - b.at);
    }

    private _fire(name: string, at: number, section: MusicSection | null, extra: Partial<MusicEventInfo>, bar = 1, beat = 1): void {
        fireAudioEvent(name, this.channel, this.node, event => ({
            source: 'music', event, music: this.name, node: this.node, section: section?.name ?? '', bar, beat, time: at, ...extra,
        }));
    }

    /** An event-track event, by its name, on its track's channel (or the one its name says). */
    private _fireTrack(track: number, index: number, at: number, section: MusicSection): void {
        const d = this._data;
        const t = eventTrackTimes(d)[track];
        if (!t) return;
        const ev = t.track.events[index];
        const map = tempoMap(d);
        const where = map.barAt(ev.beat);
        const bar = where.bar - section.startBar + 1, beat = Math.floor(where.beatInBar + 1e-6) + 1;
        fireAudioEvent(ev.name, eventChannelOr(t.track.channel, this.channel), this.node, event => ({
            source: 'music', event, music: this.name, node: this.node, section: section.name, bar, beat, time: at,
            track: t.track.name, musicBeat: ev.beat,
            ...(ev.value !== undefined ? { value: ev.value } : {}),
            ...(ev.length ? { length: ev.length, duration: map.secondsAtBeat(ev.beat + ev.length) - map.secondsAtBeat(ev.beat) } : {}),
        }));
    }

    /** Fire, in time order, everything heard in (a, b]: scheduled events, and the beats, bars and track events passed. */
    private _fireBetween(a: number, b: number): void {
        // Nobody listens to anything: nothing to build (what was queued for this stretch is let go).
        if (!hasScriptListeners()) {
            if (this._events.length) this._events = this._events.filter(e => e.at > b);
            return;
        }
        const d = this._data;
        const out: { at: number; order: number; fire: () => void }[] = [];
        for (const e of this._events) {
            if (e.at > a && e.at <= b) out.push({ at: e.at, order: 0, fire: () => this._fire(e.name, e.at, e.section, e.extra) });
        }
        this._events = this._events.filter(e => e.at > b);
        for (const seg of this._segments) {
            const from = Math.max(a, seg.startedAt), to = Math.min(b, seg.until);
            if (to <= from && !(seg.startedAt > a && seg.startedAt <= b)) continue;
            // Played seconds (from section position 0) this stretch covers, and for a loop, the passes it crosses.
            const ra = seg.startPos + (from - seg.startedAt), rb = seg.startPos + (to - seg.startedAt);
            const starts = seg.startedAt > a && seg.startedAt <= b;
            const p = seg.section.loop ? this._plan(seg.section, seg.startPos) : null;
            if (p && !(p.loopLength > 0)) continue;
            const k0 = p ? loopPass(p, ra) : 0;
            const k1 = p ? loopPass(p, rb) : 0;
            for (let k = k0; k <= k1; k++) {
                // Pass k: played seconds from `base` are section positions from `pos0`, up to (not at) `until`.
                const base = p ? passStart(p, k) : 0, pos0 = p ? passPosition(p, k) : 0;
                const until = p ? pos0 + (passEnd(p, k) - base) : undefined;
                const x = pos0 + (Math.max(ra, base) - base);
                const y = pos0 + ((p ? Math.min(rb, passEnd(p, k)) : rb) - base);
                const timeOf = (pos: number) => seg.startedAt + (base + (pos - pos0) - seg.startPos);
                const inclusive = (k === k0 && starts && Math.abs(x - seg.startPos) < 1e-6) || k > k0;
                if (k > k0) {
                    const at = timeOf(pos0);
                    out.push({ at, order: 0, fire: () => this._fire('Loop', at, seg.section, {}) });
                }
                for (const c of crossings(d, seg.section, x, y, inclusive, until)) {
                    const at = timeOf(c.at);
                    out.push({ at, order: c.kind === 'Bar' ? 1 : 2, fire: () => this._fire(c.kind, at, seg.section, {}, c.bar, c.beat) });
                }
                // The event tracks' events, after the bar and beat they fall on.
                for (const c of trackCrossings(d, seg.section, x, y, inclusive, until)) {
                    const at = timeOf(c.at);
                    out.push({ at, order: 3, fire: () => this._fireTrack(c.track, c.index, at, seg.section) });
                }
            }
        }
        out.sort((x, y) => x.at - y.at || x.order - y.order);
        for (const e of out) e.fire();
    }

    /** Stop at once and let go of the graph. */
    public dispose(): void {
        for (const seg of this._segments) for (const { src } of seg.sources) { try { src.stop(); } catch { /* */ } }
        this._segments = [];
        for (const g of this._stemGains.values()) g.disconnect();
        this._stemGains.clear();
        this._events = [];
        this._pending = null;
        this._paused = null;
    }
}
