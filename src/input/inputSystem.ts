/**
 * The input system's front door: owns the action map, the two samplers and the per-frame resolve, and
 * answers everything a script, Studio or the engine loop asks about input.
 *
 * A singleton like `InputManager` was, and for the same reason — an application has one keyboard — but with the
 * five jobs that used to be fused inside it now delegated: DOM binding to `DeviceSampler`, pad polling
 * to `GamepadSampler`, and all the actual semantics to the pure `resolveFrame`. What is left here is
 * only wiring and the two things that genuinely need to be process-wide: which maps are live, and who
 * is listening.
 *
 * Maps come from two places and the split matters:
 *   * `setMap` installs the PROJECT's map. It is serialized and shipped with the application.
 *   * `setOverlayMaps` installs HOST maps — Studio's viewport camera controls. They are never
 *     serialized, which is structural rather than a convention: they live in a different field, so
 *     there is no path by which a Studio binding could end up in a published build.
 */

import {
    DEFAULT_INPUT_MAP, IDLE_STATE, cloneInputMap, idleState, parseInputMap,
} from "./actionMap";
import type { ActionState, CompositePart, InputAction, InputActionMap, InputBinding, InputMap } from "./actionMap";
import { GAMEPAD_AXES, GAMEPAD_BUTTONS, sourceKey } from "./inputSources";
import type { BindingSource, DeviceKind, MouseButton } from "./inputSources";
import { DeviceSampler } from "./deviceSampler";
import { GamepadSampler } from "./gamepadSampler";
import { createResolveState, resolveFrame, sourceHeld } from "./resolveActions";
// eventBus is a dependency-free leaf, so importing it here closes no cycle.
import { authoring, engineEventBus } from "../core/eventBus";
import type { ActionChange, DeviceSnapshot, InputEdge, InputPress, ResolveState } from "./resolveActions";
import type { VirtualReading } from "./virtualControls";

const NO_PRESSES: ReadonlyMap<string, readonly InputPress[]> = new Map();
const EMPTY_PRESSES: readonly InputPress[] = [];
const EMPTY_EDGES: readonly InputEdge[] = [];

/** Called when an action changes phase. Returns nothing; throwing is the caller's problem to guard. */
export type ActionListener = (state: ActionState, action: string, map: string) => void;

/** Cancels a subscription. Returned by `onAction` so a caller never has to keep the function around. */
export type Unsubscribe = () => void;

/**
 * Which of an action's bindings a rebind or a binding label means: those of one composite part (`up`, `left`...;
 * absent: the bindings without one, or every binding of an action that has no parts), of one device family
 * (`keyboard` takes keys and mouse buttons, `gamepad` a pad's buttons and sticks; absent: any), and the `slot`-th of
 * those (0, the first).
 */
export interface BindingSlot {
    part?: CompositePart;
    device?: 'keyboard' | 'gamepad';
    slot?: number;
}

/** The family a source is rebound within: a keyboard key never replaces a pad's button. */
export function bindingFamily(source: BindingSource): 'keyboard' | 'gamepad' | 'other' {
    switch (source.device) {
        case 'key': case 'mouse': return 'keyboard';
        case 'gamepad': case 'gamepadAxis': return 'gamepad';
        default: return 'other';
    }
}

/** What a rebind capture accepts. Return false to keep listening — how a device filter is expressed. */
export type RebindFilter = (source: BindingSource) => boolean;

export class InputSystem {
    private static _instance: InputSystem | null = null;

    private readonly _device = new DeviceSampler();
    private readonly _gamepads = new GamepadSampler();

    private _map: InputMap = cloneInputMap(DEFAULT_INPUT_MAP);
    private _overlays: InputActionMap[] = [];
    private _enabled = new Set<string>();
    /**
     * While true nothing reaches the application: no action fires and no key reads as down, though the devices are
     * still drained every frame. A movie render sets it: its application is filmed, not played, and a key pressed
     * meanwhile (an Escape that would stop the cinematic) must not land in the film.
     */
    public muted = false;
    private static readonly _NO_MAPS: ReadonlySet<string> = new Set<string>();
    private _resolveState: ResolveState = createResolveState();
    private _states = new Map<string, ActionState>();
    private _changed: ActionChange[] = [];
    private _presses: ReadonlyMap<string, readonly InputPress[]> = NO_PRESSES;
    private _edges: readonly InputEdge[] = EMPTY_EDGES;
    private _frameTime = 0;

