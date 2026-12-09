/**
 * The built-in calibration screen behind `Rhythm.calibrate()`: made of UI nodes at runtime (no project file), styled
 * by the project's UI theme when it has the usual styles, opened on the screen stack over a paused game. It plays a
 * click track on the audio clock and steps a CalibrationSession (audio/rhythm/calibration.ts):
 *
 *   * the audio step counts the player's taps (any key or pad button, or a touch or click anywhere), each at its own
 *     timeStamp turned into the audio-clock time heard then;
 *   * the visual step lights a flash for each click as SEEN (heard plus the visual offset) and lets the player move
 *     the offset with a slider (or the UI map's Navigate) until flash and click land together.
 *
 * Done saves both offsets to the player's preferences (`Rhythm`); Cancel (or the UI map's Cancel) leaves them be.
 * Music playing when it opened is paused and goes on after.
 */

import { CleoEngine } from "../../core/engine";
import type { Scene } from "../../core/scene/scene";
import { UIRootNode } from "../../core/scene/nodes/ui/uiRoot";
import { UIPanelNode, UIStackNode } from "../../core/scene/nodes/ui/uiContainers";
import { UITextNode } from "../../core/scene/nodes/ui/uiContent";
import { UIButtonNode, UISliderNode } from "../../core/scene/nodes/ui/uiWidgets";
import { uiStyleNames, uiThemeToken } from "../../core/scene/nodes/ui/uiTheme";
import { addTargetListener } from "../../core/events/hub";
import { AudioManager } from "../../audio/audioManager";
import { ClickScheduler } from "../../audio/rhythm/clickScheduler";
import { CalibrationSession } from "../../audio/rhythm/calibration";
import { Rhythm, type RhythmCalibrateOptions } from "../../audio/rhythm/rhythmApi";
import { InputSystem } from "../../input/inputSystem";
import type { InputEdge } from "../../input/resolveActions";
import { eventTime } from "../../input/deviceSampler";
import { Logger } from "../../core/logger";
import { pushScreen, removeScreen } from "./screens";

/** The theme styles the screen's parts take (each used only when the theme has it). */
export type CalibrationScreenStyles = NonNullable<RhythmCalibrateOptions['styles']>;

export interface RhythmCalibrationResult {
    audioOffset: number;
    visualOffset: number;
}

/** The screen's words: string-table keys (Options, Project, Text) with these as what shows without a table. */
export const CALIBRATION_TEXT = {
    title: ['rhythm.calibrate.title', 'Timing calibration'],
    audio: ['rhythm.calibrate.audio', 'Tap any key or button along with the clicks.'],
    retry: ['rhythm.calibrate.retry', 'Those taps were uneven. Once more, along with the clicks.'],
    visual: ['rhythm.calibrate.visual', 'Move the slider until the flash lands with the click.'],
    waiting: ['rhythm.calibrate.waiting', 'Waiting for the sound to start...'],
    taps: ['rhythm.calibrate.taps', 'Taps: {count} of {total}'],
    offset: ['rhythm.calibrate.offset', 'Audio offset: {audio} ms · Visual offset: {visual} ms'],
    cancel: ['rhythm.calibrate.cancel', 'Cancel'],
    skip: ['rhythm.calibrate.skip', 'Skip'],
    done: ['rhythm.calibrate.done', 'Done'],
} as const;

/** The parts of the screen a session updates. */
export interface CalibrationScreen {
    root: UIRootNode;
    body: UITextNode;
    status: UITextNode;
    flash: UIPanelNode;
    slider: UISliderNode;
    cancel: UIButtonNode;
    skip: UIButtonNode;
    done: UIButtonNode;
}

const DEFAULT_STYLES: Required<CalibrationScreenStyles> = { panel: 'Panel', title: 'Title', text: 'Text', button: 'Button' };

function text(name: string, [key, fallback]: readonly [string, string], size: number, style: string | null): UITextNode {
    const t = new UITextNode(name);
    t.text = fallback;
    t.textKey = key;
    t.fontSize = size;
    t.wrap = true;
    t.align = 'center';
    if (style) t.style = style;
    return t;
}

function button(name: string, [, label]: readonly [string, string], style: string | null): UIButtonNode {
    const b = new UIButtonNode(name);
    b.label = label;
    b.setRect(0, 0, 140, 44);
    if (style) b.style = style;
    return b;
}

