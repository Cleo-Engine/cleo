import { clamp, dampTime } from "../../../math";
import { Node } from "../node";
import { UINode, numTuple, rgba } from "./uiNode";
import type { UIColor, UIFillDirection } from "./uiNode";
import { logScriptError } from "../../../scripting/scriptErrors";
import { sendUIEvent } from "./uiEvents";
import { InputSystem, bindingFamily } from "../../../../input/inputSystem";
import { COMPOSITE_PARTS } from "../../../../input/actionMap";
import type { CompositePart } from "../../../../input/actionMap";
import { sourceLabel } from "../../../../input/inputSources";
import type { BindingSource } from "../../../../input/inputSources";
import { translate } from "./uiStrings";

/**
 * Interactive UI elements: Button, ProgressBar, Slider, Toggle, TextInput, KeyCapture.
 */

/**
 * Call a widget's handler so a throw, or a rejected promise, is logged as a script error rather than escaping
 * into the click that fired it. A class script's own handler is already guarded and never throws; this catches
 * a function another script assigned (`button.onPress = () => …`), which bypasses that guard.
 */
function callHandler(node: UINode, name: string, fn: () => unknown): void {
    try {
        const result = fn() as any;
        if (result && typeof result.then === 'function')
            result.then(undefined, (e: unknown) => logScriptError(`Error in ${name} for node ${node.name}`, e, 'Script'));
    } catch (e) {
        logScriptError(`Error in ${name} for node ${node.name}`, e, 'Script');
    }
}

export class UIButtonNode extends UINode {
    private _label: string = 'Button';
    private _disabled: boolean = false;
    private _hoverTint: UIColor = rgba(1, 1, 1, 0.15);
    private _pressedTint: UIColor = rgba(0, 0, 0, 0.2);
    private _disabledTint: UIColor = rgba(0.5, 0.5, 0.5, 0.4);

    constructor(name: string = 'button', id?: string) {
        super(name, 'uiButton', id);
        this._offsetMax = [120, 36];
        this._tint = rgba(0.2, 0.4, 0.8, 1);
        this._interactive = true;   // a button nobody can click is never what was meant
        this._borderRadius = 4;
    }

    public get label(): string { return this._label; }
    public set label(v: string) { const p = this._label; this._label = String(v ?? ''); this._touch(); this._notifyChange('component', 'label', p, this._label); }
    /** What it shows: its label, or that key's text in the player's language when the string table has the label as a key. */
    public get displayLabel(): string { return translate(this._label, undefined, this._label); }
    public get disabled(): boolean { return this._disabled; }
    public set disabled(v: boolean) { const p = this._disabled; this._disabled = v; this._touch(); this._notifyChange('component', 'disabled', p, v); }
    public get hoverTint(): UIColor { return this._hoverTint; }
    public set hoverTint(v: UIColor) { const p = this._hoverTint; this._hoverTint = numTuple(v, rgba(1, 1, 1, 0.15)); this._touch(); this._notifyChange('component', 'hoverTint', p, this._hoverTint); }
    public get pressedTint(): UIColor { return this._pressedTint; }
    public set pressedTint(v: UIColor) { const p = this._pressedTint; this._pressedTint = numTuple(v, rgba(0, 0, 0, 0.2)); this._touch(); this._notifyChange('component', 'pressedTint', p, this._pressedTint); }
    public get disabledTint(): UIColor { return this._disabledTint; }
    public set disabledTint(v: UIColor) { const p = this._disabledTint; this._disabledTint = numTuple(v, rgba(0.5, 0.5, 0.5, 0.4)); this._touch(); this._notifyChange('component', 'disabledTint', p, this._disabledTint); }

    /**
     * Called when this button is activated: override it in the button's OWN script. A real script handler (it is in
     * `SCRIPT_HANDLERS`), so a class script overriding it gets the same throw-guard and async-rejection handling.
     *
     * @deprecated as a slot another script assigns or calls: a controller hears every button under it with
     * `@eventListener('ui:Pressed', { where: { name: 'Resume' } })`, and fires one with `press()`, which honours
     * `disabled`. Overriding it in the button's own script is fine.
     */
    public onPress(): void {}

