import { UIPanelNode } from 'cleo'
import type { UINode, UITextNode } from 'cleo'
import { attribute, child } from 'cleo/decorators'

/** A weapon the wheel offers: its name, and what it has left. */
export interface WheelGun {
    displayName: string
    ammo: number
    reserve: number
}

/**
 * The Sandbox's weapon wheel: four slots round a hub, the weapon numbers clockwise from the top (none, the pistol,
 * the rifle, the shotgun). Attach to the **Weapon Wheel** panel of the player's HUD; SandboxPlayer opens it while
 * Equip is held and takes out what it points at when Equip is let go.
 *
 *   Weapon Wheel    THIS script: a square panel in the middle of the screen
 *   ├─ Wheel Ring   the disc behind the slots
 *   ├─ Wheel Pointer   a dot on the ring, toward where the mouse or the stick points
 *   ├─ Wheel Hub    the middle: Wheel Name and Wheel Ammo, of the slot pointed at
 *   └─ Slot Unarmed, Slot Pistol, Slot Rifle, Slot Shotgun   each with its Label and Ammo (and the weapons their
 *                                                             Icon: the weapon's side, white)
 *
 * The mouse steers it as a cursor that stays inside the ring (`mouseRange` pixels to the rim); a stick points
 * straight at a slot. A slot lights up once the pointer is past `deadZone` of the way to the rim, and stays lit when
 * the pointer comes back: letting go takes out the last one lit (the weapon in the hands, until it moves).
 *
 * Its looks are the project's UI theme (Options > Project > UI theme): a slot is styled `Wheel Slot`, the one lit
 * `Wheel Slot Lit`, which blends in over the style's transition, and its Label and Ammo follow (`Wheel Label`,
 * `Wheel Label Lit`, `Wheel Ammo`, `Wheel Ammo Lit`). Its words are the project's strings (`wheel.unarmed`,
 * `wheel.holster`, `wheel.inHand`); a weapon's name is its own. It fades in and out with `animate`, on the game's real
 * clock: the player slows the game while it is open, and a player who asked for less motion sees it at once.
 *
 * It is the HUD's (SandboxHud), which opens, points and closes it for the player; it writes its own slots and words.
 */
export default class SandboxWeaponWheelNode extends UIPanelNode {
    /** Seconds it takes to fade in, and out (real time). */
    @attribute('Wheel', { min: 0.01, max: 1, step: 0.01 })
    private fadeSeconds: number = 0.12

    /** Pixels of mouse movement from the middle to the rim. */
    @attribute('Wheel', { min: 20, max: 600, step: 10 })
    private mouseRange: number = 140

    /** How far out the pointer must be (a share of the rim) to light a slot. */
    @attribute('Wheel', { min: 0.05, max: 0.9, step: 0.05 })
    private deadZone: number = 0.35

    /** The Look action's stick scale (its binding's `scale` processor): a stick pushed all the way reads this. */
    @attribute('Wheel', { min: 1, max: 20, step: 0.5 })
    private stickRange: number = 8

    /** Where the pointer dot rides round the hub, units from the middle. */
    @attribute('Wheel', { min: 0, max: 400, step: 5 })
    private pointerRadius: number = 98

    /** How much bigger the lit slot is drawn. */
    @attribute('Wheel', { min: 1, max: 1.5, step: 0.01 })
    private litScale: number = 1.1

    /** Open: what SandboxPlayer asked for. The slot lit: what letting go takes out. */
    public isOpen: boolean = false
    public highlighted: number = 0

    private _wheelCursor: number[] = [0, 0]
    /** The guns it was opened with, by weapon number (none first). */
    private _guns: (WheelGun | null)[] = []
    private _wheelEquipped: number = 0

    // The parts, round the wheel clockwise from the top: none, the pistol, the rifle, the shotgun (the weapon numbers).
    @child('Slot Unarmed') private _slotUnarmed?: UIPanelNode
    @child('Slot Pistol') private _slotPistol?: UIPanelNode
    @child('Slot Rifle') private _slotRifle?: UIPanelNode
    @child('Slot Shotgun') private _slotShotgun?: UIPanelNode
    @child('Slot Unarmed/Label') private _labelUnarmed?: UITextNode
    @child('Slot Pistol/Label') private _labelPistol?: UITextNode
    @child('Slot Rifle/Label') private _labelRifle?: UITextNode
    @child('Slot Shotgun/Label') private _labelShotgun?: UITextNode
    @child('Slot Unarmed/Ammo') private _ammoUnarmed?: UITextNode
    @child('Slot Pistol/Ammo') private _ammoPistol?: UITextNode
    @child('Slot Rifle/Ammo') private _ammoRifle?: UITextNode
    @child('Slot Shotgun/Ammo') private _ammoShotgun?: UITextNode
    @child('Wheel Pointer') private _pointer?: UIPanelNode
    @child('Wheel Hub/Wheel Name') private _hubName?: UITextNode
    @child('Wheel Hub/Wheel Ammo') private _hubAmmo?: UITextNode