    /** Subscribers keyed by bare or qualified action name, plus `*` for "every action". */
    private readonly _listeners = new Map<string, Set<ActionListener>>();
    /** Codes any enabled map binds, rebuilt whenever the maps change. Feeds the preventDefault policy. */
    private _boundCodes = new Set<string>();

    /**
     * Every action name the application has asked about since its scene began: read (`state` and everything built on
     * it), subscribed to (`onAction`) or named by a script's input decorator (`noteAsked`). Bare, `Map/Action` or `*`.
     */
    private readonly _asked = new Set<string>();
    /**
     * The names, bare and `Map/Action`, of the actions in an enabled project map that an on-screen control drives.
     * Rebuilt whenever the maps change.
     */
    private readonly _virtualDriven = new Set<string>();
    /** Whether the application reads an action an on-screen control drives: see {@link virtualControlsInUse}. */
    private _virtualInUse = false;
    /** An open screen hides the on-screen controls (UI.screens, `blocksBelow`). */
    private _virtualHidden = false;
    /** Sources held when a menu opened or closed ({@link consumeHeld}), by source key: they read nothing until let go. */
    private readonly _consumed = new Map<string, BindingSource>();
    /** The last frame's device reading, which {@link consumeHeld} asks what is held. */
    private _lastSnapshot: DeviceSnapshot | null = null;
    /** The box the overlay last laid the on-screen controls out in, kept to lay them out again when they go live. */
    private _virtualBox: { width: number; height: number } | null = null;

    private _rebindFilter: RebindFilter | null = null;
    private _rebindResolve: ((source: BindingSource | null) => void) | null = null;

    private constructor() {
        this._device.isBoundCode = (code: string) => this._boundCodes.has(code);
        this._seedEnabled();
    }

    public static get instance(): InputSystem {
        if (!InputSystem._instance) InputSystem._instance = new InputSystem();
        return InputSystem._instance;
    }

    /** Bind to the render canvas. Idempotent — a second call rebinds rather than doubling listeners. */
    public static initialize(canvas: HTMLElement): void {
        InputSystem.instance._device.initialize(canvas);
    }

    // ----- The map ------------------------------------------------------------------------------

    /**
     * Install the project's input map, from anything: a parsed map, a raw config blob, or undefined for
     * the shipped defaults. Runs through `parseInputMap`, so a hand-edited or stale record repairs
     * rather than throwing.
     *
     * Held state is dropped, because the bindings that produced it may no longer exist.
     */
    public setMap(raw: unknown): void {
        this._map = parseInputMap(raw);
        this._authored = null;
        this._bindingsVersion++;
        // A project load starts from the authored enable state, not from whatever the last project's
        // play session left behind.
        this._known.clear();
        this._seedEnabled();
        this.resetState();
        engineEventBus.emit('INPUT_MAP_CHANGED');
    }

    public get map(): InputMap { return this._map; }

    /** The map {@link setMap} installed, before any {@link rebind}: what {@link resetBindings} returns to. */
    private _authored: InputMap | null = null;
    private _bindingsVersion = 1;

    /** Moves whenever a binding may have changed (a map installed, a rebind, a reset): what a key prompt redraws on. */
    public get bindingsVersion(): number { return this._bindingsVersion; }

    /** The action `name` (bare, or `Map/Action`): in the first enabled map that has it, else in any. */
    public findAction(name: string, map: InputMap = this._map): { map: InputActionMap; action: InputAction } | null {
        const slash = name.indexOf('/');
        const mapName = slash >= 0 ? name.slice(0, slash) : null;
        const actionName = slash >= 0 ? name.slice(slash + 1) : name;
        let fallback: { map: InputActionMap; action: InputAction } | null = null;
        for (const m of map.maps) {
            if (mapName !== null && m.name !== mapName) continue;
            const action = m.actions.find(a => a.name === actionName);
            if (!action) continue;
            if (this._enabled.has(m.name)) return { map: m, action };
            fallback ??= { map: m, action };
        }
        return fallback;
    }

