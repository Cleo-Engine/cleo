/**
 * The input facade a user script reaches for: `import { Input } from 'cleo'`.
 *
 * Same shape and same reason as `App` in core/app.ts — a script author should write `Input.pressed(...)`,
 * not `InputSystem.instance.pressed(...)`, and should never have to think about a singleton.
 *
 * Everything here is addressed by ACTION NAME rather than by key code, which is the point of the whole
 * subsystem: `Input.vector('Move')` is the same line of script whether the player is on WASD, a
 * thumbstick or an on-screen joystick, and it keeps working after they rebind it. Actions are authored
 * in Studio's Input panel; the names below come from the shipped default map.
 *
 * A name may be bare (`'Jump'` — the first enabled map that defines it wins) or qualified
 * (`'Gameplay/Jump'`). An unknown name reads as idle rather than throwing.
 */

import { InputSystem, bindingFamily as bindingFamilyOf } from "./inputSystem";
import type { ActionListener, Unsubscribe } from "./inputSystem";
import type { ActionState } from "./actionMap";
import type { BindingSlot } from "./inputSystem";
import type { InputPress } from "./resolveActions";
import type { BindingSource, DeviceKind } from "./inputSources";
import { sourceLabel } from "./inputSources";
import { featureFactory } from "../core/features/registry";
import { mouse } from "./mouseApi";
import { hasTouchScreen } from "./deviceSampler";