    /**
     * Fire this button, honouring `disabled`: its `onPress`, then `ui:Pressed` at it, bubbling up to whoever
     * listens. The DOM layer's click handler goes through here rather than calling {@link onPress} directly, so the
     * disabled rule also covers a script pressing it.
     */
    public press(): void {
        if (this._disabled) return;
        callHandler(this, 'onPress', () => this.onPress());
        sendUIEvent(this, 'Pressed');
    }

    /** Submit on a focused button presses it. */
    public activate(): void { this.press(); }

    /** @internal */
    protected _autoFocusable(): boolean { return this._interactive && !this._disabled; }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            label: this._label, disabled: this._disabled,
            hoverTint: [...this._hoverTint], pressedTint: [...this._pressedTint],
            disabledTint: [...this._disabledTint],
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.label === 'string') this._label = ui.label;
        if (typeof ui.disabled === 'boolean') this._disabled = ui.disabled;
        this._hoverTint = numTuple(ui.hoverTint, this._hoverTint);
        this._pressedTint = numTuple(ui.pressedTint, this._pressedTint);
        this._disabledTint = numTuple(ui.disabledTint, this._disabledTint);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIButtonNode(json.name, json.id), parent, json);
    }
}

/** A filled bar showing `value` between `min` and `max`. */

export class UIProgressBarNode extends UINode {
    private _min: number = 0;
    private _max: number = 1;
    private _value: number = 1;
    private _fillTint: UIColor = rgba(0.2, 0.8, 0.3, 1);
    private _direction: UIFillDirection = 'ltr';
    private _smoothing: number = 0;

    /** Displayed fill, which chases `value` when `smoothing > 0`. */
    private _displayed: number = 1;

    constructor(name: string = 'progress bar', id?: string) {
        super(name, 'uiProgressBar', id);
        this._offsetMax = [200, 16];
        this._tint = rgba(0, 0, 0, 0.5);
        this._borderRadius = 3;
    }

    public get min(): number { return this._min; }
    public set min(v: number) { const p = this._min; this._min = v; this._touch(); this._notifyChange('component', 'min', p, v); }
    public get max(): number { return this._max; }
    public set max(v: number) { const p = this._max; this._max = v; this._touch(); this._notifyChange('component', 'max', p, v); }
    public get value(): number { return this._value; }
    public set value(v: number) {
        if (v === this._value) return;   // written every frame by gameplay scripts
        const p = this._value;
        this._value = v;
        if (this._smoothing <= 0) this._displayed = v;
        this._touch();
        this._notifyChange('component', 'value', p, v);
    }
    public get fillTint(): UIColor { return this._fillTint; }
    public set fillTint(v: UIColor) { const p = this._fillTint; this._fillTint = numTuple(v, rgba(0.2, 0.8, 0.3, 1)); this._touch(); this._notifyChange('component', 'fillTint', p, this._fillTint); }
    public get direction(): UIFillDirection { return this._direction; }
    public set direction(v: UIFillDirection) { const p = this._direction; this._direction = v; this._touch(); this._notifyChange('component', 'direction', p, v); }
    public get smoothing(): number { return this._smoothing; }
    public set smoothing(v: number) { const p = this._smoothing; this._smoothing = Math.max(0, v); this._touch(); this._notifyChange('component', 'smoothing', p, this._smoothing); }

    /** Fill fraction in 0..1, after smoothing. What the DOM layer sizes the fill element with. */
    public get fraction(): number {
        const span = this._max - this._min;
        if (span === 0) return 0;
        return clamp((this._displayed - this._min) / span, 0, 1);
    }

    /**
     * Advance the smoothed fill. Runs from the ordinary node update, not the UI layout pass: this is
     * simulation and must freeze while the game is paused, which the layout pass does not.
     */
    public update(delta: number, time: number): void {
        super.update(delta, time);
        if (this._smoothing > 0 && this._displayed !== this._value) {
            const next = dampTime(this._displayed, this._value, this._smoothing, delta);
            // Snap once within a hair of the target, or the fill creeps forever.
            this._displayed = Math.abs(next - this._value) < 1e-4 ? this._value : next;
            this._touch();
        }
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            min: this._min, max: this._max, value: this._value,
            fillTint: [...this._fillTint], direction: this._direction, smoothing: this._smoothing,
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.min === 'number') this._min = ui.min;
        if (typeof ui.max === 'number') this._max = ui.max;
        if (typeof ui.value === 'number') { this._value = ui.value; this._displayed = ui.value; }
        this._fillTint = numTuple(ui.fillTint, this._fillTint);
        if (['ltr', 'rtl', 'btt', 'ttb'].includes(ui.direction)) this._direction = ui.direction;
        if (typeof ui.smoothing === 'number') this._smoothing = Math.max(0, ui.smoothing);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIProgressBarNode(json.name, json.id), parent, json);
    }
}

