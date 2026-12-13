import { UIRootNode } from 'cleo'
import type { UIPanelNode, UITextNode } from 'cleo'
import { child } from 'cleo/decorators'
import type SandboxWeaponWheelNode from '@/UI/Scripts/SandboxWeaponWheel'
import type { WheelGun } from '@/UI/Scripts/SandboxWeaponWheel'

/** What the player tells its HUD each frame: plain facts, no widget. */
export interface HudFacts {
    /** How far a weapon is out (0 none, 1 in the hands), and how far it is aimed from the hip (0..1). */
    out: number
    aim: number
    /** First person, and how far down the sights (0..1). */
    firstPerson: boolean
    ads: number
    /** The weapon in the hands has sights its viewmodel aims down (its aim clips): the crosshair gives way to them. */
    sights: boolean
    sprinting: boolean
    /** The shot's spread now and the camera's field of view, degrees. */
    spread: number
    fov: number
    /** The weapon to count, or null (none in the hands, or in a car). */
    gun: WheelGun | null
    reloading: boolean
}

/**
 * The player's HUD: everything the player reads on the screen while playing. Attach to the **HUD** canvas under the
 * player's Character (every copy of the Player template has its own). Its parent's script (SandboxPlayer) calls it, and
 * nothing else writes its widgets:
 *
 *   HUD                 THIS script: a screen canvas
 *   ├─ Crosshair        where a shot goes; its four ticks as far out as the shot spreads (`show`)
 *   ├─ Ammunition       the magazine, the reserve and the weapon's name, while a weapon is in the hands (`show`)
 *   ├─ Reloading        while it reloads (`show`)
 *   └─ Weapon Wheel     SandboxWeaponWheel, opened, pointed and closed through `openWheel`, `steerWheel`, `closeWheel`
 */
export default class SandboxHudNode extends UIRootNode {
    @child('Crosshair')
    private _crosshair?: UIPanelNode
    @child('Crosshair/Crosshair Top')
    private _tickTop?: UIPanelNode
    @child('Crosshair/Crosshair Bottom')
    private _tickBottom?: UIPanelNode
    @child('Crosshair/Crosshair Left')
    private _tickLeft?: UIPanelNode
    @child('Crosshair/Crosshair Right')
    private _tickRight?: UIPanelNode
    @child('Ammunition')
    private _ammunition?: UIPanelNode
    @child('Ammunition/Ammo')
    private _ammo?: UITextNode
    @child('Ammunition/Reserve')
    private _reserve?: UITextNode
    @child('Ammunition/Weapon Name')
    private _weaponName?: UITextNode
    @child('Reloading')
    private _reloading?: UITextNode
    @child('Weapon Wheel')
    private _wheel?: SandboxWeaponWheelNode
    /** The crosshair's gap as last laid out, pixels. */
    private _gap: number = -1

    /**
     * Each frame: the crosshair (shown with a weapon out, brighter aimed, its ticks as far out as the shot spreads; gone
     * down the sights and at a sprint in first person), the ammunition and the reload.
     */
    public show(facts: HudFacts) {
        const crosshair = this._crosshair
        if (crosshair) {
            const fp = facts.firstPerson
            const sighted = fp && facts.ads > 0.6 && facts.sights
            crosshair.opacity = sighted || (fp && facts.sprinting) ? 0 : facts.out * (fp ? 0.9 : 0.5 + 0.5 * facts.aim)
            // Pixels from the middle: the spread's angle at the screen's scale (1080 px over the field of view).
            const perDegree = 540 / Math.tan(facts.fov * Math.PI / 360) * Math.PI / 180
            this._layTicks(Math.round(4 + facts.spread * perDegree))
        }
        const gun = facts.gun
        const ammunition = this._ammunition
        if (ammunition && ammunition.visible !== !!gun) ammunition.visible = !!gun
        if (gun) {
            if (this._ammo) this._ammo.text = String(gun.ammo)
            if (this._reserve) this._reserve.text = `/ ${gun.reserve}`
            if (this._weaponName) this._weaponName.text = gun.displayName
        }
        const reloading = !!gun && facts.reloading
        const reload = this._reloading
        if (reload && reload.visible !== reloading) reload.visible = reloading
    }

    /** The crosshair's four ticks, `gap` pixels out from the middle; laid out only when it changes. */
    private _layTicks(gap: number) {
        if (gap === this._gap) return
        this._gap = gap
        const top = this._tickTop, bottom = this._tickBottom, left = this._tickLeft, right = this._tickRight
        if (top) { top.offsetMin = [-1, -gap - 7]; top.offsetMax = [1, -gap] }
        if (bottom) { bottom.offsetMin = [-1, gap]; bottom.offsetMax = [1, gap + 7] }
        if (left) { left.offsetMin = [-gap - 7, -1]; left.offsetMax = [-gap, 1] }
        if (right) { right.offsetMin = [gap, -1]; right.offsetMax = [gap + 7, 1] }
    }

    // ----- the weapon wheel: the player opens it, points it and closes it here -------------------------------------

    /** Open the wheel on `current`, its slots showing `guns` (the pistol, the rifle, the shotgun; null for none). */
    public openWheel(current: number, guns: (WheelGun | null)[]) {
        this._wheel?.openWheel(current, guns)
    }

    /** Point it: this frame's Look vector, and whether a stick drove it. */
    public steerWheel(x: number, y: number, stick: boolean) {
        this._wheel?.steer(x, y, stick)
    }

    /** Close it; the weapon it points at, or null without a wheel. */
    public closeWheel(): number | null {
        return this._wheel ? this._wheel.closeWheel() : null
    }
}
