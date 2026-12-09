import { describe, expect, it } from 'vitest';
import {
    accuracyOf, createJudgeState, DEFAULT_JUDGE_WINDOWS, judgeFrame, judgementFor,
    type LanePress, type NoteInstance,
} from '../src/audio/rhythm/judge';

// Judging presses against notes. Pure: the instances, presses and cutoff are written by hand, on the audio clock.

const w = DEFAULT_JUDGE_WINDOWS;

const tap = (key: string, lane: number, at: number): NoteInstance =>
    ({ key, index: 0, lane, beat: at * 2, at, end: at, hold: false, scheduled: true });
const hold = (key: string, lane: number, at: number, end: number): NoteInstance =>
    ({ key, index: 0, lane, beat: at * 2, at, end, hold: true, scheduled: true });
const down = (lane: number, at: number): LanePress => ({ lane, at, down: true });
const up = (lane: number, at: number): LanePress => ({ lane, at, down: false });

describe('judgements', () => {
    it('grades by how far off the press is, either way', () => {
        expect(judgementFor(0.01, w)).toBe('Perfect');
        expect(judgementFor(-0.03, w)).toBe('Great');
        expect(judgementFor(0.08, w)).toBe('Good');
        expect(judgementFor(-0.13, w)).toBe('Bad');
        expect(judgementFor(0.2, w)).toBeNull();
    });

    it('a press takes the earliest unjudged note in its lane within reach', () => {
        const state = createJudgeState();
        const notes = [tap('a', 0, 1.0), tap('b', 0, 1.1), tap('c', 1, 1.0)];
        const events = judgeFrame(state, notes, [down(0, 1.08)], 1.08, w);
        // 1.08 is nearer b, but a is still within reach and unjudged: a fast stream is hit in order.
        expect(events.map(e => [e.kind, e.note?.key, e.judgement])).toEqual([['Hit', 'a', 'Good']]);
        const next = judgeFrame(state, notes, [down(0, 1.105)], 1.105, w);
        expect(next.map(e => [e.kind, e.note?.key, e.judgement])).toEqual([['Hit', 'b', 'Perfect']]);
        expect(state.combo).toBe(2);
    });

    it('ignores a press with no note in reach, and one in another lane', () => {
        const state = createJudgeState();
        const events = judgeFrame(state, [tap('a', 0, 1.0)], [down(0, 0.5), down(1, 1.0)], 0.6, w);
        expect(events).toEqual([]);
        expect(state.judged).toBe(0);
    });

    it('misses a note once its whole window is behind what input has been read', () => {
        const state = createJudgeState();
        const notes = [tap('a', 0, 1.0)];
        expect(judgeFrame(state, notes, [], 1.0 + w.bad - 0.001, w)).toEqual([]);
        const events = judgeFrame(state, notes, [], 1.0 + w.bad + 0.001, w);
        expect(events.map(e => e.kind)).toEqual(['Miss']);
        // A press read later cannot reach it any more.
        expect(judgeFrame(state, notes, [down(0, 1.1)], 1.2, w)).toEqual([]);
    });

    it('breaks the combo on a miss and on a Bad, and keeps the best combo', () => {
        const state = createJudgeState();
        const notes = [tap('a', 0, 1), tap('b', 0, 2), tap('c', 0, 3), tap('d', 0, 4)];
        judgeFrame(state, notes, [down(0, 1), down(0, 2)], 2, w);
        expect(state.combo).toBe(2);
        const bad = judgeFrame(state, notes, [down(0, 3.12)], 3.12, w);
        expect(bad.map(e => e.kind)).toEqual(['ComboBreak', 'Hit']);
        expect(state.combo).toBe(0);
        const miss = judgeFrame(state, notes, [], 5, w);
        expect(miss.map(e => e.kind)).toEqual(['Miss']);
        expect(state.maxCombo).toBe(2);
        expect(state.counts).toEqual({ Perfect: 2, Great: 0, Good: 0, Bad: 1, Miss: 1 });
        expect(accuracyOf(state)).toBeCloseTo((1 + 1 + 0.1 + 0) / 4, 9);
    });

    it('does not judge notes before it started', () => {
        const state = createJudgeState(10);
        const events = judgeFrame(state, [tap('a', 0, 5), tap('b', 0, 10.5)], [], 11, w);
        expect(events.map(e => [e.kind, e.note?.key])).toEqual([['Miss', 'b']]);
    });
});

describe('holds', () => {
    it('completes when let go at or near its end', () => {
        const state = createJudgeState();
        const notes = [hold('h', 0, 1, 2)];
        const start = judgeFrame(state, notes, [down(0, 1.01)], 1.01, w);
        expect(start.map(e => e.kind)).toEqual(['Hit', 'HoldStart']);
        expect(state.notes.get('h')!.state).toBe('held');
        const end = judgeFrame(state, notes, [up(0, 1.95)], 1.95, w);
        expect(end.map(e => [e.kind, e.completed])).toEqual([['HoldEnd', true]]);
        expect(state.notes.get('h')!.state).toBe('hit');
    });

    it('drops when let go early, breaking the combo', () => {
        const state = createJudgeState();
        const notes = [hold('h', 0, 1, 2)];
        judgeFrame(state, notes, [down(0, 1)], 1, w);
        const end = judgeFrame(state, notes, [up(0, 1.5)], 1.5, w);
        expect(end.map(e => [e.kind, e.completed ?? null])).toEqual([['ComboBreak', null], ['HoldEnd', false]]);
        expect(state.notes.get('h')!.state).toBe('dropped');
    });

    it('completes by itself once its end is heard while still held', () => {
        const state = createJudgeState();
        const notes = [hold('h', 0, 1, 2)];
        judgeFrame(state, notes, [down(0, 1)], 1, w);
        const end = judgeFrame(state, notes, [], 2.01, w);
        expect(end.map(e => [e.kind, e.completed])).toEqual([['HoldEnd', true]]);
        // Letting go afterwards changes nothing.
        expect(judgeFrame(state, notes, [up(0, 2.05)], 2.05, w)).toEqual([]);
    });

    it('lets go quietly of a hold whose note was replaced', () => {
        const state = createJudgeState();
        judgeFrame(state, [hold('h', 0, 1, 2)], [down(0, 1)], 1, w);
        expect(judgeFrame(state, [], [up(0, 1.2)], 1.2, w)).toEqual([]);
        expect(state.held.size).toBe(0);
    });
});