/** A draggable value between `min` and `max`. Reports through `onValueChanged`. */
export class UISliderNode extends UINode {
    private _min: number = 0;
    private _max: number = 1;
    private _step: number = 0;
    private _value: number = 0.5;
    private _fillTint: UIColor = rgba(0.2, 0.5, 0.9, 1);
    private _handleTint: UIColor = rgba(1, 1, 1, 1);
    private _vertical: boolean = false;

    constructor(name: string = 'slider', id?: string) {
        super(name, 'uiSlider', id);
        this._offsetMax = [200, 24];
        this._tint = rgba(0, 0, 0, 0.5);
        this._interactive = true;
    }

    public get min(): number { return this._min; }
    public set min(v: number) { const p = this._min; this._min = v; this._touch(); this._notifyChange('component', 'min', p, v); }
    public get max(): number { return this._max; }
    public set max(v: number) { const p = this._max; this._max = v; this._touch(); this._notifyChange('component', 'max', p, v); }
    public get step(): number { return this._step; }
    public set step(v: number) { const p = this._step; this._step = Math.max(0, v); this._touch(); this._notifyChange('component', 'step', p, this._step); }
    public get value(): number { return this._value; }
    public set value(v: number) {
        const next = this._quantize(v);
        if (next === this._value) return;
        const p = this._value;
        this._value = next;
        this._touch();
        this._notifyChange('component', 'value', p, next);
    }
    public get fillTint(): UIColor { return this._fillTint; }
    public set fillTint(v: UIColor) { const p = this._fillTint; this._fillTint = numTuple(v, rgba(0.2, 0.5, 0.9, 1)); this._touch(); this._notifyChange('component', 'fillTint', p, this._fillTint); }
    public get handleTint(): UIColor { return this._handleTint; }
    public set handleTint(v: UIColor) { const p = this._handleTint; this._handleTint = numTuple(v, rgba(1, 1, 1, 1)); this._touch(); this._notifyChange('component', 'handleTint', p, this._handleTint); }
    public get vertical(): boolean { return this._vertical; }
    public set vertical(v: boolean) { const p = this._vertical; this._vertical = v; this._touch(); this._notifyChange('component', 'vertical', p, v); }

    /** Position in 0..1, for the DOM layer to place the fill and the handle. */
    public get fraction(): number {
        const span = this._max - this._min;
        return span === 0 ? 0 : clamp((this._value - this._min) / span, 0, 1);
    }

    private _quantize(v: number): number {
        const lo = Math.min(this._min, this._max);
        const hi = Math.max(this._min, this._max);
        const c = clamp(v, lo, hi);
        if (this._step <= 0) return c;
        return clamp(this._min + Math.round((c - this._min) / this._step) * this._step, lo, hi);
    }

    /**
     * Called when the user moves the slider: override it in the slider's own script. Not fired when a script assigns
     * `value`.
     *
     * @deprecated as a slot another script assigns: a controller hears every slider under it with
     * `@eventListener('ui:ValueChanged')`. Overriding it in the slider's own script is fine.
     */
    public onValueChanged(_value: number): void {}

    /**
     * Apply a drag from the DOM layer, in 0..1 along the slider's track, as the player's change: `onValueChanged`,
     * then `ui:ValueChanged` at the slider. Separate from the `value` setter so a script assignment cannot loop.
     */
    public setValueFromFraction(fraction: number): void {
        this._setValueAsPlayer(this._min + clamp(fraction, 0, 1) * (this._max - this._min));
    }