export const Input = {
    /**
     * A 2D action's value, `[x, y]` with Y positive UP. Composite key bindings and analog sticks both
     * arrive here already normalized and deadzoned, so a script never does that arithmetic itself.
     */
    vector(action: string): [number, number] {
        return InputSystem.instance.vector(action);
    },

    /** A 1D action's value: -1..1 for an axis, 0..1 for a button (analog on a trigger). */
    value(action: string): number {
        return InputSystem.instance.value(action);
    },

    /** True every frame the action is held — poll this in `onUpdate` for continuous movement. */
    pressed(action: string): boolean {
        return InputSystem.instance.pressed(action);
    },

    /**
     * True on EXACTLY the frame the press began, and never again while it is held. This is what
     * `registerKeyPress` used to do, minus the single global callback slot and the unregister.
     */
    started(action: string): boolean {
        return InputSystem.instance.started(action);
    },

    /** True on exactly the frame the press ended — including when its map was disabled mid-hold. */
    released(action: string): boolean {
        return InputSystem.instance.released(action);
    },

    /** Seconds the action has been held, or 0. Reset on release. */
    heldSeconds(action: string): number {
        return InputSystem.instance.heldSeconds(action);
    },

    /**
     * The action's presses (`down: true`) and releases this frame, each with the `time` the device reported it
     * (ms on the `performance.now()` clock), in time order. Empty on most frames; several when the player is quick
     * or two of its keys go down together. Judge timing by these rather than by the frame: a frame is 16 ms or
     * more, a press's own time is exact. Only keys, mouse buttons, pad buttons and on-screen buttons report them.
     */
    presses(action: string): readonly InputPress[] {
        return InputSystem.instance.presses(action);
    },

    /** `idle` | `started` | `performed` | `canceled`. The same value a node's `onAction` receives. */
    phase(action: string): ActionState['phase'] {
        return InputSystem.instance.state(action).phase;
    },

    /** Everything about the action this frame. Read-only — mutating it does not change anything. */
    state(action: string): Readonly<ActionState> {
        return InputSystem.instance.state(action);
    },

    /**
     * Which device produced the value this frame, or null while idle. For swapping on-screen prompts
     * between key names and pad glyphs without asking the player what they are holding.
     */
    device(action: string): DeviceKind | null {
        return InputSystem.instance.device(action);
    },

    /**
     * Run `listener` whenever the action changes phase. `action` may be a bare name, `Map/Action`, or
     * `'*'` for every action. Returns a function that cancels the subscription.
     *
     * A node script usually wants the `onAction` handler instead — it is unsubscribed automatically when
     * the node despawns. This is for code that outlives a node.
     */
    onAction(action: string, listener: ActionListener): Unsubscribe {
        return InputSystem.instance.onAction(action, listener);
    },

    /** Turn an action map on. Maps are the contexts an application switches between (Gameplay, UI, ...). */
    enableMap(name: string): void {
        InputSystem.instance.enableMap(name);
    },

    /**
     * Turn an action map off. Anything held in it gets one frame of `released`/`canceled` first, so
     * opening a menu while the player is holding W does not leave the character walking.
     */
    disableMap(name: string): void {
        InputSystem.instance.disableMap(name);
    },

    isMapEnabled(name: string): boolean {
        return InputSystem.instance.isMapEnabled(name);
    },

    /** Every map that is live right now, in priority order. */
    get enabledMaps(): string[] {
        return InputSystem.instance.enabledMaps;
    },

    /**
     * Hide the cursor and switch mouse bindings to relative motion. Browsers only grant this inside a
     * user gesture (a click or a keypress in the same event), so call it from an action handler.
     */
    captureMouse(): void {
        InputSystem.instance.requestPointerLock();
    },

    /**
     * Give the cursor back, and keep it: until the application calls {@link captureMouse}, resumes from a pause or
     * enables a map again, a click on the application does not take it back. That is what a menu wants — a click on
     * its backdrop must not hide the cursor under it.
     */
    releaseMouse(): void {
        InputSystem.instance.holdCursorFree();
    },

    get isMouseCaptured(): boolean {
        return InputSystem.instance.isPointerLocked;
    },

    /**
     * Whether this device is played by touch: a phone or tablet, the only devices the on-screen controls are drawn
     * on (once the application reads an action one of them drives). A laptop with a touch screen answers false. For a
     * prompt shown before the player has touched anything (a title screen's); after that, `device(action)` says
     * what they are actually using (`'virtual'` for an on-screen control).
     */
    get hasTouchScreen(): boolean {
        return hasTouchScreen();
    },

    /**
     * The mouse as a cursor — position, button edges, wheel, what is under it and where it lands in the
     * world. Not bound to actions: see `mouseApi.ts`.
     */
    mouse,

    /** The input map in force — action names, bindings, on-screen controls. Change a binding with `rebind`. */
    get map() {
        return InputSystem.instance.map;
    },

    /**
     * The source bound to `action` (one composite `part`, one `device` family, the `slot`-th): what a controls menu
     * shows. Null when nothing is bound there.
     */
    binding(action: string, which?: BindingSlot): BindingSource | null {
        return InputSystem.instance.bindingFor(action, which);
    },

    /**
     * How the binding `binding()` finds reads, `Space` or `A`, in the player's language when the application's strings
     * name it (`input.key.Space`); empty when nothing is bound there.
     */
    bindingLabel(action: string, which?: BindingSlot): string {
        const source = InputSystem.instance.bindingFor(action, which);
        if (!source) return '';
        // The application's strings are the UI feature's: asked of it, so the runtime engine does not carry it.
        const named = featureFactory<(source: BindingSource) => string>('inputLabel');
        return named ? named(source) : sourceLabel(source);
    },

    /**
     * Bind `source` to `action` in place of its binding of the same device family (or the one `which` picks):
     * a controls menu's rebind. A UI Key Capture does this for the player. Lasts until `resetBindings()` or the next
     * play session; save `Input.map` to keep it. False when there is no such action.
     */
    rebind(action: string, source: BindingSource, which?: BindingSlot): boolean {
        return InputSystem.instance.rebind(action, source, which);
    },

    /** Undo every rebind: the map as authored. */
    resetBindings(): void {
        InputSystem.instance.resetBindings();
    },

    /**
     * Wait for the next key, button or stick the player presses and resolve with it (null if `cancelCapture` came
     * first). No action fires meanwhile, so the key pressed to rebind Jump does not also jump.
     */
    captureNext(device?: 'keyboard' | 'gamepad'): Promise<BindingSource | null> {
        return InputSystem.instance.beginRebind(device ? (s => bindingFamilyOf(s) === device) : (s => bindingFamilyOf(s) !== 'other'));
    },

    /** Stop a `captureNext` waiting: it resolves with null. */
    cancelCapture(): void {
        InputSystem.instance.cancelRebind();
    },
} as const;