    private get _slots() { return [this._slotUnarmed, this._slotPistol, this._slotRifle, this._slotShotgun] }
    private get _labels() { return [this._labelUnarmed, this._labelPistol, this._labelRifle, this._labelShotgun] }
    private get _ammo() { return [this._ammoUnarmed, this._ammoPistol, this._ammoRifle, this._ammoShotgun] }

    onStart() {
        this.visible = false
        this.opacity = 0
    }

    /**
     * Open on `current` (lit to start with), its slots showing none and `guns` (the pistol, the rifle, the shotgun,
     * by weapon number; null where there is none).
     */
    public openWheel(current: number, guns: (WheelGun | null)[]) {
        this.isOpen = true
        this.highlighted = current
        this._wheelEquipped = current
        this._guns = [null, ...guns]
        this._wheelCursor[0] = 0; this._wheelCursor[1] = 0
        this._slotText()
        this._light()
        this._placePointer()
        this.visible = true
        if (this.opacity <= 0) this.scale2d = [0.88, 0.88]
        this.animate({ opacity: 1, scale2d: [1, 1] }, this.fadeSeconds, 'easeOut')
    }

    /** Close; returns the slot lit (the weapon to take out). It fades out, then hides (onUpdate). */
    public closeWheel(): number {
        this.isOpen = false
        this.animate({ opacity: 0, scale2d: [0.88, 0.88] }, this.fadeSeconds, 'easeIn')
        return this.highlighted
    }

    /** Hidden once it has faded out: nothing of it is laid out or drawn while it is closed. */
    onUpdate() {
        if (!this.isOpen && this.visible && this.opacity <= 0) this.visible = false
    }

    /**
     * Point the wheel: `x`, `y` this frame's Look vector, `stick` whether a stick drove it (a stick points, the mouse
     * moves a cursor). +x right, +y down the screen for both: Look is the camera's, where +y pitches down (its stick
     * binding scales the up-positive stick by a negative `stickRange`).
     */
    public steer(x: number, y: number, stick: boolean) {
        const c = this._wheelCursor
        if (stick) {
            c[0] = x / this.stickRange
            c[1] = -y / this.stickRange
        } else {
            c[0] += x / this.mouseRange
            c[1] -= y / this.mouseRange
        }
        const len = Math.hypot(c[0], c[1])
        if (len > 1) { c[0] /= len; c[1] /= len }
        if (len >= this.deadZone) {
            // Clockwise from the top: 0 up, 1 right, 2 down, 3 left.
            const angle = Math.atan2(c[0], c[1])
            const k = ((Math.round(angle / (Math.PI / 2)) % 4) + 4) % 4
            if (k !== this.highlighted) { this.highlighted = k; this._light() }
        }
        this._placePointer()
    }

    /** The slots' names and counts: none's from the strings, each weapon's its own. */
    private _slotText() {
        const labels = this._labels, ammo = this._ammo
        for (let k = 0; k < 4; k++) {
            const gun = this._guns[k]
            if (k === 0) continue // Unarmed and Holster: the slot's own keys
            const label = labels[k], count = ammo[k]
            if (label) label.text = gun?.displayName ?? ''
            if (count) count.text = gun ? `${gun.ammo} / ${gun.reserve}` : ''
        }
    }

    /** The slot lit in its styles, grown a little, the others back; the hub says what it is. */
    private _light() {
        const slots = this._slots, labels = this._labels, ammo = this._ammo
        for (let k = 0; k < 4; k++) {
            const lit = k === this.highlighted
            const slot = slots[k]
            if (slot) {
                slot.style = lit ? 'Wheel Slot Lit' : 'Wheel Slot'
                const s = lit ? this.litScale : 1
                slot.animate({ scale2d: [s, s] }, 0.1, 'easeOut')
            }
            if (labels[k]) labels[k]!.style = lit ? 'Wheel Label Lit' : 'Wheel Label'
            if (ammo[k]) ammo[k]!.style = lit ? 'Wheel Ammo Lit' : 'Wheel Ammo'
        }
        const k = this.highlighted
        const gun = this._guns[k]
        const name = this._hubName, count = this._hubAmmo
        if (name) {
            name.textKey = k === 0 ? 'wheel.unarmed' : ''
            name.text = gun?.displayName ?? ''
        }
        if (count) {
            count.textKey = k === this._wheelEquipped ? 'wheel.inHand' : k === 0 ? 'wheel.holster' : ''
            count.text = gun ? `${gun.ammo} / ${gun.reserve}` : ''
        }
    }

    /** The pointer dot, where the cursor points, showing once it is out of the middle. */
    private _placePointer() {
        const pointer = this._pointer
        if (!pointer) return
        const c = this._wheelCursor
        const len = Math.hypot(c[0], c[1])
        pointer.opacity = Math.min(1, len / Math.max(0.01, this.deadZone))
        const r = this.pointerRadius
        // Screen units run down: the cursor's +y is up.
        const x = len > 1e-4 ? c[0] / len * r : 0, y = len > 1e-4 ? -c[1] / len * r : 0
        pointer.offsetMin = [x - 9, y - 9]
        pointer.offsetMax = [x + 9, y + 9]
    }
}