    /**
     * Move the value by `steps` increments as the player would (`onValueChanged`, then `ui:ValueChanged`): its `step`,
     * or a twentieth of the range when the step is 0. What the arrow keys and pad do while the slider holds the focus.
     */
    public nudge(steps: number): void {
        const increment = this._step > 0 ? this._step : Math.abs(this._max - this._min) / 20;
        this._setValueAsPlayer(this._value + steps * increment * (this._max >= this._min ? 1 : -1));
    }

    private _setValueAsPlayer(next: number): void {
        const before = this._value;
        this.value = next;
        if (this._value === before) return;
        callHandler(this, 'onValueChanged', () => this.onValueChanged(this._value));
        sendUIEvent(this, 'ValueChanged', this._value);
    }

    /** @internal */
    protected _autoFocusable(): boolean { return this._interactive; }

    /** @internal Left and right move a focused slider's value (up and down, when it stands upright); the rest move on. */
    public _nudgeByFocus(dx: number, dy: number): boolean {
        if (this._vertical ? dy === 0 : dx === 0) return false;
        this.nudge(this._vertical ? -dy : dx);
        return true;
    }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            min: this._min, max: this._max, step: this._step, value: this._value,
            fillTint: [...this._fillTint], handleTint: [...this._handleTint], vertical: this._vertical,
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.min === 'number') this._min = ui.min;
        if (typeof ui.max === 'number') this._max = ui.max;
        if (typeof ui.step === 'number') this._step = Math.max(0, ui.step);
        if (typeof ui.value === 'number') this._value = ui.value;
        this._fillTint = numTuple(ui.fillTint, this._fillTint);
        this._handleTint = numTuple(ui.handleTint, this._handleTint);
        if (typeof ui.vertical === 'boolean') this._vertical = ui.vertical;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UISliderNode(json.name, json.id), parent, json);
    }
}

/** An on/off switch. Reports through `onValueChanged`. */
export class UIToggleNode extends UINode {
    private _checked: boolean = false;
    private _label: string = 'Toggle';
    private _onTint: UIColor = rgba(0.2, 0.7, 0.4, 1);
    private _offTint: UIColor = rgba(0.3, 0.3, 0.3, 1);

    constructor(name: string = 'toggle', id?: string) {
        super(name, 'uiToggle', id);
        this._offsetMax = [160, 24];
        this._interactive = true;
    }

    public get checked(): boolean { return this._checked; }
    public set checked(v: boolean) {
        if (v === this._checked) return;
        const p = this._checked;
        this._checked = v;
        this._touch();
        this._notifyChange('component', 'checked', p, v);
    }
    public get label(): string { return this._label; }
    public set label(v: string) { const p = this._label; this._label = String(v ?? ''); this._touch(); this._notifyChange('component', 'label', p, this._label); }
    /** What it shows: its label, or that key's text in the player's language when the string table has the label as a key. */
    public get displayLabel(): string { return translate(this._label, undefined, this._label); }
    public get onTint(): UIColor { return this._onTint; }
    public set onTint(v: UIColor) { const p = this._onTint; this._onTint = numTuple(v, rgba(0.2, 0.7, 0.4, 1)); this._touch(); this._notifyChange('component', 'onTint', p, this._onTint); }
    public get offTint(): UIColor { return this._offTint; }
    public set offTint(v: UIColor) { const p = this._offTint; this._offTint = numTuple(v, rgba(0.3, 0.3, 0.3, 1)); this._touch(); this._notifyChange('component', 'offTint', p, this._offTint); }

    /**
     * Called when the user flips the switch: override it in the toggle's own script. Not fired when a script assigns
     * `checked`.
     *
     * @deprecated as a slot another script assigns: a controller hears every toggle under it with
     * `@eventListener('ui:ValueChanged')`. Overriding it in the toggle's own script is fine.
     */
    public onValueChanged(_checked: boolean): void {}

    /** Flip the switch as a USER action: `onValueChanged`, then `ui:ValueChanged` at the toggle. The DOM layer calls this. */
    public toggle(): void {
        this.checked = !this._checked;
        callHandler(this, 'onValueChanged', () => this.onValueChanged(this._checked));
        sendUIEvent(this, 'ValueChanged', this._checked);
    }

    /** Submit on a focused toggle flips it. */
    public activate(): void { this.toggle(); }