/** Build the screen's node tree (not yet in a scene): a dimmed backdrop and a centred panel. */
export function buildCalibrationScreen(styles: CalibrationScreenStyles = {}): CalibrationScreen {
    const names = new Set(uiStyleNames());
    const pick = (key: keyof CalibrationScreenStyles): string | null => {
        const name = styles[key] ?? DEFAULT_STYLES[key];
        return name && names.has(name) ? name : null;
    };
    const root = new UIRootNode('Rhythm Calibration', 'screen');
    root.visible = false;
    root.pausesGame = true;
    root.closeOnCancel = true;
    root.initialFocus = 'Done';

    const backdrop = new UIPanelNode('Backdrop');
    backdrop.stretch();
    backdrop.tint = [0, 0, 0, 0.6];

    const panel = new UIPanelNode('Panel');
    panel.setAnchor(0.5, 0.5);
    panel.setRect(-270, -200, 540, 400);
    panel.borderRadius = 12;
    const panelStyle = pick('panel');
    if (panelStyle) panel.style = panelStyle;
    else panel.tint = [0.1, 0.1, 0.13, 0.96];

    const column = new UIStackNode('Items', 'column');
    column.stretch(28, 24, 28, 24);
    column.gap = 14;
    column.align = 'stretch';

    const title = text('Title', CALIBRATION_TEXT.title, 28, pick('title'));
    title.setRect(0, 0, 484, 40);
    const body = text('Body', CALIBRATION_TEXT.audio, 18, pick('text'));
    body.setRect(0, 0, 484, 52);

    const flash = new UIPanelNode('Flash');
    flash.setRect(0, 0, 84, 84);
    flash.borderRadius = 42;
    flash.alignSelf = 'center';
    const accent = uiThemeToken('accent');
    flash.tint = Array.isArray(accent) && accent.length >= 3
        ? [accent[0], accent[1], accent[2], 1] as [number, number, number, number]
        : [0.62, 0.48, 1, 1];
    flash.opacity = 0.15;

    const status = text('Status', CALIBRATION_TEXT.taps, 16, pick('text'));
    status.setRect(0, 0, 484, 28);

    const slider = new UISliderNode('Visual Offset');
    slider.min = -200;
    slider.max = 300;
    slider.step = 1;
    slider.setRect(0, 0, 484, 28);
    slider.visible = false;

    const row = new UIStackNode('Buttons', 'row');
    row.setRect(0, 0, 484, 44);
    row.gap = 12;
    row.justify = 'end';
    const buttonStyle = pick('button');
    const cancel = button('Cancel', CALIBRATION_TEXT.cancel, buttonStyle);
    const skip = button('Skip', CALIBRATION_TEXT.skip, buttonStyle);
    const done = button('Done', CALIBRATION_TEXT.done, buttonStyle);
    done.disabled = true;
    row.addChild(cancel);
    row.addChild(skip);
    row.addChild(done);

    for (const n of [title, body, flash, status, slider, row]) column.addChild(n);
    panel.addChild(column);
    root.addChild(backdrop);
    root.addChild(panel);
    return { root, body, status, flash, slider, cancel, skip, done };
}

/** A key, pad button or on-screen button going down counts as a tap; the mouse is heard on the page instead. */
function isTapEdge(edge: InputEdge): boolean {
    if (!edge.down) return false;
    const s = edge.source;
    if (s.device === 'key') return s.code !== 'Escape' && s.code !== 'Backspace' && s.code !== 'Tab';
    if (s.device === 'gamepad') return s.button !== 'b' && s.button !== 'start' && s.button !== 'select';
    return s.device === 'virtual';
}

let running: Promise<RhythmCalibrationResult | null> | null = null;

/**
 * Open the calibration screen in the scene playing now. Resolves with the offsets saved (ms) when the player presses
 * Done, or null when they cancel (or there is no scene or audio to calibrate with). One at a time: asking again while
 * one is open returns the same promise.
 */
export function startRhythmCalibration(options: RhythmCalibrateOptions = {}): Promise<RhythmCalibrationResult | null> {
    if (running) return running;
    const scene = CleoEngine.instance?.scene ?? null;
    const am = AudioManager.Instance;
    const ctx = am.hasWebAudio ? (am.musicHost().ctx() as AudioContext | null) : null;
    if (!scene) { Logger.warn('Rhythm.calibrate: no scene is playing', 'Audio'); return Promise.resolve(null); }
    if (!ctx) { Logger.warn('Rhythm.calibrate: no Web Audio to calibrate with', 'Audio'); return Promise.resolve(null); }
    running = new Promise<RhythmCalibrationResult | null>(resolve => runCalibration(scene, ctx, options, result => {
        running = null;
        resolve(result);
    }));
    return running;
}