    /** The bindings of `action` a {@link BindingSlot} picks, in order. */
    private static _slotBindings(action: InputAction, which: BindingSlot): InputBinding[] {
        const hasParts = action.bindings.some(b => b.part);
        return action.bindings.filter(b =>
            (which.part ? b.part === which.part : !hasParts || !b.part)
            && (!which.device || bindingFamily(b.source) === which.device));
    }

    /** The source bound to action `name` in the slot `which` picks, or null: what a controls menu shows. */
    public bindingFor(name: string, which: BindingSlot = {}): BindingSource | null {
        const found = this.findAction(name);
        if (!found) return null;
        return InputSystem._slotBindings(found.action, which)[which.slot ?? 0]?.source ?? null;
    }

    /**
     * Bind `source` to action `name` in place of the binding `which` picks (one of the same device family as
     * `source` unless `which.device` says), or as a new binding when there is none: the application's "press a key"
     * row. Every map keeps its enabled state and every held input is kept, unlike {@link setMap}. Returns false when no
     * action has that name. A rebind lasts until the map is installed again or {@link resetBindings}; an application
     * that keeps its player's bindings saves `Input.map` and gives it back.
     */
    public rebind(name: string, source: BindingSource, which: BindingSlot = {}): boolean {
        const next = cloneInputMap(this._map);
        const found = this.findAction(name, next);
        if (!found) return false;
        const family = bindingFamily(source);
        const slot = { ...which, device: which.device ?? (family === 'other' ? undefined : family) };
        const target = InputSystem._slotBindings(found.action, slot)[slot.slot ?? 0];
        if (target) target.source = source;
        else {
            const ids = new Set(found.action.bindings.map(b => b.id));
            let n = found.action.bindings.length;
            while (ids.has(`${found.action.name}-${n}`)) n++;
            found.action.bindings.push({ id: `${found.action.name}-${n}`, source, ...(which.part ? { part: which.part } : {}) });
        }
        this._authored ??= this._map;
        this._map = next;
        this._bindingsVersion++;
        this._mapsChanged();
        engineEventBus.emit('INPUT_MAP_CHANGED');
        return true;
    }

    /** Undo every {@link rebind} since the map was installed: a controls menu's "Reset to defaults". */
    public resetBindings(): void {
        if (!this._authored) return;
        this._map = this._authored;
        this._authored = null;
        this._bindingsVersion++;
        this._mapsChanged();
        engineEventBus.emit('INPUT_MAP_CHANGED');
    }

    /**
     * Install host-owned maps that sit alongside the project's — Studio's camera controls. Replaces
     * the whole overlay list; pass `[]` to remove them.
     */
    public setOverlayMaps(maps: readonly InputActionMap[]): void {
        this._overlays = maps.slice();
        this._seedEnabled();
    }

    /** Project maps first, then host overlays. This order is the name-shadowing priority. */
    private get _allMaps(): InputActionMap[] {
        return [...this._map.maps, ...this._overlays];
    }

    /**
     * Rebuild the live set. A map already known keeps whatever `enableMap`/`disableMap` last said; a
     * newly appearing one starts from its authored `enabled`.
     *
     * That split is what lets the Studio install its camera overlay without resurrecting a Gameplay map
     * the play loop had just disabled — and, conversely, lets a project load (which clears `_known`)
     * start from a clean authored state rather than inheriting the previous project's toggles.
     */
    private _seedEnabled(): void {
        const next = new Set<string>();
        for (const map of this._allMaps) {
            const live = this._known.has(map.name) ? this._enabled.has(map.name) : map.enabled;
            if (live) next.add(map.name);
            this._known.add(map.name);
        }
        this._enabled = next;
        this._mapsChanged();
    }

