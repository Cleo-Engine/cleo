/**
 * Plays a song (musicData.ts) on Web Audio: every stem a buffer source on the song's clock, started together at a
 * scheduled audio time, looping a section's bars with the source's own loop points (so a hidden tab never drifts or
 * gaps), moving between sections on the beat, the bar or the section's end by the song's transition rules, with stingers
 * laid over on the beat. Each stem plays into its sample's own effect rack, so its bus, the ducking and the mixer apply.
 *
 * Events (audioEvents.ts) fire as the audio clock passes them: Section, Transition, Bar, Beat, each marker (as
 * 'Marker' and as its own name), Stinger, Loop, MusicStart, MusicEnd. Driven by `update()` once a frame.
 */

import { fireAudioEvent, type MusicEventInfo } from '../audioEvents';
import type { MusicData, MusicQuantize, MusicSection, MusicStem } from './musicData';
import {
    barSeconds, beatSeconds, crossings, firstSection, sectionLength, sectionNamed, sectionStart, transitionFor, untilBoundary,
} from './musicTime';

/** What the player plays through: the context, each sample's decoded buffer and where its audio goes in. */
export interface MusicPlayerHost {
    ctx(): BaseAudioContext | null;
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
    sources: { src: AudioBufferSourceNode; gain: GainNode }[];
    /** What follows a non-looping section at its end has been scheduled. */
    followed: boolean;
}

const dbToGain = (db: number): number => (db <= -80 ? 0 : Math.pow(10, db / 20));

export class MusicPlayer {
    private _segments: Segment[] = [];
    private _stemGains = new Map<string, GainNode>();
    private _layers = new Map<string, number>();
    private _intensity = 1;
    private _volume = 1;
    private _events: { at: number; name: string; extra: Partial<MusicEventInfo>; section: MusicSection | null }[] = [];
    private _heard = -1;
    private _pending: { section: string | null; pos: number; fade: number } | null = null;
    private _paused: { section: string; pos: number } | null = null;

    constructor(private _data: MusicData, private readonly _host: MusicPlayerHost,
                public name = 'Music', public node: object | null = null) {}

    public get data(): MusicData { return this._data; }
    /** Take a new song (an edit): what plays keeps playing until the next change. */
    public setData(data: MusicData): void { this._data = data; for (const stem of data.stems) this._applyStemGain(stem, 0.05); }

    private _now(): number { return this._host.ctx()?.currentTime ?? 0; }

    /** Whether every stem has decoded. */
    public get ready(): boolean {
        if (!this._host.ctx()) return false;
        return this._data.stems.every(s => !!this._host.buffer(s.sampleId));
    }

    /** Whether it is playing (or about to). */
    public get isPlaying(): boolean { return this._segments.length > 0 || !!this._pending; }
    public get isPaused(): boolean { return !!this._paused; }

    /** The segment heard at audio time `t`: the latest one started by then. */
    private _segmentAt(t: number): Segment | null {
        let found: Segment | null = null;
        for (const s of this._segments) if (s.startedAt <= t + 1e-6 && t < s.until) found = s;
        return found;
    }

    /** Section position of `seg` at audio time `t` (wrapped for a loop, held at the end otherwise). */
    private _posAt(seg: Segment, t: number): number {
        const rel = seg.startPos + Math.max(0, t - seg.startedAt);
        const length = sectionLength(this._data, seg.section);
        return seg.section.loop ? rel % length : Math.min(rel, length);
    }

    /** The section heard now (its name), '' when silent. */
    public get section(): string { return this._segmentAt(this._now())?.section.name ?? ''; }
    /** Seconds into the section heard now. */
    public get position(): number { const seg = this._segmentAt(this._now()); return seg ? this._posAt(seg, this._now()) : 0; }
    /** 1-based bar and beat within the section heard now. */
    public get bar(): number { return Math.floor(this.position / barSeconds(this._data) + 1e-6) + 1; }
    public get beat(): number { return Math.floor((this.position % barSeconds(this._data)) / beatSeconds(this._data) + 1e-6) + 1; }

    // -----------------------------------------------------------------------------------------------
    // Playing
    // -----------------------------------------------------------------------------------------------

