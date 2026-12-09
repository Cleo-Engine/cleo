/**
 * Judging a rhythm chart: presses against notes, on the audio clock as heard.
 *
 * Pure. The Rhythm node hands it, each frame, the note instances around now (a chart note in a given pass of the song,
 * at the audio-clock time it is heard: see rhythmNotes.ts), the lane presses since the last frame (each at the
 * audio-clock time the player heard when they pressed, the calibration offset taken off), and how far input has been
 * read (`cutoff`). It answers with what happened, in order, and keeps the score.
 *
 * The rules, each pinned by a test:
 *   * A press takes the EARLIEST unjudged note in its lane within the widest window (`bad`): a fast stream is hit
 *     in order, and a press between two notes never skips one. A press with no note in reach is ignored.
 *   * The judgement is by how far off the press was: within `perfect`, `great`, `good`, `bad`. Bad still hits, but
 *     breaks the combo.
 *   * A hold's head is judged like a tap; letting go within `holdRelease` of its end (or later) completes it, earlier
 *     drops it (and breaks the combo); a hold still held when its end is heard completes by itself.
 *   * A note is missed once its whole window is behind the cutoff: no press read later can still reach it.
 *   * Notes before `since` (a chart started midway, a song started from the middle) are not judged at all.
 */

/** How a hit was judged, best first; Miss for a note no press reached. */
export type Judgement = 'Perfect' | 'Great' | 'Good' | 'Bad' | 'Miss';
export const JUDGEMENTS: readonly Judgement[] = ['Perfect', 'Great', 'Good', 'Bad', 'Miss'];

/** Half-widths of the judgement windows, in seconds: a press within `perfect` of its note is Perfect, and so on. */
export interface JudgeWindows {
    perfect: number;
    great: number;
    good: number;
    bad: number;
    /** How early a hold may be let go of and still complete. */
    holdRelease: number;
}

export const DEFAULT_JUDGE_WINDOWS: Readonly<JudgeWindows> = { perfect: 0.022, great: 0.045, good: 0.09, bad: 0.135, holdRelease: 0.1 };

/** What each judgement adds to the score: a chart of Perfects scores 1 per note. */
export const JUDGEMENT_WEIGHT: Readonly<Record<Judgement, number>> = { Perfect: 1, Great: 0.7, Good: 0.4, Bad: 0.1, Miss: 0 };

/** One chart note in one pass of the song, on the audio clock. */
export interface NoteInstance {
    /** `serial.pass.index`: the same note in the same pass, however often it is looked at. */
    key: string;
    /** Its index in the chart's notes. */
    index: number;
    lane: number;
    /** Its song beat (from bar 1 beat 1). */
    beat: number;
    /** Audio-clock seconds it is heard at, and its end (a hold's tail; `at` for a tap). */
    at: number;
    end: number;
    hold: boolean;
    /** Its audio is already scheduled (a move can still replace a predicted one). */
    scheduled: boolean;
    tag?: string;
}

/** Where a note stands. `held`: a hold's head was hit and it is being held. `dropped`: a hold let go too early. */
export type NoteState = 'pending' | 'held' | 'hit' | 'missed' | 'dropped';

export interface JudgedNote {
    state: NoteState;
    judgement: Judgement | null;
    /** Seconds the press was off: negative early, positive late. */
    offset: number | null;
    /** When it was heard (for forgetting it once long past). */
    at: number;
}

/** A press or release in one lane, at the audio-clock time it was heard. */
export interface LanePress {
    lane: number;
    at: number;
    down: boolean;
}

export type JudgeEventKind = 'Hit' | 'Miss' | 'HoldStart' | 'HoldEnd' | 'ComboBreak';

export interface JudgeEvent {
    kind: JudgeEventKind;
    lane: number;
    note: NoteInstance | null;
    judgement: Judgement | null;
    /** Seconds off (Hit), null otherwise. */
    offset: number | null;
    /** The combo after it (ComboBreak: the combo that was broken). */
    combo: number;
    /** HoldEnd: whether the hold was completed rather than dropped. */
    completed?: boolean;
    /** Audio-clock time it happened at: the press, the note, or the hold's end. */
    time: number;
}

export interface JudgeState {
    notes: Map<string, JudgedNote>;
    /** The hold being held in each lane (its key). */
    held: Map<number, string>;
    combo: number;
    maxCombo: number;
    /** Sum of the weights of every judged note. */
    score: number;
    /** Notes judged (hit or missed). */
    judged: number;
    counts: Record<Judgement, number>;
    /** Notes heard before this are not judged. */
    since: number;
}

export function createJudgeState(since = -Infinity): JudgeState {
    return {
        notes: new Map(), held: new Map(), combo: 0, maxCombo: 0, score: 0, judged: 0,
        counts: { Perfect: 0, Great: 0, Good: 0, Bad: 0, Miss: 0 }, since,
    };
}

/** 0..1: the score over the notes judged so far (1 when all were Perfect, or none were judged). */
export function accuracyOf(state: JudgeState): number {
    return state.judged > 0 ? state.score / state.judged : 1;
}