    /** Map names whose live state is a runtime decision rather than the authored default. */
    private readonly _known = new Set<string>();

    public enableMap(name: string): void {
        this._enabled.add(name);
        // A map coming back on is a menu closing: clicking the application may take the cursor again.
        this._device.cursorHeld = false;
        this._mapsChanged();
    }

    public disableMap(name: string): void {
        this._enabled.delete(name);
        this._mapsChanged();
    }

    /** What follows from the maps or their live state: the bound key codes and the actions the controls drive. */
    private _mapsChanged(): void {
        this._rebuildBoundCodes();
        this._rebuildVirtualDriven();
    }

    public isMapEnabled(name: string): boolean { return this._enabled.has(name); }

    /** Every map name currently live, in priority order. */
    public get enabledMaps(): string[] {
        return this._allMaps.filter(m => this._enabled.has(m.name)).map(m => m.name);
    }

    private _rebuildBoundCodes(): void {
        this._boundCodes.clear();
        for (const map of this._allMaps) {
            if (!this._enabled.has(map.name)) continue;
            for (const action of map.actions)
                for (const binding of action.bindings) {
                    if (binding.source.device === 'key') this._boundCodes.add(binding.source.code);
                    for (const modifier of binding.modifiers ?? [])
                        if (modifier.device === 'key') this._boundCodes.add(modifier.code);
                }
        }
    }

    /** Project maps only: Studio's host overlays bind no on-screen control. */
    private _rebuildVirtualDriven(): void {
        this._virtualDriven.clear();
        const controls = new Set(this._map.virtualControls.map(control => control.id));
        if (controls.size > 0)
            for (const map of this._map.maps) {
                if (!this._enabled.has(map.name)) continue;
                for (const action of map.actions) {
                    if (!action.bindings.some(b => b.source.device === 'virtual' && controls.has(b.source.control))) continue;
                    this._virtualDriven.add(action.name);
                    this._virtualDriven.add(`${map.name}/${action.name}`);
                }
            }
        this._refreshVirtualInUse();
    }

    // ----- The frame ----------------------------------------------------------------------------

    /**
     * Poll the devices and resolve every action. Runs FIRST in the frame — nothing downstream may read
     * a half-built action table, and physics is downstream.
     *
     * Runs even while the engine is paused: a paused application still has to see the action that unpauses it,
     * and Studio's camera map is live in edit mode. What pausing gates is DELIVERY to scripts,
     * which `Scene.update` already handles.
     */
    public beginFrame(dt: number): void {
        const now = typeof performance !== 'undefined' ? performance.now() : 0;
        this._frameTime = now;
        const sampled = this._device.sample(dt);
        const gamepads = this._gamepads.poll(now);
        const padEdges = this._gamepads.edges;
        // Pad edges join the DOM ones in time order; a frame with neither keeps the sampler's shared empty list.
        const edges = padEdges.length === 0 ? sampled.edges
            : sampled.edges.length === 0 ? padEdges
            : [...sampled.edges, ...padEdges].sort((a, b) => a.time - b.time);
        const snapshot: DeviceSnapshot = { ...sampled, gamepads, edges };
        this._edges = edges;

        if (this._rebindResolve) {
            this._captureRebind(snapshot);
            // Nothing resolves while a capture listens, so nothing changed: what changed on the last real frame must
            // not be delivered again on every frame of the capture.
            this._changed = [];
            this._presses = NO_PRESSES;
            return;
        }

        this._lastSnapshot = snapshot;
        if (this._consumed.size > 0)
            for (const [key, source] of this._consumed) if (!sourceHeld(source, snapshot)) this._consumed.delete(key);

        const result = resolveFrame(this._allMaps, this.muted ? InputSystem._NO_MAPS : this._enabled,
                                    snapshot, this._resolveState, dt, this._consumed);
        this._states = result.states;
        this._changed = result.changed;
        this._resolveState = result.next;
        this._presses = result.presses;

        for (const change of this._changed) this._dispatch(change);
        // Gated exactly as the property-level SCENE_CHANGED kinds are: a published application must not pay an
        // emit per action per frame for a monitor only Studio ever opens.
        if (authoring.enabled)
            for (const change of this._changed)
                engineEventBus.emit('INPUT_ACTION', { map: change.map, action: change.action, state: change.state });
    }

