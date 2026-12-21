import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { InputSystem } from '../src/input/inputSystem';
import { Input } from '../src/input/inputApi';
import { CleoEngine } from '../src/core/engine';

// A menu opens with Input.releaseMouse(). Its backdrop does not catch clicks, so a click on it reaches the canvas,
// and with click-to-lock on (Play, a published application) that click used to hide the cursor again under the open
// menu. The release now holds the cursor free until the application takes it back: capture, resume, or a map
// re-enabled.

type Listener = (event: any) => void;

function fakeBrowser() {
    const listeners = new Map<string, Listener[]>();
    const on = (target: string) => (type: string, fn: Listener) => {
        const key = `${target}:${type}`;
        listeners.set(key, [...(listeners.get(key) ?? []), fn]);
    };
    const fire = (target: string, type: string, event: any = {}) => { for (const fn of listeners.get(`${target}:${type}`) ?? []) fn(event); };
    const canvas: any = { addEventListener: on('canvas'), requestPointerLock: vi.fn(), getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), style: {} };
    const document: any = {
        addEventListener: on('document'), pointerLockElement: null, fullscreenElement: null, activeElement: null,
        exitPointerLock: vi.fn(() => { document.pointerLockElement = null; fire('document', 'pointerlockchange'); }),
    };
    vi.stubGlobal('window', { addEventListener: on('window') });
    vi.stubGlobal('document', document);
    vi.stubGlobal('navigator', {});
    return {
        canvas,
        click() { fire('canvas', 'mousedown', { button: 0, clientX: 10, clientY: 10, preventDefault: vi.fn() }); fire('window', 'mouseup', { button: 0 }); },
    };
}

describe('a released cursor stays released', () => {
    let browser: ReturnType<typeof fakeBrowser>;
    const input = () => InputSystem.instance;

    beforeEach(() => {
        browser = fakeBrowser();
        InputSystem.initialize(browser.canvas);
        input().pointerLockOnClick = true;
    });
    afterEach(() => { input().dispose(); vi.unstubAllGlobals(); });

    it('a click takes the cursor while nothing holds it', () => {
        browser.click();
        expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    });

    it('after Input.releaseMouse a click does not take it, and Input.captureMouse ends the hold', () => {
        Input.releaseMouse();
        expect(input().isCursorHeld).toBe(true);
        browser.click();
        expect(browser.canvas.requestPointerLock).not.toHaveBeenCalled();

        Input.captureMouse();
        expect(input().isCursorHeld).toBe(false);
        expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(1);
        browser.click();
        expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(2);
    });

    it('re-enabling a map ends the hold (a menu that does not pause, closing)', () => {
        Input.disableMap('Gameplay');
        Input.releaseMouse();
        browser.click();
        expect(browser.canvas.requestPointerLock).not.toHaveBeenCalled();
        Input.enableMap('Gameplay');
        browser.click();
        expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    });

    it('resuming a paused game ends the hold', () => {
        const engine = new CleoEngine({ headless: true });
        try {
            engine.isPaused = true;
            Input.releaseMouse();
            engine.isPaused = false;
            expect(input().isCursorHeld).toBe(false);
            browser.click();
            expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(1);
        } finally { engine.shutdown(); }
    });

    it('the host letting the cursor go (Escape in a published application) does not hold it', () => {
        input().releasePointerLock();
        expect(input().isCursorHeld).toBe(false);
        browser.click();
        expect(browser.canvas.requestPointerLock).toHaveBeenCalledTimes(1);
    });

    it('a state reset ends the hold (a scene switch, Play stopping)', () => {
        Input.releaseMouse();
        input().resetState();
        expect(input().isCursorHeld).toBe(false);
    });
});