    /** @internal */
    protected _autoFocusable(): boolean { return this._interactive; }

    /** @internal */
    protected _serializeUIPayload(): any {
        return { checked: this._checked, label: this._label, onTint: [...this._onTint], offTint: [...this._offTint] };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.checked === 'boolean') this._checked = ui.checked;
        if (typeof ui.label === 'string') this._label = ui.label;
        this._onTint = numTuple(ui.onTint, this._onTint);
        this._offTint = numTuple(ui.offTint, this._offTint);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIToggleNode(json.name, json.id), parent, json);
    }
}

/** A single-line text field. Reports through `onValueChanged` while typing and `onSubmit` on Enter. */
export class UITextInputNode extends UINode {
    private _value: string = '';
    private _placeholder: string = '';
    private _maxLength: number = 0;
    private _password: boolean = false;
    private _readOnly: boolean = false;
    private _fontSize: number = 14;
    /** The field holds the keyboard. Runtime state, reported by the DOM layer; never saved. */
    private _editing: boolean = false;

    constructor(name: string = 'text input', id?: string) {
        super(name, 'uiTextInput', id);
        this._offsetMax = [200, 28];
        this._tint = rgba(1, 1, 1, 0.9);
        this._interactive = true;
        this._borderWidth = 1;
        this._borderColor = rgba(0, 0, 0, 0.4);
    }

    public get value(): string { return this._value; }
    public set value(v: string) {
        const next = String(v ?? '');
        if (next === this._value) return;
        const p = this._value;
        this._value = this._maxLength > 0 ? next.slice(0, this._maxLength) : next;
        this._touch();
        this._notifyChange('component', 'value', p, this._value);
    }
    public get placeholder(): string { return this._placeholder; }
    /** Its placeholder, or that key's text in the player's language when the string table has it as a key. */
    public get displayPlaceholder(): string { return this._placeholder ? translate(this._placeholder, undefined, this._placeholder) : ''; }
    public set placeholder(v: string) { const p = this._placeholder; this._placeholder = String(v ?? ''); this._touch(); this._notifyChange('component', 'placeholder', p, this._placeholder); }
    public get maxLength(): number { return this._maxLength; }
    public set maxLength(v: number) { const p = this._maxLength; this._maxLength = Math.max(0, Math.floor(v)); this._touch(); this._notifyChange('component', 'maxLength', p, this._maxLength); }
    public get password(): boolean { return this._password; }
    public set password(v: boolean) { const p = this._password; this._password = v; this._touch(); this._notifyChange('component', 'password', p, v); }
    public get readOnly(): boolean { return this._readOnly; }
    public set readOnly(v: boolean) { const p = this._readOnly; this._readOnly = v; this._touch(); this._notifyChange('component', 'readOnly', p, v); }
    public get fontSize(): number { return this._fontSize; }
    public set fontSize(v: number) { const p = this._fontSize; this._fontSize = Math.max(1, v); this._touch(); this._notifyChange('component', 'fontSize', p, this._fontSize); }

    /**
     * Called while the user types: override it in the field's own script. Not fired when a script assigns `value`.
     *
     * @deprecated as a slot another script assigns: a controller hears every field under it with
     * `@eventListener('ui:ValueChanged')`. Overriding it in the field's own script is fine.
     */
    public onValueChanged(_value: string): void {}
    /**
     * Called when the user commits the field (Enter): override it in the field's own script.
     *
     * @deprecated as a slot another script assigns: a controller hears every field under it with
     * `@eventListener('ui:Submitted')`. Overriding it in the field's own script is fine.
     */
    public onSubmit(_value: string): void {}

    /** Apply typing from the DOM layer as the player's edit: `onValueChanged`, then `ui:ValueChanged` at the field. */
    public setValueFromInput(next: string): void {
        if (this._readOnly) return;
        const before = this._value;
        this.value = next;
        if (this._value === before) return;
        callHandler(this, 'onValueChanged', () => this.onValueChanged(this._value));
        sendUIEvent(this, 'ValueChanged', this._value);
    }

    /** Commit the field (Enter): `onSubmit`, then `ui:Submitted` at the field. */
    public submit(): void {
        callHandler(this, 'onSubmit', () => this.onSubmit(this._value));
        sendUIEvent(this, 'Submitted', this._value);
    }