    /** Clear the per-frame accumulators. Runs LAST in the frame — see `DeviceSampler.endFrame`. */
    public endFrame(): void {
        this._device.endFrame();
    }

    /** Every action that changed phase this frame. What `Scene.update` drains into node `onAction`s. */
    public get changedThisFrame(): readonly ActionChange[] { return this._changed; }

    /**
     * When this frame's input was read, ms on the `performance.now()` clock: the moment {@link beginFrame} ran.
     * Every press this frame happened at or before it.
     */
    public get frameTime(): number { return this._frameTime; }

    /**
     * Every button-like device edge this frame (keys, mouse buttons, pad buttons, on-screen buttons), timestamped
     * and in time order, whatever the action maps say: what a "press anything" prompt or a calibration listens to.
     * Read even while a map is disabled or a screen blocks application input.
     */
    public get edgesThisFrame(): readonly InputEdge[] { return this._edges; }

    /**
     * An action's presses and releases this frame, each dated to the moment the device reported it rather than to
     * the frame, in time order: by bare name (first enabled map wins) or `Map/Action`. Several in one frame when the
     * player is quick, or when two keys bound to the action go down together; empty on most frames. Only
     * button-like bindings (keys, mouse buttons, pad buttons, on-screen buttons) report them.
     */
    public presses(action: string): readonly InputPress[] {
        if (!this._asked.has(action)) this.noteAsked(action);
        return this._presses.get(action) ?? EMPTY_PRESSES;
    }

    private _dispatch(change: ActionChange): void {
        this._notify(change.action, change);
        this._notify(`${change.map}/${change.action}`, change);
        this._notify('*', change);
    }

    private _notify(key: string, change: ActionChange): void {
        const set = this._listeners.get(key);
        if (!set || set.size === 0) return;
        // Iterate a copy so a listener that unsubscribes during dispatch cannot disturb it.
        for (const listener of [...set]) listener(change.state, change.action, change.map);
    }

    // ----- Reading ------------------------------------------------------------------------------

    /**
     * The full state of an action, by bare name (first enabled map wins) or `Map/Action`. An unknown
     * name reads as a shared frozen idle state rather than throwing — a typo must not crash an application.
     */
    public state(action: string): Readonly<ActionState> {
        if (!this._asked.has(action)) this.noteAsked(action);
        return this._states.get(action) ?? IDLE_STATE;
    }

    public value(action: string): number { return this.state(action).value; }
    /** A copy, so a caller writing into it cannot corrupt next frame's comparison. */
    public vector(action: string): [number, number] {
        const v = this.state(action).vector;
        return [v[0], v[1]];
    }
    public pressed(action: string): boolean { return this.state(action).pressed; }
    /** True on exactly the frame the press began — the replacement for `registerKeyPress`. */
    public started(action: string): boolean { return this.state(action).started; }
    /** True on exactly the frame the press ended, including when its map was disabled underneath it. */
    public released(action: string): boolean { return this.state(action).released; }
    public heldSeconds(action: string): number { return this.state(action).heldSeconds; }
    /** Which device produced the value, so a HUD can swap key prompts for pad glyphs. */
    public device(action: string): DeviceKind | null { return this.state(action).device; }

    /**
     * Whether a physical key is down RIGHT NOW, bypassing the action map entirely.
     *
     * The low-level escape hatch, and deliberately not what a script should reach for — a key code in
     * application logic is exactly what actions exist to replace, and it cannot be rebound, cannot come from a
     * pad and cannot come from a touch screen. It is here for authoring surfaces that store a raw code
     * of their own (the Animator's legacy key triggers) and for Studio's rebind UI.
     *
     * Unlike the system this replaces, ANY code works — there is no whitelist to fall outside of.
     */
    public isKeyDown(code: string): boolean {
        if (this.muted) return false;
        return this._device.keys.has(code);
    }

