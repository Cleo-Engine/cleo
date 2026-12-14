import { mat4, quat, vec3 } from 'gl-matrix';

// ---------------------------------------------------------------------------
// Inertialization: switching what plays without a cross-fade. At the switch, the difference between the pose on
// screen and the new pose (and between how fast each was moving) is kept as an offset per bone; the new pose plays
// at once, with the offset on top, and the offset dies away like a critically damped spring. Nothing pops, nothing
// is half of two poses, and only one pose is sampled a frame, which is what lets a motion-matching character switch
// frames several times a second. Pure.
// ---------------------------------------------------------------------------

/** One bone at the switch: its local rotation and translation, and how fast each is changing (per second). */
export interface BoneMotion {
    r: quat;
    t: vec3;
    /** Angular velocity, scaled axis-angle per second, in the parent's frame. */
    w: vec3;
    v: vec3;
}

/** `ln 2 · 4 / halfLife`: the damping a spring needs for its offset to halve in `halfLife` seconds. */
export function halfLifeToDamping(halfLife: number): number {
    return (4 * Math.LN2) / (halfLife + 1e-5);
}

/**
 * One critically damped spring, decaying toward zero over `dt`, exactly (any `dt`). `x`/`v` are read and written
 * in place, componentwise.
 */
export function decaySpring(x: vec3, v: vec3, halfLife: number, dt: number): void {
    const y = halfLifeToDamping(halfLife) / 2;
    const e = Math.exp(-y * dt);
    for (let i = 0; i < 3; i++) {
        const j1 = v[i] + x[i] * y;
        x[i] = e * (x[i] + j1 * dt);
        v[i] = e * (v[i] - j1 * y * dt);
    }
}

/** `q` as a scaled axis-angle (radians), the short way round. */
export function quatToScaledAxis(out: vec3, q: quat): vec3 {
    let x = q[0], y = q[1], z = q[2], w = q[3];
    if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
    const s = Math.hypot(x, y, z);
    if (s < 1e-9) return vec3.set(out, 2 * x, 2 * y, 2 * z);
    const angle = 2 * Math.atan2(s, w);
    return vec3.set(out, (x / s) * angle, (y / s) * angle, (z / s) * angle);
}

/** A scaled axis-angle as a quaternion. */
export function scaledAxisToQuat(out: quat, v: ArrayLike<number>): quat {
    const angle = Math.hypot(v[0], v[1], v[2]);
    if (angle < 1e-9) return quat.normalize(out, quat.set(out, v[0] / 2, v[1] / 2, v[2] / 2, 1));
    const s = Math.sin(angle / 2) / angle;
    return quat.set(out, v[0] * s, v[1] * s, v[2] * s, Math.cos(angle / 2));
}

/** The angular velocity taking `a` to `b` over `dt` seconds, in the parent's frame (`b = exp(w·dt)·a`). */
export function angularVelocity(out: vec3, a: quat, b: quat, dt: number): vec3 {
    const d = quat.multiply(quat.create(), b, quat.invert(quat.create(), a));
    quatToScaledAxis(out, d);
    return vec3.scale(out, out, dt > 0 ? 1 / dt : 0);
}

interface Offset { xr: vec3; vr: vec3; xt: vec3; vt: vec3 }

/** Below this, in radians and model units, an offset is gone. */
const SETTLED = 1e-4;

/** Per-bone offsets from the last switch, dying away. */
export class Inertializer {
    private readonly offsets = new Map<number, Offset>();
    private readonly q = quat.create(); private readonly qo = quat.create();
    private readonly t = vec3.create(); private readonly s = vec3.create();

    /** True while any offset is still felt. */
    get active(): boolean { return this.offsets.size > 0; }

    /** Drop every offset: the new pose shows as it is. */
    clear(): void { this.offsets.clear(); }

    /**
     * Switch: `from` is each bone as it is on screen now (offset included), `to` the same bone in the new source.
     * Bones in only one of them are left as they are.
     */
    begin(from: ReadonlyMap<number, BoneMotion>, to: ReadonlyMap<number, BoneMotion>): void {
        this.offsets.clear();
        const d = quat.create();
        for (const [node, a] of from) {
            const b = to.get(node);
            if (!b) continue;
            const o: Offset = { xr: vec3.create(), vr: vec3.create(), xt: vec3.create(), vt: vec3.create() };
            quat.multiply(d, a.r, quat.invert(d, b.r));
            quatToScaledAxis(o.xr, d);
            vec3.sub(o.vr, a.w, b.w);
            vec3.sub(o.xt, a.t, b.t);
            vec3.sub(o.vt, a.v, b.v);
            this.offsets.set(node, o);
        }
    }

    /** Let the offsets die away over `dt` seconds. */
    update(dt: number, halfLife: number): void {
        if (!(dt > 0)) return;
        for (const [node, o] of this.offsets) {
            decaySpring(o.xr, o.vr, halfLife, dt);
            decaySpring(o.xt, o.vt, halfLife, dt);
            if (vec3.length(o.xr) < SETTLED && vec3.length(o.vr) < SETTLED && vec3.length(o.xt) < SETTLED && vec3.length(o.vt) < SETTLED) this.offsets.delete(node);
        }
    }

    /** A bone's offset rotation and translation now, or null when it has none. */
    offsetOf(node: number): { r: quat; t: vec3 } | null {
        const o = this.offsets.get(node);
        return o ? { r: scaledAxisToQuat(quat.create(), o.xr), t: vec3.clone(o.xt) } : null;
    }

    /** Its offset's angular and linear velocity now, for a switch made while this one is still dying away. */
    offsetVelocity(node: number): { w: vec3; v: vec3 } | null {
        const o = this.offsets.get(node);
        return o ? { w: vec3.clone(o.vr), v: vec3.clone(o.vt) } : null;
    }

    /** `local` with the bone's offset on top, into `out` (which may be `local`). Untouched when it has none. */
    apply(node: number, local: mat4, out: mat4): mat4 {
        const o = this.offsets.get(node);
        if (!o) return out === local ? out : mat4.copy(out, local);
        mat4.getScaling(this.s, local);
        mat4.getTranslation(this.t, local);
        // getRotation needs the scale divided out first.
        const m = mat4.clone(local);
        for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) m[c * 4 + k] /= this.s[c] || 1;
        mat4.getRotation(this.q, m);
        quat.normalize(this.q, this.q);
        scaledAxisToQuat(this.qo, o.xr);
        quat.multiply(this.q, this.qo, this.q);
        vec3.add(this.t, this.t, o.xt);
        return mat4.fromRotationTranslationScale(out, quat.normalize(this.q, this.q), this.t, this.s);
    }
}