    /** The field holds the keyboard: keys typed go into it, not to the game. */
    public get editing(): boolean { return this._editing; }

    /**
     * Give the field the keyboard, or take it back. The DOM layer reports it as the field gains and loses the caret,
     * and puts the caret in the field (or takes it out) when a script or Submit asks.
     */
    public setEditing(on: boolean): void {
        if (on === this._editing) return;
        this._editing = on;
        this._touch();
    }

    /** Submit on a focused text field gives it the keyboard; Enter in it commits, Escape gives the keyboard back. */
    public activate(): void { this.setEditing(true); }

    /** @internal Cancel (a pad's B) while typing gives the keyboard back, and goes no further. */
    public _cancelByFocus(): boolean {
        if (!this._editing) return false;
        this.setEditing(false);
        return true;
    }

    /** @internal The focus moving on takes the keyboard with it. */
    public _setFocusState(focused: boolean, visible: boolean): void {
        if (!focused && this.focused) this.setEditing(false);
        super._setFocusState(focused, visible);
    }

    /** @internal */
    protected _autoFocusable(): boolean { return this._interactive; }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            value: this._value, placeholder: this._placeholder, maxLength: this._maxLength,
            password: this._password, readOnly: this._readOnly, fontSize: this._fontSize,
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.value === 'string') this._value = ui.value;
        if (typeof ui.placeholder === 'string') this._placeholder = ui.placeholder;
        if (typeof ui.maxLength === 'number') this._maxLength = Math.max(0, Math.floor(ui.maxLength));
        if (typeof ui.password === 'boolean') this._password = ui.password;
        if (typeof ui.readOnly === 'boolean') this._readOnly = ui.readOnly;
        if (typeof ui.fontSize === 'number') this._fontSize = Math.max(1, ui.fontSize);
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UITextInputNode(json.name, json.id), parent, json);
    }
}

/** Which device a Key Capture rebinds: the keyboard and mouse, or a pad. */
export type UIKeyCaptureDevice = 'keyboard' | 'gamepad';

/**
 * A controls menu's "press a key" row: shows the key or button bound to an input action, and when activated (a click,
 * Submit) waits for the next one the player presses and binds it in its place. Escape, or the focus leaving, cancels
 * the wait. Sends `ui:Rebound` when it binds.
 */
export class UIKeyCaptureNode extends UINode {
    private _action: string = '';
    private _part: CompositePart | '' = '';
    private _device: UIKeyCaptureDevice = 'keyboard';
    private _slot: number = 0;
    private _fontSize: number = 14;
    private _prompt: string = 'Press a key';
    /** Waiting for the player's key. Runtime state; never saved. */
    private _capturing: boolean = false;

    constructor(name: string = 'key capture', id?: string) {
        super(name, 'uiKeyCapture', id);
        this._offsetMax = [140, 32];
        this._tint = rgba(0.15, 0.15, 0.18, 0.9);
        this._interactive = true;
        this._borderRadius = 4;
        this._borderWidth = 1;
        this._borderColor = rgba(1, 1, 1, 0.3);
    }

    /** The input action it rebinds, bare (`Jump`) or with its map (`Gameplay/Jump`). */
    public get action(): string { return this._action; }
    public set action(v: string) { const p = this._action; this._action = String(v ?? '').trim(); this._touch(); this._notifyChange('component', 'action', p, this._action); }
    /** The composite part it rebinds (`up`, `left`... of a Move), or empty for an action without parts. */
    public get part(): CompositePart | '' { return this._part; }
    public set part(v: CompositePart | '') { const p = this._part; this._part = (COMPOSITE_PARTS as readonly string[]).includes(v) ? v : ''; this._touch(); this._notifyChange('component', 'part', p, this._part); }
    /** Which device's binding it shows and rebinds. */
    public get device(): UIKeyCaptureDevice { return this._device; }
    public set device(v: UIKeyCaptureDevice) { const p = this._device; this._device = v === 'gamepad' ? 'gamepad' : 'keyboard'; this._touch(); this._notifyChange('component', 'device', p, this._device); }
    /** Which of the action's bindings of that device (0, the first; 1, the alternative...). */
    public get slot(): number { return this._slot; }
    public set slot(v: number) { const p = this._slot; this._slot = Math.max(0, Math.floor(Number(v) || 0)); this._touch(); this._notifyChange('component', 'slot', p, this._slot); }
    public get fontSize(): number { return this._fontSize; }
    public set fontSize(v: number) { const p = this._fontSize; this._fontSize = Math.max(1, v); this._touch(); this._notifyChange('component', 'fontSize', p, this._fontSize); }
    /** What it shows while waiting for the key (a string table key works, as a Text's does). */
    public get prompt(): string { return this._prompt; }
    public set prompt(v: string) { const p = this._prompt; this._prompt = String(v ?? ''); this._touch(); this._notifyChange('component', 'prompt', p, this._prompt); }