    /**
     * Every action state this frame, keyed by both bare and qualified name. For Studio's monitor, which reads here
     * rather than through `state` because looking at an action is not the application reading it.
     */
    public get states(): ReadonlyMap<string, ActionState> { return this._states; }

    /**
     * Subscribe to an action's phase changes. `action` may be a bare name, a `Map/Action`, or `'*'` for
     * every action. Returns an unsubscribe.
     *
     * Unlike the single `onPress` slot per key this replaces, any number of listeners may share an
     * action, and nothing has to be unregistered by name.
     */
    public onAction(action: string, listener: ActionListener): Unsubscribe {
        let set = this._listeners.get(action);
        if (!set) { set = new Set(); this._listeners.set(action, set); }
        set.add(listener);
        this.noteAsked(action);
        return () => { set!.delete(listener); };
    }

    /**
     * Note that the application reads `action` (bare, `Map/Action`, or `*` for any). `state` and `onAction` note what
     * they are asked on their own; the scene notes a script's `@onAction`, `@onHold` and `@onTap`, and `*` for a script
     * with an `onAction` of its own, since those read the frame's changes rather than asking.
     */
    public noteAsked(action: string): void {
        if (this._asked.has(action)) return;
        this._asked.add(action);
        if (!this._virtualInUse && this._drivesVirtual(action)) this._setVirtualInUse(true);
    }

    /**
     * Whether the on-screen controls are live: the application has asked about an action one of them drives, in a map
     * that is on, since its scene began. Until it has, they are neither drawn nor hit. An application that reads no
     * such action (a tour that plays itself, a cinematic) would show a stick that moves nothing, and an invisible one
     * would swallow the taps that land on it.
     */
    public get virtualControlsInUse(): boolean { return this._virtualInUse; }

    /**
     * Hide the on-screen controls whatever the application reads, or let them show again: an open menu screen that
     * takes every touch hides them, so a stick drawn under it moves nothing and swallows no tap.
     */
    public setVirtualControlsHidden(hidden: boolean): void {
        if (hidden === this._virtualHidden) return;
        this._virtualHidden = hidden;
        this._refreshVirtualInUse();
    }

    /**
     * Make every button held right now (a key, a mouse or pad button, an on-screen button) read as up until it is let
     * go: the click on Resume that closes a menu must not also fire the gun the mouse button is bound to, and the
     * Enter that opens one must not press its first button. Takes effect from the next frame.
     */
    public consumeHeld(): void {
        const snapshot = this._lastSnapshot;
        if (!snapshot) return;
        for (const map of this._allMaps)
            for (const action of map.actions)
                for (const binding of action.bindings) {
                    const key = sourceKey(binding.source);
                    if (!this._consumed.has(key) && sourceHeld(binding.source, snapshot)) this._consumed.set(key, binding.source);
                }
    }

    private _drivesVirtual(action: string): boolean {
        return action === '*' ? this._virtualDriven.size > 0 : this._virtualDriven.has(action);
    }

    private _refreshVirtualInUse(): void {
        let live = false;
        if (!this._virtualHidden)
            for (const action of this._asked) if (this._drivesVirtual(action)) { live = true; break; }
        if (live !== this._virtualInUse) this._setVirtualInUse(live);
    }

    private _setVirtualInUse(live: boolean): void {
        this._virtualInUse = live;
        this._pushVirtualLayouts();
    }

    /** The sampler hit-tests only live controls, so a touch on one not drawn goes to the application's gestures. */
    private _pushVirtualLayouts(): void {
        if (!this._virtualBox) return;
        const { width, height } = this._virtualBox;
        this._device.setVirtualControls(this._virtualInUse ? this._map.virtualControls : [], width, height);
    }

    // ----- Rebinding ----------------------------------------------------------------------------