/** The judgement a press `offset` seconds off earns, or null outside every window. */
export function judgementFor(offset: number, w: JudgeWindows): Judgement | null {
    const off = Math.abs(offset);
    if (off <= w.perfect) return 'Perfect';
    if (off <= w.great) return 'Great';
    if (off <= w.good) return 'Good';
    if (off <= w.bad) return 'Bad';
    return null;
}

const stateOf = (s: JudgeState, key: string): NoteState => s.notes.get(key)?.state ?? 'pending';

/** Seconds a judged note is remembered after it was heard (a loop's next pass is another key). */
const FORGET_AFTER = 8;

/**
 * Judge one frame. `instances` sorted by `at`; `presses` in time order; `cutoff`: the audio-clock time input has
 * been read up to (what was heard at the frame's input read, the calibration offset taken off). Mutates `state`.
 */
export function judgeFrame(state: JudgeState, instances: readonly NoteInstance[], presses: readonly LanePress[],
                           cutoff: number, w: JudgeWindows): JudgeEvent[] {
    const events: JudgeEvent[] = [];
    const byKey = new Map<string, NoteInstance>();
    for (const n of instances) byKey.set(n.key, n);

    const judge = (n: NoteInstance, judgement: Judgement, offset: number | null, time: number, final: NoteState) => {
        state.notes.set(n.key, { state: final, judgement, offset, at: n.at });
        state.judged++;
        state.score += JUDGEMENT_WEIGHT[judgement];
        state.counts[judgement]++;
        const breaks = judgement === 'Miss' || judgement === 'Bad';
        if (breaks) {
            if (state.combo > 0) events.push({ kind: 'ComboBreak', lane: n.lane, note: n, judgement, offset, combo: state.combo, time });
            state.combo = 0;
        } else {
            state.combo++;
            if (state.combo > state.maxCombo) state.maxCombo = state.combo;
        }
        events.push(judgement === 'Miss'
            ? { kind: 'Miss', lane: n.lane, note: n, judgement, offset: null, combo: state.combo, time }
            : { kind: 'Hit', lane: n.lane, note: n, judgement, offset, combo: state.combo, time });
    };

    const endHold = (lane: number, n: NoteInstance, completed: boolean, time: number) => {
        state.held.delete(lane);
        const was = state.notes.get(n.key);
        if (was) was.state = completed ? 'hit' : 'dropped';
        if (!completed) {
            if (state.combo > 0) events.push({ kind: 'ComboBreak', lane, note: n, judgement: null, offset: null, combo: state.combo, time });
            state.combo = 0;
        }
        events.push({ kind: 'HoldEnd', lane, note: n, judgement: was?.judgement ?? null, offset: null, combo: state.combo, completed, time });
    };

    // A hold whose note is gone (a move replaced it) is let go quietly.
    for (const [lane, key] of state.held) if (!byKey.has(key)) state.held.delete(lane);

    for (const p of presses) {
        // Before a press, holds whose end has been heard complete: a release after that is no drop.
        completeHolds(p.at);
        if (p.down) {
            let target: NoteInstance | null = null;
            for (const n of instances) {
                if (n.lane !== p.lane) continue;
                if (n.at < state.since - w.bad) continue;
                if (n.at < p.at - w.bad) continue;
                if (n.at > p.at + w.bad) break;
                if (stateOf(state, n.key) !== 'pending') continue;
                target = n;
                break;
            }
            if (!target) continue;
            const offset = p.at - target.at;
            const judgement = judgementFor(offset, w)!;
            if (target.hold && judgement !== 'Bad') {
                judge(target, judgement, offset, p.at, 'held');
                state.held.set(p.lane, target.key);
                events.push({ kind: 'HoldStart', lane: p.lane, note: target, judgement, offset, combo: state.combo, time: p.at });
            } else {
                // A Bad hold head is a hit, but the hold itself is not kept.
                judge(target, judgement, offset, p.at, target.hold ? 'dropped' : 'hit');
            }
        } else {
            const key = state.held.get(p.lane);
            const n = key ? byKey.get(key) : undefined;
            if (n) endHold(p.lane, n, p.at >= n.end - w.holdRelease, p.at);
        }
    }
    completeHolds(cutoff);

    // Misses: every note whose window is wholly behind what input has been read up to.
    for (const n of instances) {
        if (n.at + w.bad >= cutoff) break;
        if (n.at < state.since - w.bad) continue;
        if (stateOf(state, n.key) !== 'pending') continue;
        judge(n, 'Miss', null, n.at + w.bad, 'missed');
    }

    // Forget what is long past.
    if (state.notes.size > 256)
        for (const [key, judged] of state.notes) if (judged.at < cutoff - FORGET_AFTER) state.notes.delete(key);

    return events;

    function completeHolds(t: number): void {
        for (const [lane, key] of [...state.held]) {
            const n = byKey.get(key);
            if (n && n.end <= t) endHold(lane, n, true, n.end);
        }
    }
}
