/**
 * The modifier keys every gizmo and handle shares while dragging, in one place so they cannot drift apart:
 *
 * - **Ctrl** (Cmd on a Mac): fine. The pointer moves the handle at `fineFactor` of its speed, for small adjustments.
 *   Held as a Move drag BEGINS, where the host duplicates (Studio), it is the duplicate instead: see `FineGate`.
 * - **Alt**: snap, to the steps in `snapSteps` (gizmoDrag.ts).
 * - **Shift**: each handle's own variant: grow both sides of a box or a collision shape about its centre, drag a
 *   river point up and down.
 *
 * All are read off each event, so they can be pressed and let go mid-drag.
 */

type Keys = { ctrlKey: boolean; metaKey: boolean; altKey: boolean };

/** Ctrl (or Cmd) held: the fine drag. */
export function isFine(e: Keys): boolean {
    return e.ctrlKey || e.metaKey;
}

/** Ctrl (or Cmd) held as a Move drag begins: duplicate the selection and move the copies (where the host does). */
export function isDuplicate(e: Keys): boolean {
    return e.ctrlKey || e.metaKey;
}

/**
 * Whether a drag is fine, given that the Ctrl which started a duplicating drag is the duplicate and not a fine drag.
 * That Ctrl slows nothing until it has been let go; pressed again during the drag, it is fine as ever.
 */
export class FineGate {
    private _heldOver: boolean;

    /** `duplicating`: the drag began with Ctrl held as its duplicate. */
    constructor(duplicating: boolean) {
        this._heldOver = duplicating;
    }

    fine(e: Keys): boolean {
        const held = isFine(e);
        if (!held) this._heldOver = false;
        return held && !this._heldOver;
    }
}

/** Alt held: snap to the steps. */
export function isSnap(e: Keys): boolean {
    return e.altKey;
}

/** How much of the pointer's motion a fine drag uses. */
export const FINE_FACTOR = 0.1;

/** The fraction a fine drag uses; Studio overwrites it from Options (setGizmoFineFactor), as it does the snap steps. */
export const fineDrag = { factor: FINE_FACTOR };
export function setGizmoFineFactor(factor: number): void {
    if (Number.isFinite(factor) && factor > 0 && factor <= 1) fineDrag.factor = factor;
}

/**
 * A drag's own cursor: where the pointer would be had a fine drag moved it at `fineDrag.factor` of its speed. Fed the
 * pointer's movement, it runs at full speed until Ctrl is held and at the fraction while it is, and switching mid-drag
 * never jumps (it only ever adds the next movement).
 *
 * Feed it the movement (`movementX/Y`, which a locked pointer has too) through `move`, or absolute positions through
 * `moveTo`, which takes the step from the last position it saw.
 */
export class FineCursor {
    x: number;
    y: number;
    private _lastX: number;
    private _lastY: number;

    constructor(x: number, y: number) {
        this.x = this._lastX = x;
        this.y = this._lastY = y;
    }

    /** Advance by a pointer movement; `fine` scales it. */
    move(dx: number, dy: number, fine: boolean): { x: number; y: number } {
        const k = fine ? fineDrag.factor : 1;
        this.x += dx * k;
        this.y += dy * k;
        return { x: this.x, y: this.y };
    }

    /** Advance to where the pointer now is (client coordinates), by the step since the last call. */
    moveTo(clientX: number, clientY: number, fine: boolean): { x: number; y: number } {
        const out = this.move(clientX - this._lastX, clientY - this._lastY, fine);
        this._lastX = clientX;
        this._lastY = clientY;
        return out;
    }
}

/** How long after a drag Alt stays held off the browser: letting go of it after the mouse button still counts. */
const ALT_GUARD_MS = 400;
let dragsRunning = 0;
let altGuardUntil = 0;
let altGuardInstalled = false;

/**
 * Keep Alt from reaching the browser while a drag runs and for a moment after it: on Windows, Chrome moves the keyboard
 * to its own menu when Alt is pressed and let go alone, which would take the next keys away from Studio. Call when a
 * drag starts, and `endAltGuard` once when it ends.
 */
export function beginAltGuard(): void {
    dragsRunning++;
    if (altGuardInstalled || typeof window === 'undefined') return;
    altGuardInstalled = true;
    const hold = (e: KeyboardEvent) => {
        if (e.key === 'Alt' && (dragsRunning > 0 || performance.now() < altGuardUntil)) e.preventDefault();
    };
    window.addEventListener('keydown', hold, true);
    window.addEventListener('keyup', hold, true);
}

/** The drag `beginAltGuard` was called for has ended. */
export function endAltGuard(): void {
    if (dragsRunning > 0) dragsRunning--;
    altGuardUntil = performance.now() + ALT_GUARD_MS;
}