    /**
     * Listen for the next input and report it as a raw {@link BindingSource}, for Studio's "press a
     * key" rebind row. Resolves with null if `cancel` is called first.
     *
     * Deliberately bypasses the action map: you cannot capture a binding through a system that requires
     * the binding to already exist. While a capture is in flight no action resolves at all, so a key
     * pressed to rebind Jump does not also make the character jump.
     */
    public beginRebind(filter?: RebindFilter): Promise<BindingSource | null> {
        this.cancelRebind();
        this._rebindFilter = filter ?? null;
        return new Promise<BindingSource | null>(resolve => { this._rebindResolve = resolve; });
    }

    public cancelRebind(): void {
        const resolve = this._rebindResolve;
        this._rebindResolve = null;
        this._rebindFilter = null;
        resolve?.(null);
    }

    public get isRebinding(): boolean { return this._rebindResolve !== null; }

    private _captureRebind(snapshot: DeviceSnapshot): void {
        const resolve = this._rebindResolve!;
        for (const source of InputSystem._candidateSources(snapshot)) {
            if (this._rebindFilter && !this._rebindFilter(source)) continue;
            this._rebindResolve = null;
            this._rebindFilter = null;
            resolve(source);
            return;
        }
    }

    /** Everything the snapshot says is active right now, as bindable sources. Order is priority. */
    private static _candidateSources(snapshot: DeviceSnapshot): BindingSource[] {
        const out: BindingSource[] = [];
        // Held, or tapped since the last frame: a quick tap is still the key the player pressed.
        for (const code of snapshot.keys) out.push({ device: 'key', code });
        for (const code of snapshot.keysPressed) if (!snapshot.keys.has(code)) out.push({ device: 'key', code });
        for (const button of snapshot.mouseButtons) out.push({ device: 'mouse', button });
        for (const button of snapshot.mousePressed) if (!snapshot.mouseButtons.has(button)) out.push({ device: 'mouse', button });

        for (let player = 0; player < snapshot.gamepads.length; player++) {
            const pad = snapshot.gamepads[player];
            if (!pad?.connected) continue;
            for (let i = 0; i < pad.buttons.length; i++) {
                if ((pad.buttons[i] ?? 0) < 0.5) continue;
                const button = GAMEPAD_BUTTONS[i];
                if (button) out.push({ device: 'gamepad', button, player });
            }
            for (let i = 0; i < pad.axes.length; i++) {
                // A high threshold on purpose: a worn stick rests off-centre, and capturing that as the
                // binding is the most annoying way for a rebind prompt to fail.
                if (Math.abs(pad.axes[i] ?? 0) < 0.7) continue;
                const axis = GAMEPAD_AXES[i];
                if (axis) out.push({ device: 'gamepadAxis', axis, player });
            }
        }

        // Wheel and pointer motion last: they fire constantly, and would otherwise win every capture.
        if (Math.abs(snapshot.pointer.wheelY) > 0) out.push({ device: 'pointer', axis: 'wheelY' });
        return out;
    }

    // ----- Pointer lock and policy --------------------------------------------------------------

    /** Whether a left click on the canvas requests pointer lock. Off in Studio, on in play mode. */
    public get pointerLockOnClick(): boolean { return this._device.pointerLockOnClick; }
    public set pointerLockOnClick(value: boolean) { this._device.pointerLockOnClick = value; }

    /**
     * Whether to swallow the browser's default action for input the application actually binds. Narrower than
     * the flag it replaces: only bound key codes, and never while Ctrl or Meta is held.
     */
    public get preventDefault(): boolean { return this._device.preventDefault; }
    public set preventDefault(value: boolean) { this._device.preventDefault = value; }

    /**
     * The key (`KeyboardEvent.code`) that lets the pointer go while it is locked; Esc by default. The browser also
     * lets it go on Esc, except under the Keyboard Lock (fullscreen Play), where this key is the only way out.
     */
    public get releaseKey(): string | null { return this._device.releaseKey; }
    public set releaseKey(code: string | null) { this._device.releaseKey = code || null; }
    /** Whether the application holds the whole keyboard from the browser right now (fullscreen, pointer locked). */
    public get isKeyboardLocked(): boolean { return this._device.isKeyboardLocked; }

