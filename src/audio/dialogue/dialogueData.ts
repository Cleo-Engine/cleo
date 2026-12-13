/**
 * A conversation or a set of barks (`.dialogue` in Studio): who speaks, and their lines in order — each a caption, the
 * recorded voice that says it (a sample, or a slice of one), the caption's timed segments over that voice, and an event
 * the line fires. Played by a Dialogue node (in order, or a random line each time for barks). Pure data and a tolerant
 * parse; dialogueTimeline.ts maps a voice's playhead to its caption.
 */

import { clamp, finiteOr } from '../../core/math';
import { parseLineMouth, type LineMouth } from '../../animation/face/mouthShapes';

export interface DialogueSpeaker {
    id: string;
    name: string;
    /** CSS colour of the name in captions. */
    color: string;
    /**
     * The speaker's node: a name path ("Guard", "Town/Guard") looked for under the Dialogue node's parent, then in the
     * whole scene. The voice plays there (when spatial) and its face says the lines. '' the Dialogue node, no face.
     */
    node: string;
}

/** A part of a line's caption, shown over [start, end] seconds of its voice. */
export interface DialogueSegment { start: number; end: number; text: string }

export interface DialogueLine {
    id: string;
    /** A speaker's id ('' no one). */
    speaker: string;
    /** The whole caption. */
    text: string;
    /** The voice: a sample's id, '' for a line with none (shown for `hold` seconds). */
    sampleId: string;
    /** A slice of the sample, '' the whole of it. */
    slice: string;
    /** The caption in parts over the voice; empty: the whole text for the whole line. */
    segments: DialogueSegment[];
    /** An event the line fires as it starts (at the node, on its channel; `'fx:Reveal'` on fx), '' none. */
    event: string;
    /** Seconds a line without a voice shows for; also the least a voiced line shows. */
    hold: number;
    /** The mouth shapes its voice makes, timed (Studio's lip sync bakes them): what the speaker's face says it with. */
    mouth?: LineMouth;
}

export interface DialogueData {
    /** In order, or one random line each play (barks), never the one before. */
    mode: 'sequence' | 'random';
    /** Seconds between lines. */
    gap: number;
    speakers: DialogueSpeaker[];
    lines: DialogueLine[];
}

let counter = 0;
export function dialoguePartId(prefix: string): string {
    counter = (counter + 1) % 1e6;
    return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}`;
}

const SPEAKER_COLORS = ['#f2c14e', '#7fc8f8', '#f08ca4', '#9be3a2', '#c7a2f7', '#f7a76c'];

export function defaultDialogue(): DialogueData {
    return {
        mode: 'sequence', gap: 0.3,
        speakers: [{ id: 'speaker-1', name: 'Speaker', color: SPEAKER_COLORS[0], node: '' }],
        lines: [],
    };
}

/** A colour for a new speaker, the next not yet used. */
export function nextSpeakerColor(d: Pick<DialogueData, 'speakers'>): string {
    return SPEAKER_COLORS.find(c => !d.speakers.some(s => s.color === c)) ?? SPEAKER_COLORS[d.speakers.length % SPEAKER_COLORS.length];
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);

export function parseDialogue(raw: unknown): DialogueData {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const seen = new Set<string>();
    const id = (v: unknown, prefix: string) => {
        let s = str(v);
        if (!s || seen.has(s)) s = dialoguePartId(prefix);
        seen.add(s);
        return s;
    };
    const speakers: DialogueSpeaker[] = list(r.speakers).filter(s => s && typeof s === 'object').map((s, i) => ({
        id: id(s.id, 'speaker'), name: str(s.name) || `Speaker ${i + 1}`,
        color: /^#[0-9a-f]{6}$/i.test(str(s.color)) ? s.color : SPEAKER_COLORS[i % SPEAKER_COLORS.length],
        node: str(s.node),
    }));
    const lines: DialogueLine[] = list(r.lines).filter(l => l && typeof l === 'object').map(l => ({
        id: id(l.id, 'line'), speaker: str(l.speaker), text: str(l.text),
        sampleId: str(l.sampleId), slice: str(l.slice),
        segments: list(l.segments).filter(g => g && typeof g.text === 'string').map(g => {
            const start = Math.max(0, finiteOr(g.start, 0));
            return { start, end: Math.max(start, finiteOr(g.end, start)), text: g.text };
        }).sort((a, b) => a.start - b.start),
        event: str(l.event), hold: clamp(finiteOr(l.hold, 2), 0, 60),
        ...((m => (m ? { mouth: m } : {}))(parseLineMouth(l.mouth))),
    }));
    return {
        mode: r.mode === 'random' ? 'random' : 'sequence',
        gap: clamp(finiteOr(r.gap, 0.3), 0, 10),
        speakers, lines,
    };
}

/** Every sample a dialogue plays. */
export function dialogueSampleIds(d: Pick<DialogueData, 'lines'>): string[] {
    return [...new Set(d.lines.map(l => l.sampleId).filter(Boolean))];
}

/** The line with this id, or at this index. */
export function dialogueLine(d: DialogueData, which: string | number): DialogueLine | null {
    if (typeof which === 'number') return d.lines[which] ?? null;
    return d.lines.find(l => l.id === which) ?? null;
}
