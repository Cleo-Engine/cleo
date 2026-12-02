import { describe, it, expect, afterEach, vi } from 'vitest';
import { DeviceSampler, hasTouchScreen } from '../src/input/deviceSampler';
import type { VirtualControl } from '../src/input/actionMap';

// What a finger on the canvas has to get right before an on-screen control can work on a real phone:
//   * the browser must not take the touch for a pan or a zoom, or it cancels the pointer mid-push;
//   * a tap must not also arrive as an emulated left click, or every on-screen button fires the mouse's action too;
//   * a touch is hit-tested in the space the controls are drawn in, the canvas's, wherever the canvas sits.

type Listener = (event: any) => void;

/** A canvas at (10, 20), 200 x 100, inside a page with a window and document just big enough for the sampler. */
function fakeBrowser() {
    const listeners = new Map<string, Listener[]>();
    const on = (target: string) => (type: string, fn: Listener) => {
        const key = `${target}:${type}`;
        listeners.set(key, [...(listeners.get(key) ?? []), fn]);
    };
    const fire = (target: string, type: string, event: any) => { for (const fn of listeners.get(`${target}:${type}`) ?? []) fn(event); };
    const canvas: any = {
        addEventListener: on('canvas'),
        getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }),
        style: { touchAction: 'pan-y' },
    };
    const document: any = { addEventListener: on('document'), activeElement: null };
    vi.stubGlobal('window', { addEventListener: on('window') });
    vi.stubGlobal('document', document);
    const sampler = new DeviceSampler();
    sampler.initialize(canvas);
    /** A pointer event at page (`x`, `y`): canvas events go to the canvas, the rest to the window, as the browser does. */
    const pointer = (type: string, x: number, y: number, pointerType = 'touch', id = 1) => {
        const event = { pointerId: id, pointerType, clientX: x, clientY: y, preventDefault: vi.fn() };
        fire(type === 'pointerdown' || type === 'pointermove' ? 'canvas' : 'window', type, event);
        return event;
    };
    const mouse = (type: string, x: number, y: number) =>
        fire(type === 'mouseup' ? 'window' : 'canvas', type, { button: 0, clientX: x, clientY: y, movementX: 0, movementY: 0, preventDefault: vi.fn() });
    return { canvas, document, sampler, pointer, mouse };
}

/** A button filling the middle of the 200 x 100 canvas: centre (100, 50), radius 30. */
const BUTTON: VirtualControl = { id: 'jump', kind: 'button', x: 0.5, y: 0.5, radius: 0.3, label: 'Jump' };

afterEach(() => { vi.unstubAllGlobals(); });

describe('touch on the canvas', () => {
    it('keeps the browser from panning or zooming the canvas, and gives its touch-action back on dispose', () => {
        const { canvas, sampler } = fakeBrowser();
        expect(canvas.style.touchAction).toBe('none');
        sampler.dispose();
        expect(canvas.style.touchAction).toBe('pan-y');
    });

    it('hit-tests a touch in canvas pixels, wherever the canvas sits on the page', () => {
        const { sampler, pointer } = fakeBrowser();
        sampler.setVirtualControls([BUTTON], 200, 100);
        // Page (128, 78) is canvas (118, 58), 20 px from the button's centre: pressed. Read as page pixels it is
        // 40 px off, and was missed.
        pointer('pointerdown', 128, 78);
        expect(sampler.sample(1 / 60).virtual.get('jump')?.pressed).toBe(true);
        pointer('pointerup', 128, 78);
        expect(sampler.sample(1 / 60).virtual.get('jump')?.pressed).toBe(false);
        // Page (90, 35) is 18 px from the centre as page pixels, but canvas (80, 15), 40 px off: not pressed.
        pointer('pointerdown', 90, 35, 'touch', 2);
        expect(sampler.sample(1 / 60).virtual.get('jump')?.pressed).toBe(false);
    });

    it('reports the touch position in canvas space', () => {
        const { sampler, pointer } = fakeBrowser();
        pointer('pointerdown', 60, 70);
        const snap = sampler.sample(1 / 60);
        expect([snap.pointer.px, snap.pointer.py]).toEqual([50, 50]);
        expect([snap.pointer.x, snap.pointer.y]).toEqual([0.25, 0.5]);
    });

    it('cancels a touch\'s pointerdown while the game owns input, so no emulated mouse follows the tap', () => {
        const { sampler, pointer, document } = fakeBrowser();
        const field = { tagName: 'INPUT', type: 'text', isContentEditable: false, blur: vi.fn() };
        document.activeElement = field;
        expect(pointer('pointerdown', 50, 50).preventDefault).not.toHaveBeenCalled();
        expect(field.blur).not.toHaveBeenCalled();
        sampler.preventDefault = true;
        expect(pointer('pointerdown', 50, 50, 'touch', 2).preventDefault).toHaveBeenCalled();
        // The emulated mousedown is what would have moved focus off a text field; with it cancelled, the touch does.
        expect(field.blur).toHaveBeenCalled();
        // The mouse's own pointer events are the mouse path's, and never cancelled here.
        expect(pointer('pointerdown', 50, 50, 'mouse', 3).preventDefault).not.toHaveBeenCalled();
    });

    it('still takes the mouse when it is a mouse', () => {
        const { sampler, mouse } = fakeBrowser();
        sampler.preventDefault = true;
        mouse('mousedown', 50, 50);
        expect(sampler.sample(1 / 60).mousePressed.has('left')).toBe(true);
    });
});

describe('hasTouchScreen', () => {
    it('is false outside a browser', () => {
        vi.stubGlobal('window', undefined);
        expect(hasTouchScreen()).toBe(false);
    });

    it('reads the device\'s touch points, or touch events where those are all there is', () => {
        vi.stubGlobal('window', {});
        vi.stubGlobal('navigator', { maxTouchPoints: 0 });
        expect(hasTouchScreen()).toBe(false);
        vi.stubGlobal('navigator', { maxTouchPoints: 5 });
        expect(hasTouchScreen()).toBe(true);
        vi.stubGlobal('navigator', {});
        vi.stubGlobal('window', { ontouchstart: null });
        expect(hasTouchScreen()).toBe(true);
    });

    /** A browser whose main pointer answers these media queries. */
    const device = (matches: string[], maxTouchPoints = 5) => {
        vi.stubGlobal('navigator', { maxTouchPoints });
        vi.stubGlobal('window', { matchMedia: (query: string) => ({ matches: matches.includes(query) }) });
    };

    it('is true on a phone or tablet: a finger for a pointer, and nothing hovering', () => {
        device(['(pointer: coarse)', '(hover: none)']);
        expect(hasTouchScreen()).toBe(true);
    });

    it('is false on a laptop or desktop that has a touch screen besides its mouse', () => {
        // Chromium on Windows reports touch points on such a machine; its main pointer is still the mouse.
        device(['(pointer: fine)', '(hover: hover)']);
        expect(hasTouchScreen()).toBe(false);
        // A coarse pointer that hovers is not a finger either.
        device(['(pointer: coarse)', '(hover: hover)']);
        expect(hasTouchScreen()).toBe(false);
    });

    it('is false on a phone-like pointer with no touch screen behind it', () => {
        device(['(pointer: coarse)', '(hover: none)'], 0);
        expect(hasTouchScreen()).toBe(false);
    });
});
