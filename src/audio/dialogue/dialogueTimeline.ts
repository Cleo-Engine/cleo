/**
 * A dialogue line over time, pure: how long it lasts, which part of its caption shows at a point of its voice, and how
 * to cut a caption into parts at its sentences, spread over a voice's length by how much each part says.
 */

import type { DialogueLine, DialogueSegment } from './dialogueData';

/** Seconds a line lasts: its voice (or its slice) at the least its hold, or the hold alone. */
export function lineDuration(line: DialogueLine, voiceSeconds: number): number {
    return line.sampleId && voiceSeconds > 0 ? Math.max(voiceSeconds, line.hold > 0 ? Math.min(line.hold, voiceSeconds) : 0) : line.hold;
}

/** The caption at `t` seconds into a line: the segment over `t` (the last one begun, between them), else the whole text. */
export function captionAt(line: DialogueLine, t: number): string {
    if (!line.segments.length) return line.text;
    let shown: DialogueSegment | null = null;
    for (const s of line.segments) {
        if (s.start <= t + 1e-6) shown = s;
        else break;
    }
    return (shown ?? line.segments[0]).text;
}

/** A caption cut at its sentences ('.', '!', '?', '…'), each part timed over `seconds` by its share of the letters. */
export function splitBySentence(text: string, seconds: number): DialogueSegment[] {
    const parts = text.match(/[^.!?…]+[.!?…]+["'”’)\]]*|[^.!?…]+$/g)?.map(p => p.trim()).filter(Boolean) ?? [];
    if (parts.length <= 1 || !(seconds > 0)) return text.trim() ? [{ start: 0, end: Math.max(0, seconds), text: text.trim() }] : [];
    const total = parts.reduce((n, p) => n + p.length, 0);
    let at = 0;
    return parts.map(p => {
        const length = seconds * (p.length / total);
        const seg = { start: +at.toFixed(3), end: +(at + length).toFixed(3), text: p };
        at += length;
        return seg;
    });
}