function runCalibration(scene: Scene, ctx: AudioContext, options: RhythmCalibrateOptions, finish: (r: RhythmCalibrationResult | null) => void): void {
    const am = AudioManager.Instance;
    const clock = am.clock;
    const screen = buildCalibrationScreen(options.styles);
    const { root, body, status, flash, slider, done, skip, cancel } = screen;
    // Ctx-time of the first click: a moment from now, so the first ones are not lost while the screen opens.
    const session = new CalibrationSession(ctx.currentTime + 0.6, {
        ...options,
        audioOffset: options.audioOffset ?? Rhythm.audioOffset,
        visualOffset: options.visualOffset ?? Rhythm.visualOffset,
    });
    slider.value = session.visualOffset;

    // Music playing now holds while the clicks play.
    const paused = [...scene.musics].filter(m => m.isPlaying && !m.isPaused);
    for (const m of paused) m.pause();

    const clicks = new ClickScheduler({ ctx: () => ctx, output: () => am.mixer.inputFor('sfx') });
    const offs: (() => void)[] = [];
    let closed = false;

    const close = (result: RhythmCalibrationResult | null) => {
        if (closed) return;
        closed = true;
        for (const off of offs.splice(0)) off();
        clicks.stopAll();
        if (result) { Rhythm.audioOffset = result.audioOffset; Rhythm.visualOffset = result.visualOffset; }
        removeScreen(root);
        if (root.scene) root.remove({ immediate: true });
        for (const m of paused) m.resume();
        finish(result);
    };

    const showStep = () => {
        const step = session.step;
        if (step === 'done') { done.disabled = false; skip.visible = false; }
        slider.visible = step === 'visual' || step === 'done';
        const [key, fallback] = step === 'audio'
            ? (session.retries > 0 ? CALIBRATION_TEXT.retry : CALIBRATION_TEXT.audio)
            : CALIBRATION_TEXT.visual;
        body.textKey = key;
        body.text = fallback;
        if (step !== 'audio') done.disabled = false;
    };
    const showStatus = () => {
        if (session.step === 'audio') {
            status.textKey = CALIBRATION_TEXT.taps[0];
            status.text = CALIBRATION_TEXT.taps[1];
            status.textParams = { count: session.tapCount, total: session.tapsWanted };
        } else {
            status.textKey = CALIBRATION_TEXT.offset[0];
            status.text = CALIBRATION_TEXT.offset[1];
            status.textParams = { audio: session.result.audioOffset, visual: session.result.visualOffset };
        }
    };

    const tap = (perfMs: number) => {
        if (closed || session.step !== 'audio') return;
        if (session.tap(clock.ctxAtPerf(perfMs))) showStep();
        else if (session.tapCount === 0) showStep();      // a retry starts over
        showStatus();
    };

    scene.root.addChild(root);
    if (!pushScreen(root, { pausesGame: true, blocksGameInput: true, closeOnCancel: true, initialFocus: 'Done' })) {
        if (root.scene) root.remove({ immediate: true });
        for (const m of paused) m.resume();
        finish(null);
        return;
    }

    offs.push(addTargetListener(done, 'ui:Pressed', () => { if (session.step !== 'audio') close(session.result); }));
    offs.push(addTargetListener(cancel, 'ui:Pressed', () => close(null)));
    offs.push(addTargetListener(skip, 'ui:Pressed', () => { session.next(); showStep(); showStatus(); }));
    offs.push(addTargetListener(slider, 'ui:ValueChanged', (_w: unknown, value: unknown) => {
        session.visualOffset = Number(value) || 0;
        showStatus();
    }));
    // The screen closed some other way (Cancel, a script): nothing saved.
    offs.push(addTargetListener(root, 'ui:ScreenClosed', () => close(null)));
    // A touch or click anywhere on the page is a tap too, at its own time (the UI sits over the game's canvas).
    if (typeof document !== 'undefined') {
        const onPointer = (e: PointerEvent) => {
            const target = e.target as HTMLElement | null;
            if (target && typeof target.closest === 'function' && target.closest('button, [role="button"], [role="slider"], input')) return;
            tap(eventTime(e));
        };
        document.addEventListener('pointerdown', onPointer, true);
        offs.push(() => document.removeEventListener('pointerdown', onPointer, true));
    }

    // Each frame (late, so it runs under the pause the screen sets): the click track, the taps, the flash.
    offs.push(scene.addLateUpdate(() => {
        if (closed) return;
        if (!root.scene) { close(null); return; }
        clock.sync();
        const now = ctx.currentTime;
        if (ctx.state !== 'running') {
            body.textKey = CALIBRATION_TEXT.waiting[0];
            body.text = CALIBRATION_TEXT.waiting[1];
            return;
        }
        for (const k of session.clicksBetween(now, now + 0.3))
            clicks.schedule(`cal.${k}`, session.clickAt(k), { accent: session.accented(k), volume: 0.9 });
        clicks.update(now);
        for (const edge of InputSystem.instance.edgesThisFrame) if (isTapEdge(edge)) tap(edge.time);
        flash.opacity = session.flashOn(clock.heardNow()) ? 1 : 0.15;
    }));

    showStep();
    showStatus();
}