    public requestPointerLock(): void { this._device.cursorHeld = false; this._device.requestPointerLock(); }
    public releasePointerLock(): void { this._device.releasePointerLock(); }

    /**
     * Let the cursor go and keep it free: a click on the canvas does not take it back while the application holds it,
     * until {@link requestPointerLock}, {@link enableMap}, {@link endCursorHold} or a state reset. What a
     * script's `Input.releaseMouse()` does, so a menu's backdrop click cannot hide the cursor under the menu.
     */
    public holdCursorFree(): void { this._device.cursorHeld = true; this._device.releasePointerLock(); }
    /** End {@link holdCursorFree}: the engine calls it when a paused application resumes. */
    public endCursorHold(): void { this._device.cursorHeld = false; }
    /** Whether the application is holding the cursor free (see {@link holdCursorFree}). */
    public get isCursorHeld(): boolean { return this._device.cursorHeld; }
    public get isPointerLocked(): boolean { return this._device.isPointerLocked; }

    /** The device snapshot of this frame — what `Input.mouse` reads. */
    public get deviceSnapshot(): DeviceSnapshot { return this._device.snapshot; }
    /** The element the mouse is bound to (the application canvas), or null before `initialize`. */
    public get canvas(): HTMLElement | null { return this._device.canvas; }
    public mouseHeldSeconds(button: MouseButton): number { return this._device.heldSeconds(button); }
    public setCursor(css: string): void { this._device.setCursor(css); }
    public get cursor(): string { return this._device.cursor; }

    /**
     * Lay the on-screen controls out for a viewport of this size. Called on resize and on map change. They are hit
     * only while {@link virtualControlsInUse}; the box is kept, so they are laid out the moment they go live.
     */
    public layoutVirtualControls(width: number, height: number): void {
        this._virtualBox = { width, height };
        this._pushVirtualLayouts();
        this._device.setTouchConfig(this._map.touch);
    }

    /** Where the on-screen controls sit right now, for the overlay that draws them. */
    public get virtualLayouts() { return this._device.virtualLayouts; }

    /**
     * What one on-screen control reads this frame, or null for an id nothing knows about.
     *
     * The overlay that DRAWS the controls reads this rather than tracking its own pointer events: the
     * engine is what actually received the touch, and a second tracker would disagree with it the
     * moment a thumb slid outside the circle it had captured.
     */
    public virtualReading(id: string): VirtualReading | null {
        return this._device.snapshot.virtual.get(id) ?? null;
    }

    /** Whether a pad has been seen this session. Studio's panel shows a hint until one has. */
    public get hasSeenGamepad(): boolean { return this._gamepads.hasSeenGamepad; }

    // ----- Lifecycle ----------------------------------------------------------------------------

    /**
     * Drop every held key, in-flight gesture and action state, keeping the map and the listeners.
     *
     * The distinction from the old `clear()` matters: that also wiped the callbacks and the capture
     * policy. A `App.loadScene` calls this between scenes, and un-binding the application there would leave
     * the next scene dead.
     *
     * What the application asks about starts over too: the next scene asks for itself, so a title screen after the
     * application puts its controls away. A subscription outlives the switch, so what is still subscribed stays asked.
     */
    public resetState(): void {
        this._device.resetState();
        this._gamepads.reset();
        this._resolveState = createResolveState();
        this._states = new Map();
        this._changed = [];
        this._presses = NO_PRESSES;
        this._edges = EMPTY_EDGES;
        this._consumed.clear();
        this._lastSnapshot = null;
        this._asked.clear();
        for (const [action, listeners] of this._listeners) if (listeners.size > 0) this._asked.add(action);
        this._refreshVirtualInUse();
    }

    /** Detach every listener. The engine calls this on shutdown. */
    public dispose(): void {
        this.cancelRebind();
        this._device.dispose();
        this._listeners.clear();
        this.resetState();
    }

    /** A zeroed state of the given kind, for a caller that needs one to compare against. */
    public static idle(kind: ActionState['kind'] = 'button'): ActionState { return idleState(kind); }
}
