import { describe, it, expect } from 'vitest';
import { clickSelection, isAdditive, pressSelection } from '../src/timeline/timelineNavigation';

// The selection rule every timeline in Studio and the Creator shares: a click picks one item, Ctrl (Cmd on a Mac) +
// click adds it or takes it out, and a press on a picked item keeps the whole selection so it can be dragged together.

describe('the timeline selection rule', () => {
    it('reads Ctrl, or Cmd on a Mac, as adding', () => {
        expect(isAdditive({ ctrlKey: true, metaKey: false })).toBe(true);
        expect(isAdditive({ ctrlKey: false, metaKey: true })).toBe(true);
        expect(isAdditive({ ctrlKey: false, metaKey: false })).toBe(false);
    });

    it('picks one item on a click, whatever was picked', () => {
        expect(clickSelection(['a', 'b'], 'c', false)).toEqual(['c']);
        expect(clickSelection(['a', 'b'], 'a', false)).toEqual(['a']);
        expect(clickSelection([], 'a', false)).toEqual(['a']);
    });

    it('adds an item with Ctrl + click, or takes it out when it was in', () => {
        expect(clickSelection(['a'], 'b', true)).toEqual(['a', 'b']);
        expect(clickSelection(['a', 'b'], 'a', true)).toEqual(['b']);
        expect(clickSelection(['a'], 'a', true)).toEqual([]);
        expect(clickSelection([], 'a', true)).toEqual(['a']);
    });

    it('keeps the whole selection on a press of a picked item, to drag it together', () => {
        const picked = ['a', 'b', 'c'];
        const kept = pressSelection(picked, 'b', false);
        expect(kept).toEqual(['a', 'b', 'c']);
        // A copy: the caller may keep it while the old one changes.
        expect(kept).not.toBe(picked);
    });

    it('picks an unpicked item alone on a press, or adds it with Ctrl', () => {
        expect(pressSelection(['a', 'b'], 'c', false)).toEqual(['c']);
        expect(pressSelection(['a', 'b'], 'c', true)).toEqual(['a', 'b', 'c']);
        // Ctrl on a picked one takes it out, as a click does.
        expect(pressSelection(['a', 'b'], 'a', true)).toEqual(['b']);
    });

    it('tells items apart by the comparison it is given', () => {
        type Key = { track: string; index: number };
        const same = (x: Key, y: Key) => x.track === y.track && x.index === y.index;
        const picked: Key[] = [{ track: 't', index: 0 }, { track: 't', index: 2 }];
        // An equal item, not the same object, counts as picked.
        expect(pressSelection(picked, { track: 't', index: 2 }, false, same)).toEqual(picked);
        expect(clickSelection(picked, { track: 't', index: 0 }, true, same)).toEqual([{ track: 't', index: 2 }]);
        expect(clickSelection(picked, { track: 'u', index: 0 }, true, same)).toHaveLength(3);
        // Without the comparison, objects are told apart by identity.
        expect(pressSelection(picked, { track: 't', index: 2 }, false)).toEqual([{ track: 't', index: 2 }]);
    });
});