    /** Start from a section (its id or name; the song's start by default), or move to it if already playing. */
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
        if (this._heard < 0 || this._heard > this._now()) this._heard = this._now();
        const at = this._now() + MUSIC_LEAD;
        this._event(at, 'MusicStart', {}, section);
        this._startAt(section, p.pos, at, p.fade);
    }

    private _startAt(section: MusicSection, pos: number, at: number, fadeIn: number): Segment {
        const ctx = this._host.ctx()!;
        const d = this._data;
        const seg: Segment = { section, startedAt: at, startPos: pos, until: Infinity, sources: [], followed: false };
        const start = d.offset + sectionStart(d, section), length = sectionLength(d, section);
        for (const stem of d.stems) {
            const buffer = this._host.buffer(stem.sampleId);
            const out = this._stemGain(stem);
            if (!buffer || !out) continue;
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            const gain = ctx.createGain();
            if (fadeIn > 0) { gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + fadeIn); }
            src.connect(gain).connect(out);
            if (section.loop) { src.loop = true; src.loopStart = start; src.loopEnd = Math.min(buffer.duration, start + length); }
            src.start(at, Math.min(buffer.duration, start + pos));
            if (!section.loop) src.stop(at + Math.max(0, length - pos));
            seg.sources.push({ src, gain });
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
        for (const { src, gain } of seg.sources) {
            try { src.stop(end); } catch { /* */ }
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

    /** Hold where it is (a game paused): resumes from the same place. */
    public pause(): void {
        const now = this._now();
        const seg = this._segmentAt(now);
        if (!seg) return;
        const pos = this._posAt(seg, now);
        for (const s of this._segments) {
            if (s.startedAt > now) { for (const { src } of s.sources) { try { src.stop(); } catch { /* */ } } }
            else this._endSegment(s, now, 0.03);
        }
        this._segments = [];
        this._events = [];
        this._paused = { section: seg.section.id, pos };
    }

    public resume(): void {
        const p = this._paused;
        if (!p) return;
        this._paused = null;
        this._pending = { section: p.section, pos: p.pos, fade: 0.03 };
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
        this._startAt(section, p.pos, at, p.fade);
        this._events = this._events.filter(e => !(e.name === 'Section' && Math.abs(e.at - at) < 1e-6));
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
        if (this._heard < 0) this._heard = now;
        if (now > this._heard) this._fireBetween(this._heard, now);
        this._heard = now;
        // Done with what has ended.
        this._segments = this._segments.filter(s => s.until > now);
    }

    private _event(at: number, name: string, extra: Partial<MusicEventInfo>, section: MusicSection | null): void {
        this._events.push({ at, name, extra, section });
        this._events.sort((a, b) => a.at - b.at);
    }

    private _fire(name: string, at: number, section: MusicSection | null, extra: Partial<MusicEventInfo>, bar = 1, beat = 1): void {
        fireAudioEvent(name, this.node, () => ({
            source: 'music', event: name, music: this.name, node: this.node, section: section?.name ?? '', bar, beat, time: at, ...extra,
        }));
    }

    /** Fire, in time order, everything heard in (a, b]: scheduled events, and the beats, bars and markers passed. */
    private _fireBetween(a: number, b: number): void {
        const d = this._data;
        const out: { at: number; order: number; fire: () => void }[] = [];
        for (const e of this._events) {
            if (e.at > a && e.at <= b) out.push({ at: e.at, order: 0, fire: () => this._fire(e.name, e.at, e.section, e.extra) });
        }
        this._events = this._events.filter(e => e.at > b);
        for (const seg of this._segments) {
            const from = Math.max(a, seg.startedAt), to = Math.min(b, seg.until);
            if (to <= from && !(seg.startedAt > a && seg.startedAt <= b)) continue;
            const length = sectionLength(d, seg.section);
            const ra = seg.startPos + (from - seg.startedAt), rb = seg.startPos + (to - seg.startedAt);
            const starts = seg.startedAt > a && seg.startedAt <= b;
            const k0 = seg.section.loop ? Math.floor(ra / length) : 0;
            const k1 = seg.section.loop ? Math.floor(rb / length) : 0;
            for (let k = k0; k <= k1; k++) {
                const x = Math.max(ra, k * length) - k * length, y = Math.min(rb, (k + 1) * length) - k * length;
                const inclusive = (k === k0 && starts && Math.abs(x - seg.startPos) < 1e-6) || k > k0;
                if (k > k0) {
                    const at = seg.startedAt + (k * length - seg.startPos);
                    out.push({ at, order: 0, fire: () => this._fire('Loop', at, seg.section, {}) });
                }
                for (const c of crossings(d, seg.section, x, y, inclusive)) {
                    const at = seg.startedAt + (k * length + c.at - seg.startPos);
                    const order = c.kind === 'Bar' ? 1 : c.kind === 'Beat' ? 2 : 3;
                    out.push({ at, order, fire: () => {
                        this._fire(c.kind, at, seg.section, c.name ? { name: c.name } : {}, c.bar, c.beat);
                        if (c.kind === 'Marker' && c.name) this._fire(c.name, at, seg.section, { name: c.name }, c.bar, c.beat);
                    } });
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
    }
}