    /** Waiting for the player to press the key to bind. */
    public get capturing(): boolean { return this._capturing; }

    /** The source bound now in its slot, or null. */
    public get binding(): BindingSource | null {
        return this._action ? InputSystem.instance.bindingFor(this._action, this._slotSpec()) : null;
    }

    /** What it shows: the prompt while waiting, else its binding's name (`Space`, `A`), or a dash when none. */
    public get displayText(): string {
        if (this._capturing) return translate(this._prompt, undefined, this._prompt);
        const source = this.binding;
        return source ? sourceLabel(source) : '—';
    }

    private _slotSpec() {
        return { device: this._device, slot: this._slot, ...(this._part ? { part: this._part } : {}) };
    }

    /**
     * Wait for the player's next key or button (of its device), and bind it to its action. Resolves true when it
     * bound, false when cancelled (Escape, `cancel()`, the focus leaving) or when it has no action.
     */
    public async capture(): Promise<boolean> {
        if (this._capturing || !this._action) return false;
        const input = InputSystem.instance;
        this._capturing = true;
        this._touch();
        const source = await input.beginRebind(s =>
            (s.device === 'key' && s.code === 'Escape') || bindingFamily(s) === this._device);
        if (!this._capturing) return false;
        this._capturing = false;
        this._touch();
        if (!source || (source.device === 'key' && source.code === 'Escape')) return false;
        if (!input.rebind(this._action, source, this._slotSpec())) return false;
        sendUIEvent(this, 'Rebound', this._action, source);
        return true;
    }

    /** Stop waiting for a key, binding nothing. */
    public cancel(): void {
        if (!this._capturing) return;
        this._capturing = false;
        this._touch();
        InputSystem.instance.cancelRebind();
    }

    /** Submit, or a click, starts the wait. */
    public activate(): void { void this.capture(); }

    /** @internal Cancel while waiting stops the wait, and goes no further. */
    public _cancelByFocus(): boolean {
        if (!this._capturing) return false;
        this.cancel();
        return true;
    }

    /** @internal The focus moving on stops the wait. */
    public _setFocusState(focused: boolean, visible: boolean): void {
        if (!focused && this.focused) this.cancel();
        super._setFocusState(focused, visible);
    }

    /** @internal */
    protected _autoFocusable(): boolean { return this._interactive; }

    /** @internal */
    protected _serializeUIPayload(): any {
        return {
            action: this._action, device: this._device, fontSize: this._fontSize, prompt: this._prompt,
            ...(this._part ? { part: this._part } : {}),
            ...(this._slot ? { slot: this._slot } : {}),
        };
    }

    /** @internal */
    protected _parsePayload(ui: any): void {
        if (typeof ui.action === 'string') this._action = ui.action;
        if ((COMPOSITE_PARTS as readonly string[]).includes(ui.part)) this._part = ui.part;
        this._device = ui.device === 'gamepad' ? 'gamepad' : 'keyboard';
        if (typeof ui.slot === 'number') this._slot = Math.max(0, Math.floor(ui.slot));
        if (typeof ui.fontSize === 'number') this._fontSize = Math.max(1, ui.fontSize);
        if (typeof ui.prompt === 'string') this._prompt = ui.prompt;
    }

    public static parse(parent: Node, json: any): void {
        UINode._parseUI(new UIKeyCaptureNode(json.name, json.id), parent, json);
    }
}
