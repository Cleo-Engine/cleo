import { describe, expect, it } from 'vitest';
import { FineCursor, FineGate, fineDrag, isDuplicate, isFine, isSnap, setGizmoFineFactor } from '../src/gizmo/gizmoKeys';

// The keys every gizmo shares while dragging: Ctrl (or Cmd) the fine drag, Alt the snap.

const keys = (k: Partial<{ ctrlKey: boolean; metaKey: boolean; altKey: boolean }>) =>
    ({ ctrlKey: false, metaKey: false, altKey: false, ...k });

describe('gizmo keys', () => {
    it('reads Ctrl or Cmd as fine and Alt as snap', () => {
        expect(isFine(keys({ ctrlKey: true }))).toBe(true);
        expect(isFine(keys({ metaKey: true }))).toBe(true);
        expect(isFine(keys({ altKey: true }))).toBe(false);
        expect(isSnap(keys({ altKey: true }))).toBe(true);
        expect(isSnap(keys({ ctrlKey: true }))).toBe(false);
    });

    it('reads Ctrl or Cmd as a Move begins as the duplicate, never Shift', () => {
        expect(isDuplicate(keys({ ctrlKey: true }))).toBe(true);
        expect(isDuplicate(keys({ metaKey: true }))).toBe(true);
        expect(isDuplicate({ ...keys({}), shiftKey: true } as any)).toBe(false);
    });

    it('does not slow a duplicating drag by the Ctrl it began with, until that Ctrl is let go', () => {
        const gate = new FineGate(true);
        expect(gate.fine(keys({ ctrlKey: true }))).toBe(false);
        expect(gate.fine(keys({ ctrlKey: true }))).toBe(false);
        expect(gate.fine(keys({}))).toBe(false);
        // Pressed again mid-drag: fine, as on any drag.
        expect(gate.fine(keys({ ctrlKey: true }))).toBe(true);
        expect(gate.fine(keys({}))).toBe(false);
    });

    it('slows any other drag while Ctrl is held, from its first move', () => {
        const gate = new FineGate(false);
        expect(gate.fine(keys({ ctrlKey: true }))).toBe(true);
        expect(gate.fine(keys({ metaKey: true }))).toBe(true);
        expect(gate.fine(keys({}))).toBe(false);
    });

    it('moves the fine cursor at a fraction of the pointer, and never jumps when Ctrl comes or goes', () => {
        setGizmoFineFactor(0.1);
        const c = new FineCursor(100, 50);
        expect(c.move(20, 10, false)).toEqual({ x: 120, y: 60 });
        expect(c.move(20, 10, true)).toEqual({ x: 122, y: 61 });
        expect(c.move(-10, 0, false)).toEqual({ x: 112, y: 61 });
    });

    it('follows absolute positions by their steps', () => {
        setGizmoFineFactor(0.5);
        const c = new FineCursor(10, 10);
        expect(c.moveTo(30, 10, false)).toEqual({ x: 30, y: 10 });
        expect(c.moveTo(50, 30, true)).toEqual({ x: 40, y: 20 });
        setGizmoFineFactor(0.1);
    });

    it('keeps the fine factor in (0, 1]', () => {
        setGizmoFineFactor(0.2);
        setGizmoFineFactor(0);
        setGizmoFineFactor(5);
        setGizmoFineFactor(Number.NaN);
        expect(fineDrag.factor).toBe(0.2);
        setGizmoFineFactor(0.1);
    });
});
