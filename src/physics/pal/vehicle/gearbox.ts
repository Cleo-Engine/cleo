import type { NormalizedVehicle } from './vehicleDesc';

/**
 * Jolt's automatic gearbox (WheeledVehicleController's), for the vehicles that keep their own drivetrain: the Bullet
 * ports' (raycastDrive.ts) and the jointed one's (jointedVehicle.ts). Into first or reverse with the throttle's sign,
 * up past the shift-up RPM and down below the shift-down one. A change cuts the clutch for its switch time, lets it
 * bite over the release time, and holds the next change off for the latency.
 */
export class Gearbox {
    /** The gear engaged: 1, 2, … forward, -1 reverse, 0 neutral. */
    public gear = 0;
    /** 0 .. 1: how much of the engine's torque the clutch passes. */
    public clutch = 1;
    private _target = 0;
    private _switchLeft = 0;
    private _releaseLeft = 0;
    private _latencyLeft = 0;

    constructor(private readonly _vehicle: NormalizedVehicle) {}

    /** The ratio of `gear` (0 in neutral; negative in reverse). */
    public ratio(gear: number): number {
        const t = this._vehicle.transmission;
        if (gear > 0) return t.gearRatios[gear - 1];
        if (gear < 0) return t.reverseGearRatios[-gear - 1];
        return 0;
    }

    /** Advance by `dt`: the clutch, and a change the throttle, the RPM and the upshift gate call for. */
    public update(dt: number, forward: number, rpm: number, canShiftUp: boolean): void {
        const t = this._vehicle.transmission;
        if (this._switchLeft > 0) {
            this._switchLeft -= dt;
            this.clutch = 0;
            if (this._switchLeft <= 0) {
                this.gear = this._target;
                this._releaseLeft = t.clutchReleaseTime;
            }
        } else if (this._releaseLeft > 0) {
            this._releaseLeft = Math.max(0, this._releaseLeft - dt);
            this.clutch = t.clutchReleaseTime > 0 ? 1 - this._releaseLeft / t.clutchReleaseTime : 1;
        } else {
            this.clutch = 1;
        }
        this._latencyLeft -= dt;
        if (this._switchLeft > 0) return;
        if (forward > 0 && this._target <= 0) this._switchTo(1);
        else if (forward < 0 && this._target >= 0) this._switchTo(-1);
        else if (this._target > 0 && this._latencyLeft <= 0 && this._releaseLeft <= 0) {
            if (rpm > t.shiftUpRpm && this._target < t.gearRatios.length && canShiftUp) this._switchTo(this._target + 1);
            else if (rpm < t.shiftDownRpm && this._target > 1) this._switchTo(this._target - 1);
        }
    }

    private _switchTo(gear: number): void {
        const t = this._vehicle.transmission;
        this._target = gear;
        this._latencyLeft = t.switchTime + t.clutchReleaseTime + t.switchLatency;
        // Out of neutral, or with no switch time, the gear goes straight in.
        if (this.gear === 0 || t.switchTime <= 0) {
            this.gear = gear;
            this._releaseLeft = t.clutchReleaseTime;
            return;
        }
        this._switchLeft = t.switchTime;
        this.clutch = 0;
    }
}
