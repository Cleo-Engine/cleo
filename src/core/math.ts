import { mat3, mat4, quat, vec3 } from "gl-matrix";

/**
 * The engine's math in one module: scalar helpers, finite guards, interpolation and damping, angles, seeded
 * random and noise generators, keyed curves, normalized curves and gradients, splines, tuple vector and
 * quaternion helpers, and geometric intersection and closest-point tests. Scripts reach all of it as
 * `MathUtils.*`.
 *
 * A LEAF: it must keep importing nothing but gl-matrix, so the unit suite can use it without a GL context
 * and any module can import it without risking a cycle. It holds no state between calls either; the few
 * module-level vectors below are scratch that every call writes before it reads.
 *
 * Angles are DEGREES unless a name says otherwise (`quatAngle` is radians), matching `quat.fromEuler` and
 * `Node.setRotation` / `rotateX/Y/Z`. Several functions are the CPU twins of WGSL (`smoothstep`, `hash12`,
 * `valueNoise`, the wind noise, the octahedral map); each says which, and they are kept operation for
 * operation so the parity tests that pin them keep holding.
 */

// =================================================================================================
// Constants and scalar helpers
// =================================================================================================

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(value: number, min: number, max: number): number {
    return value < min ? min : value > max ? max : value;
}

/**
 * `clamp(v, 0, 1)`. Written as `clamp` is, so NaN passes through unchanged and -0 stays -0; compose it
 * with {@link finiteOr} where a non-finite value must become a number.
 */
export function clamp01(v: number): number {
    return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `v` clamped to [lo, hi]; `fallback` when it is not a finite number (a hand-edited or old save). */
export function clampFinite(v: number, lo: number, hi: number, fallback: number): number {
    return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

export function lerp(a: number, b: number, t: number): number {
    return a + (b - a) * t;
}

/** `smoothstep` with WGSL's semantics, including the degenerate edge0 == edge1 case the WGSL avoids. */
export function smoothstep(e0: number, e1: number, x: number): number {
    if (e1 === e0) return x < e0 ? 0 : 1;
    const t = clamp01((x - e0) / (e1 - e0));
    return t * t * (3 - 2 * t);
}

/**
 * Cubic Hermite from `p0` (s = 0) to `p1` (s = 1), leaving with slope `m0` and arriving with `m1`. The
 * slopes are per unit of `s`, so a curve keyed in time scales its dv/dt tangents by the segment's span
 * before passing them in.
 */
export function hermite(p0: number, m0: number, p1: number, m1: number, s: number): number {
    const s2 = s * s, s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * p0 + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * p1 + (s3 - s2) * m1;
}

// =================================================================================================
// Finite guards
//
// The tolerant readers of authored and saved data take a number only when it is one: a missing field, a
// string, NaN or an infinity falls back instead of poisoning everything computed from it.
// =================================================================================================

/** `v` when it is a finite number, else `fallback`. */
export function finiteOr(v: unknown, fallback: number): number {
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

/** `v` when it is a finite number, else undefined: for optional fields, where absent means "the default". */
export function finiteOrUndefined(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** The first index of ascending `sorted` whose value is >= `value` (`sorted.length` when none is). A binary search. */
export function lowerBound(sorted: ArrayLike<number>, value: number): number {
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (sorted[mid] < value) lo = mid + 1; else hi = mid;
    }
    return lo;
}

/** `v` when it is a finite number no less than 0, else `fallback`: for tuning that cannot be negative. */
export function nonNegativeOr(v: unknown, fallback: number): number {
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
}

// =================================================================================================
// Shading conversions
// =================================================================================================

/**
 * Roughness from a Phong exponent: 1 - sqrt(Ns / 1000), Ns clamped to 0..1000. How an OBJ's `Ns` and a
 * Blinn-Phong `shininess` become PBR roughness (shininess 32 gives about 0.82).
 */
export function roughnessFromShininess(ns: number): number {
    const n = Math.min(1000, Math.max(0, ns));
    return 1 - Math.sqrt(n / 1000);
}

// =================================================================================================
// Interpolation, easing and damping
// =================================================================================================

/**
 * Frame-rate-independent exponential approach: the fraction of the remaining distance covered depends
 * on elapsed time, not on how many times this was called. `lambda` is a rate in 1/seconds — larger is
 * snappier.
 */
export function damp(current: number, target: number, lambda: number, dt: number): number {
    if (dt <= 0) return current;
    if (!(lambda > 0)) return target;           // 0, negative or NaN => rigid
    if (!isFinite(lambda)) return target;
    return target + (current - target) * Math.exp(-lambda * dt);
}

/**
 * `damp` authored as a time constant in seconds: the value covers ~63% of the remaining distance per
 * `seconds`. `seconds <= 0` means rigid/instant.
 */
export function dampTime(current: number, target: number, seconds: number, dt: number): number {
    return seconds > 1e-6 ? damp(current, target, 1 / seconds, dt) : target;
}

export function dampVec3(out: vec3, current: vec3, target: vec3, lambda: number, dt: number): vec3 {
    out[0] = damp(current[0], target[0], lambda, dt);
    out[1] = damp(current[1], target[1], lambda, dt);
    out[2] = damp(current[2], target[2], lambda, dt);
    return out;
}

/** Per-axis time constants: each component gets its own `seconds`. */
export function dampVec3Time(out: vec3, current: vec3, target: vec3, seconds: vec3, dt: number): vec3 {
    out[0] = dampTime(current[0], target[0], seconds[0], dt);
    out[1] = dampTime(current[1], target[1], seconds[1], dt);
    out[2] = dampTime(current[2], target[2], seconds[2], dt);
    return out;
}

/**
 * Frame-rate-independent approach toward `target`, authored as a time constant in seconds. `seconds <= 0`
 * is instant, and `dt <= 0` never moves — a paused frame must not advance a smoothed value.
 *
 * Delegates to `dampTime` so smoothing here and camera smoothing elsewhere in the engine cannot drift
 * apart in their definition of "0.1 seconds".
 */
export function smoothToward(current: number, target: number, seconds: number, dt: number): number {
    if (!(seconds > 1e-6)) return target;
    if (!(dt > 0)) return current;
    return dampTime(current, target, seconds, dt);
}

/**
 * Response curve: `|v| ** exponent`, sign preserved. An exponent above 1 gives finer control near
 * centre (the usual choice for aiming); below 1 makes it twitchier. Exponent 1 is the identity, and a
 * non-positive or non-finite exponent is treated as 1 rather than producing infinities.
 */
export function applyCurve(value: number, exponent: number): number {
    if (!(exponent > 0) || !Number.isFinite(exponent) || exponent === 1) return value;
    const magnitude = Math.abs(value);
    return (value < 0 ? -1 : 1) * Math.pow(magnitude, exponent);
}

/** A mutable 2D value as a plain tuple: nothing that takes one needs a vec2's allocation. */
export type Vec2Tuple = [number, number];

/**
 * Scale a vector to unit length, or leave it alone if it is already inside the unit disc.
 *
 * The `[0, 0]` case returning `[0, 0]` rather than NaN is the whole reason this is a named function and
 * not an inline division. The clamp-rather-than-stretch behaviour is what makes a WASD diagonal (length
 * √2) come out the same speed as a cardinal, without also amplifying a gently-pushed analog stick to
 * full tilt — that distinction is exactly what the old controller got wrong.
 */
export function normalizeVec2(out: Vec2Tuple, x: number, y: number): Vec2Tuple {
    const magnitude = Math.hypot(x, y);
    if (magnitude <= 1e-9 || magnitude <= 1) {
        out[0] = magnitude <= 1e-9 ? 0 : x;
        out[1] = magnitude <= 1e-9 ? 0 : y;
        return out;
    }
    out[0] = x / magnitude;
    out[1] = y / magnitude;
    return out;
}

// =================================================================================================
// Angles
//
// The engine's handedness: forward at yaw θ is `(sin θ, 0, cos θ)`, so raising θ swings forward from +Z
// toward +X, and RIGHT is `forward × up`, which is `(-cos θ, 0, sin θ)` — -X at yaw 0, not +X.
// =================================================================================================

/**
 * Wraps a value into the half-open window (-span/2, span/2] centred on zero — the generic form of
 * {@link wrapDegrees}. A non-positive or non-finite span means "not cyclic": the value passes through
 * untouched, so an unchecked user-authored axis range is safe to pass.
 */
export function wrapSpan(value: number, span: number): number {
    if (!(span > 0) || !isFinite(span)) return value;
    const half = span / 2;
    let v = value % span;
    if (v > half) v -= span;
    else if (v <= -half) v += span;
    return v;
}

/** Wraps an angle into (-180, 180]. */
export function wrapDegrees(degrees: number): number {
    return wrapSpan(degrees, 360);
}

/**
 * The shortest signed rotation equivalent to `degrees`, in (-180, 180]: pass a difference of two yaws
 * (`shortestAngle(to - from)`) to get the step from one to the other. The same wrap as
 * {@link wrapDegrees}, under the name the control layer has always used.
 */
export function shortestAngle(degrees: number): number {
    return wrapDegrees(degrees);
}

/** Shortest signed step from `from` to `to` on a circle of circumference `span`. */
export function deltaWrapped(from: number, to: number, span: number): number {
    return wrapSpan(to - from, span);
}

/** Shortest signed rotation from `from` to `to`, in (-180, 180]. */
export function deltaAngleDeg(from: number, to: number): number {
    return deltaWrapped(from, to, 360);
}

/**
 * `dampTime` along the SHORTEST arc of a cycle of circumference `span`. The result is NOT re-wrapped
 * into the window: it stays in whatever range the caller's `current` was expressed in.
 */
export function dampWrapped(current: number, target: number, span: number, seconds: number, dt: number): number {
    const delta = deltaWrapped(current, target, span);
    if (!(seconds > 1e-6)) return current + delta;
    if (dt <= 0) return current;
    return current + delta * (1 - Math.exp(-dt / seconds));
}

/** `dampTime` along the SHORTEST arc, so a yaw crossing +/-180 takes the two-degree step, not -358. */
export function dampAngleDeg(current: number, target: number, seconds: number, dt: number): number {
    return wrapDegrees(dampWrapped(current, target, 360, seconds, dt));
}

/** Unit forward for a world yaw in degrees. */
export function forwardFromYaw(out: vec3, yawDeg: number): vec3 {
    const r = yawDeg * DEG2RAD;
    return vec3.set(out, Math.sin(r), 0, Math.cos(r));
}

/** Unit right for a world yaw in degrees — `forward × up`. */
export function rightFromYaw(out: vec3, yawDeg: number): vec3 {
    const r = yawDeg * DEG2RAD;
    return vec3.set(out, -Math.cos(r), 0, Math.sin(r));
}

/**
 * An upright pose: a position and a yaw about +Y, `[x, y, z, yawDegrees]` (yaw as in {@link forwardFromYaw}). The
 * frame a standing character, a seat or a door point is placed in.
 */
export type YawPose = [number, number, number, number];

/** `v` turned by `yawDeg` about +Y (the engine's yaw: 0 faces +Z, 90 faces +X). */
export function rotateByYaw(x: number, y: number, z: number, yawDeg: number): [number, number, number] {
    const r = yawDeg * DEG2RAD, c = Math.cos(r), s = Math.sin(r);
    return [x * c + z * s, y, -x * s + z * c];
}

/** `a` then `b`: the pose `b` (given in `a`'s frame) in `a`'s parent frame. */
export function yawPoseMul(a: Readonly<YawPose>, b: Readonly<YawPose>): YawPose {
    const [x, y, z] = rotateByYaw(b[0], b[1], b[2], a[3]);
    return [a[0] + x, a[1] + y, a[2] + z, wrapDegrees(a[3] + b[3])];
}

/** The inverse pose: `yawPoseMul(a, yawPoseInvert(a))` is the identity. */
export function yawPoseInvert(a: Readonly<YawPose>): YawPose {
    const [x, y, z] = rotateByYaw(-a[0], -a[1], -a[2], -a[3]);
    return [x, y, z, wrapDegrees(-a[3])];
}

/** Between two poses: the position straight, the yaw the short way round. */
export function yawPoseLerp(a: Readonly<YawPose>, b: Readonly<YawPose>, t: number): YawPose {
    return [
        a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t,
        wrapDegrees(a[3] + deltaAngleDeg(a[3], b[3]) * t),
    ];
}

/**
 * The world yaw of a planar direction, in DEGREES -- the inverse of Cleo's
 * `forward = (sin θ, 0, cos θ)`, and therefore `atan2(x, z)`, not the `atan2(z, x)` reflex.
 *
 * Agrees exactly with `Node.planarAngle` and with `intentFromDesired`'s `aimYaw`, so a value from here
 * can go straight into `setRotation([0, a, 0])`.
 */
export function yawFromDirection(x: number, z: number): number {
    return Math.atan2(x, z) * RAD2DEG;
}

/**
 * The unit direction a yaw and a pitch (degrees) face: a node's forward (+Z) turned by them, positive pitch DOWN, as
 * a camera rig's `yaw` / `pitch` read. The inverse of {@link aimFromDirection}. Written into `out`.
 */
export function directionFromAim(out: number[] | vec3, yawDeg: number, pitchDeg: number): number[] | vec3 {
    const y = yawDeg * DEG2RAD, p = pitchDeg * DEG2RAD;
    const c = Math.cos(p);
    out[0] = Math.sin(y) * c;
    out[1] = -Math.sin(p);
    out[2] = Math.cos(y) * c;
    return out;
}

/**
 * A unit direction at most `coneDeg` degrees off `dir` (unit), spread evenly over the cone's disc: a shot's spread.
 * `random` draws in [0, 1) (Math.random by default; a seeded one makes it repeatable). Written into `out`.
 */
export function randomInCone(out: number[] | vec3, dir: ArrayLike<number>, coneDeg: number, random: () => number = Math.random): number[] | vec3 {
    const angle = Math.sqrt(random()) * coneDeg * DEG2RAD;
    const roll = random() * Math.PI * 2;
    // Two directions square to `dir`.
    const ux = Math.abs(dir[1]) > 0.95 ? 1 : 0, uy = Math.abs(dir[1]) > 0.95 ? 0 : 1;
    let rx = dir[1] * 0 - dir[2] * uy, ry = dir[2] * ux - dir[0] * 0, rz = dir[0] * uy - dir[1] * ux;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl; ry /= rl; rz /= rl;
    const vx = ry * dir[2] - rz * dir[1], vy = rz * dir[0] - rx * dir[2], vz = rx * dir[1] - ry * dir[0];
    const s = Math.sin(angle), c = Math.cos(angle), a = Math.cos(roll) * s, b = Math.sin(roll) * s;
    const x = dir[0] * c + rx * a + vx * b, y = dir[1] * c + ry * a + vy * b, z = dir[2] * c + rz * a + vz * b;
    const l = Math.hypot(x, y, z) || 1;
    out[0] = x / l; out[1] = y / l; out[2] = z / l;
    return out;
}

/**
 * Yaw/pitch that make a node's forward (+Z, per `Node.worldForward`) point along `direction`, which
 * need not be normalized. forward = (cos(p)*sin(y), -sin(p), cos(p)*cos(y)), so positive pitch is DOWN.
 */
export function aimFromDirection(direction: vec3): { yaw: number, pitch: number } {
    const len = Math.hypot(direction[0], direction[1], direction[2]);
    if (len < 1e-9) return { yaw: 0, pitch: 0 };

    const dx = direction[0] / len, dy = direction[1] / len, dz = direction[2] / len;
    return {
        yaw: Math.atan2(dx, dz) * RAD2DEG,
        pitch: -Math.asin(clamp(dy, -1, 1)) * RAD2DEG,
    };
}

/**
 * Split a vector into its component perpendicular to gravity and its signed component along gravity-up.
 * `vertical` is positive when rising. Gravity-relative, not Y-relative.
 */
export function planarSplit(v: vec3, up: vec3): { planar: vec3; vertical: number } {
    const vertical = vec3.dot(v, up);
    const planar = vec3.create();
    vec3.scaleAndAdd(planar, v, up, -vertical);
    return { planar, vertical };
}

/**
 * A reference axis lying in the plane perpendicular to `up`, against which planar angles are measured.
 * World +Z projected onto the plane, so under standard gravity angles reduce to `atan2(x, z)` — the
 * engine's yaw convention. Falls back to +X when gravity runs along Z and the projection is degenerate.
 */
function planarReference(up: vec3): vec3 {
    const ref = vec3.create();
    const z = vec3.fromValues(0, 0, 1);
    vec3.scaleAndAdd(ref, z, up, -vec3.dot(z, up));
    if (vec3.length(ref) < 1e-4) {
        const x = vec3.fromValues(1, 0, 0);
        vec3.scaleAndAdd(ref, x, up, -vec3.dot(x, up));
    }
    vec3.normalize(ref, ref);
    return ref;
}

/**
 * Signed angle from `from` to `to` around `up`, in DEGREES, wrapped to (-180, 180]. Both vectors are
 * flattened onto the plane first; returns 0 when either flattens to nothing.
 */
export function signedAngleBetween(from: vec3, to: vec3, up: vec3): number {
    const a = planarSplit(from, up).planar;
    const b = planarSplit(to, up).planar;
    if (vec3.length(a) < 1e-6 || vec3.length(b) < 1e-6) return 0;
    vec3.normalize(a, a);
    vec3.normalize(b, b);
    const cross = vec3.create();
    vec3.cross(cross, a, b);
    return Math.atan2(vec3.dot(cross, up), vec3.dot(a, b)) * 180 / Math.PI;
}

/**
 * {@link signedAngleBetween} without allocating, for per-frame, per-joint use: the signed angle from `from` to
 * `to` about `up` (unit), in DEGREES, both flattened onto the plane first. 0 when either flattens to nothing.
 */
export function planarSignedAngle(from: ArrayLike<number>, to: ArrayLike<number>, up: ArrayLike<number>): number {
    const fu = from[0] * up[0] + from[1] * up[1] + from[2] * up[2];
    const tu = to[0] * up[0] + to[1] * up[1] + to[2] * up[2];
    const ax = from[0] - up[0] * fu, ay = from[1] - up[1] * fu, az = from[2] - up[2] * fu;
    const bx = to[0] - up[0] * tu, by = to[1] - up[1] * tu, bz = to[2] - up[2] * tu;
    if (ax * ax + ay * ay + az * az < 1e-12 || bx * bx + by * by + bz * bz < 1e-12) return 0;
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    return Math.atan2(cx * up[0] + cy * up[1] + cz * up[2], ax * bx + ay * by + az * bz) * RAD2DEG;
}

/**
 * Split a velocity into how fast it travels ALONG a facing and how fast it slides ACROSS it. Both signed;
 * `forward` is negative when backpedalling. The lateral axis is `up x forward`, so `atan2(lateral, forward)`
 * in degrees equals {@link signedAngleBetween}`(forward, v, up)` and positive lateral is LEFT under standard
 * gravity. Both vectors are flattened onto the plane first; returns zeros if `forward` flattens to nothing.
 */
export function facingComponents(v: vec3, forward: vec3, up: vec3): { forward: number; lateral: number } {
    const f = planarSplit(forward, up).planar;
    if (vec3.length(f) < 1e-6) return { forward: 0, lateral: 0 };
    vec3.normalize(f, f);

    const l = vec3.create();
    vec3.cross(l, up, f);
    if (vec3.length(l) < 1e-6) return { forward: 0, lateral: 0 };
    vec3.normalize(l, l);

    const planar = planarSplit(v, up).planar;
    return { forward: vec3.dot(planar, f), lateral: vec3.dot(planar, l) };
}

/**
 * Absolute heading of a direction in the plane perpendicular to gravity, in DEGREES. Same convention as a
 * node's yaw — under standard gravity exactly `atan2(x, z)` — so it can be passed to `setRotation`.
 */
export function headingAngle(dir: vec3, up: vec3): number {
    return signedAngleBetween(planarReference(up), dir, up);
}

/** The angle between two unit directions, degrees. */
export function angleBetween(a: ArrayLike<number>, b: ArrayLike<number>): number {
    const d = Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
    return Math.acos(d) * 180 / Math.PI;
}

/** The angle of a unit quaternion, in radians. `acos(|w|)` is the half-angle. */
export function quatAngle(q: quat): number {
    return 2 * Math.acos(Math.min(1, Math.abs(q[3])));
}

/** Rotation of a unit quaternion in degrees (0 = identity). */
export function quatAngleDeg(q: quat): number {
    return Math.acos(Math.min(1, Math.abs(q[3]))) * 2 * 180 / Math.PI;
}

/**
 * Inverse of `quat.fromEuler` in DEGREES. The mapping is many-to-one, so the guarantee is only that
 * feeding the result back through `quat.fromEuler` reproduces the same *orientation*.
 *
 * Despite gl-matrix naming the order "zyx", `quat.fromEuler(q, x, y, z)` composes as
 * `Rz(z) * Ry(y) * Rx(x)`, so the singular orientation is **yaw = +/-90 degrees**, not pitch. At that
 * pole roll is pinned to 0 and the whole rotation is folded into pitch.
 */
export function eulerFromQuatDeg(out: vec3, q: quat): vec3 {
    const x = q[0], y = q[1], z = q[2], w = q[3];

    // Rotation-matrix terms (R[row][col]) expanded straight from the quaternion.
    const sinYaw = clamp(2 * (w * y - x * z), -1, 1);        // = -R20

    if (Math.abs(sinYaw) > 0.9999985) {                      // ~89.9 degrees: gimbal lock
        out[0] = Math.atan2(2 * (w * x - y * z), 1 - 2 * (x * x + z * z)) * RAD2DEG;  // atan2(-R12, R11)
        out[1] = Math.asin(sinYaw) * RAD2DEG;
        out[2] = 0;
    } else {
        out[0] = Math.atan2(2 * (y * z + w * x), 1 - 2 * (x * x + y * y)) * RAD2DEG;  // atan2(R21, R22)
        out[1] = Math.asin(sinYaw) * RAD2DEG;
        out[2] = Math.atan2(2 * (x * y + w * z), 1 - 2 * (y * y + z * z)) * RAD2DEG;  // atan2(R10, R00)
    }
    return out;
}

// =================================================================================================
// Random, hash and noise generators
//
// Every generator here is deterministic for its inputs: the same seed scatters the same foliage, erodes
// the same terrain and draws the same sprite sheet on every machine and every run.
// =================================================================================================

/** Integer hash -> [-1, 1]. Deterministic, allocation-free. */
function hash1(i: number, seed: number): number {
    let h = (i | 0) ^ (seed | 0);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
    h = h ^ (h >>> 16);
    return ((h >>> 0) / 0xffffffff) * 2 - 1;
}

/** Smoothed, continuous 1-D value noise in [-1, 1]. Deterministic for a given (x, seed). */
export function noise1(x: number, seed: number = 0): number {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);              // smoothstep
    return lerp(hash1(i, seed), hash1(i + 1, seed), u);
}

/** Fractal sum of `noise1` octaves — more detail per sample, still in [-1, 1]. */
export function fbm1(x: number, seed: number = 0, octaves: number = 3): number {
    let sum = 0;
    let amplitude = 1;
    let total = 0;
    let frequency = 1;
    for (let o = 0; o < octaves; o++) {
        sum += noise1(x * frequency, seed + o * 131) * amplitude;
        total += amplitude;
        amplitude *= 0.5;
        frequency *= 2;
    }
    return total > 0 ? sum / total : 0;
}

/** Deterministic 0..1 PRNG (mulberry32), for tests and for a reproducible erosion pass. */
export function seededRandom(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/** A seeded linear congruential stream in [0, 1): the same sheet on every machine, every run. */
export function lcgRandom(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
    };
}

/**
 * The cells of a straight line from (c0, r0) to (c1, r1), both ends included, in order: Bresenham's line, so each step
 * moves to one of the eight neighbours and no cell is skipped. What a tile brush walks between two pointer samples, so
 * a fast stroke leaves no gaps.
 */
export function gridLine(c0: number, r0: number, c1: number, r1: number): [number, number][] {
    const out: [number, number][] = [];
    const dc = Math.abs(c1 - c0), dr = -Math.abs(r1 - r0);
    const sc = c0 < c1 ? 1 : -1, sr = r0 < r1 ? 1 : -1;
    let err = dc + dr;
    let c = c0, r = r0;
    for (;;) {
        out.push([c, r]);
        if (c === c1 && r === r1) return out;
        const e2 = 2 * err;
        if (e2 >= dr) { err += dr; c += sc; }
        if (e2 <= dc) { err += dc; r += sr; }
    }
}


/**
 * A baked view's image axes (`right`, `up`: unit, square to the view's direction) turned onto a card square to
 * `toEye` (`cardRight`: the card's right, unit and square to `toEye`; the card's up is `toEye x cardRight`): the
 * turn in the card's plane that best carries the view's image onto the card's, with height (+Y) counting `upright`
 * times as much as breadth, so an upright subject (a plume, a trunk) stays upright in every view. The card's own axes
 * for the view the camera looks along; near the top, views turn with the world. The CPU twin of the multi-view
 * particle and impostor shaders (`particleViewCardUv`, `frameCardUv`), operation for operation.
 */
export function viewAxesOnCard(right: ArrayLike<number>, up: ArrayLike<number>, toEye: ArrayLike<number>, cardRight: ArrayLike<number>,
                               upright = 1): [[number, number, number], [number, number, number]] {
    const rl = Math.hypot(cardRight[0], cardRight[1], cardRight[2]) || 1;
    const rcx = cardRight[0] / rl, rcy = cardRight[1] / rl, rcz = cardRight[2] / rl;
    // uc = toEye x rc
    const ucx = toEye[1] * rcz - toEye[2] * rcy, ucy = toEye[2] * rcx - toEye[0] * rcz, ucz = toEye[0] * rcy - toEye[1] * rcx;
    const a = rcx * right[0] + upright * rcy * right[1] + rcz * right[2] + ucx * up[0] + upright * ucy * up[1] + ucz * up[2];
    const b = ucx * right[0] + upright * ucy * right[1] + ucz * right[2] - (rcx * up[0] + upright * rcy * up[1] + rcz * up[2]);
    const l = Math.hypot(a, b);
    const c = l > 1e-6 ? a / l : 1, s = l > 1e-6 ? b / l : 0;
    return [[c * rcx + s * ucx, c * rcy + s * ucy, c * rcz + s * ucz], [c * ucx - s * rcx, c * ucy - s * rcy, c * ucz - s * rcz]];
}

/**
 * Whether a polygon (flat xy pairs, either winding) is convex: at least three corners, every corner turning the same
 * way (a straight one is allowed), and going round once, so a star that turns one way twice is not.
 */
export function isConvexPolygon(points: ArrayLike<number>): boolean {
    const n = Math.floor(points.length / 2);
    if (n < 3) return false;
    let sign = 0;
    let turned = 0;
    for (let i = 0; i < n; i++) {
        const a = i, b = (i + 1) % n, c = (i + 2) % n;
        const ux = points[b * 2] - points[a * 2], uy = points[b * 2 + 1] - points[a * 2 + 1];
        const vx = points[c * 2] - points[b * 2], vy = points[c * 2 + 1] - points[b * 2 + 1];
        if ((ux === 0 && uy === 0) || (vx === 0 && vy === 0)) return false;
        const z = ux * vy - uy * vx;
        turned += Math.atan2(z, ux * vx + uy * vy);
        if (Math.abs(z) < 1e-12) continue;
        const s = Math.sign(z);
        if (sign === 0) sign = s;
        else if (s !== sign) return false;
    }
    return sign !== 0 && Math.abs(Math.abs(turned) - 2 * Math.PI) < 1e-6;
}

/**
 * A convex outline (flat xy pairs, in order) cut down to at most `max` corners, each time dropping the corner whose
 * triangle with its two neighbours is the smallest: the outline that loses the least area.
 */
export function simplifyConvexPolygon(points: ArrayLike<number>, max: number): number[] {
    const pts: [number, number][] = [];
    for (let i = 0; i + 1 < points.length; i += 2) pts.push([points[i], points[i + 1]]);
    const keep = Math.max(3, Math.floor(max));
    while (pts.length > keep) {
        let best = 0, bestArea = Infinity;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[(i + pts.length - 1) % pts.length], q = pts[i], r = pts[(i + 1) % pts.length];
            const area = Math.abs((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
            if (area < bestArea) { bestArea = area; best = i; }
        }
        pts.splice(best, 1);
    }
    return pts.flat();
}

/** The area two axis-aligned rectangles (x, y, width, height) share; 0 when they only touch or are apart. */
export function rectOverlapArea(ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): number {
    const w = Math.min(ax + aw, bx + bw) - Math.max(ax, bx);
    const h = Math.min(ay + ah, by + bh) - Math.max(ay, by);
    return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Deterministic per-cell hash in [0, 1). Used instead of `Math.random` when scattering variants, so
 * repainting the same cells — or reloading the map — produces the same result.
 */
export function cellNoise(col: number, row: number, seed: number = 0): number {
    let h = (col * 374761393 + row * 668265263 + seed * 1274126177) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = (h ^ (h >>> 16)) >>> 0;
    return h / 4294967296;
}

/**
 * A deterministic value in [0, 1) from an instance's record and a salt: its x and z (to the millimetre)
 * and its yaw, so a foliage instance's random choices stay put while the rest of its chunk changes.
 */
export function hash01(x: number, z: number, yaw: number, salt: number): number {
    let h = Math.imul(Math.round(x * 1000) | 0, 0x9e3779b1) ^ Math.imul(Math.round(z * 1000) | 0, 0x85ebca77)
        ^ Math.imul(Math.round(yaw * 1e5) | 0, 0xc2b2ae3d) ^ Math.imul(salt, 0x27d4eb2f);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12; h = Math.imul(h, 0x297a2d39);
    h ^= h >>> 15;
    return (h >>> 0) / 4294967296;
}

const f32 = Math.fround;

/** Hoskins' "hash without sine", evaluated in f32 like the GPU does. 0..1. Mirrors `hash12` in the WGSL. */
/**
 * A 32-hex-digit id from a string: four FNV-1a hashes of it under different seeds. The same key always gives the
 * same id, on every machine; for ids that must agree without being sent (a Start Point's copy, a variant's nodes).
 */
export function stableHexId(key: string): string {
    let out = '';
    for (let seed = 0; seed < 4; seed++) {
        let h = (0x811c9dc5 ^ Math.imul(seed, 0x9e3779b1)) >>> 0;
        for (let i = 0; i < key.length; i++) {
            h ^= key.charCodeAt(i);
            h = Math.imul(h, 0x01000193) >>> 0;
        }
        out += h.toString(16).padStart(8, '0');
    }
    return out;
}

export function hash12(x: number, y: number): number {
    let px = f32(x * 0.1031), py = f32(y * 0.1031), pz = f32(x * 0.1031);
    px = f32(px - Math.floor(px)); py = f32(py - Math.floor(py)); pz = f32(pz - Math.floor(pz));
    // p3 += dot(p3, p3.yzx + 33.33)
    const d = f32(f32(px * f32(py + 33.33)) + f32(py * f32(pz + 33.33)) + f32(pz * f32(px + 33.33)));
    px = f32(px + d); py = f32(py + d); pz = f32(pz + d);
    const v = f32(f32(px + py) * pz);
    return v - Math.floor(v);
}

/** Smooth value noise on the integer lattice, 0..1. Mirrors `valueNoise` in the WGSL. */
export function valueNoise(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash12(ix, iy), b = hash12(ix + 1, iy);
    const c = hash12(ix, iy + 1), d = hash12(ix + 1, iy + 1);
    const top = a + (b - a) * ux, bot = c + (d - c) * ux;
    return top + (bot - top) * uy;
}

/** Fractal value noise, zero-mean in roughly -1..1: four octaves of {@link valueNoise}. */
export function fbm2(x: number, z: number, seed = 0): number {
    let sum = 0, amp = 0.5, freq = 1, norm = 0;
    const ox = seed * 31.7, oz = seed * -17.3;
    for (let o = 0; o < 4; o++) {
        sum += amp * (valueNoise(x * freq + ox + o * 11.1, z * freq + oz - o * 7.7) * 2 - 1);
        norm += amp;
        amp *= 0.5;
        freq *= 2.03;
    }
    return sum / norm;
}

/** Hash of an integer lattice point and a seed, in [-1, 1]. The classic sine hash; CPU only. */
function sineLattice(i: number, seed: number): number {
    const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453;
    return (x - Math.floor(x)) * 2 - 1;
}

/** Smooth 1D value noise in [-1, 1], over a sine-hashed lattice (what a light's flicker is layered from). */
export function valueNoise1(t: number, seed: number): number {
    const i = Math.floor(t), f = t - i;
    const u = f * f * (3 - 2 * f);
    return sineLattice(i, seed) * (1 - u) + sineLattice(i + 1, seed) * u;
}

/**
 * Value noise over an angle, period 2 pi: the irregular rim of a soft flake. Draws `lobes` knots from
 * `rng` up front, so the returned function is pure.
 */
export function angularNoise(rng: () => number, lobes: number): (angle: number) => number {
    const knots = Array.from({ length: lobes }, () => rng());
    return angle => {
        const f = ((angle / (2 * Math.PI)) % 1 + 1) % 1 * lobes;
        const i = Math.floor(f), t = f - i;
        const a = knots[i % lobes], b = knots[(i + 1) % lobes];
        const s = t * t * (3 - 2 * t);
        return a + (b - a) * s;
    };
}

// The wind field's noise (core/wind/windField.ts), the same function on the CPU and in
// chunks/windField.wgsl: an integer hash (PCG), exact gradients, no sin-hash, so the two sides agree to
// float rounding.

/** PCG hash of a u32 (as particleCommon.wgsl pcgHash). */
export function windPcg(v: number): number {
    const state = (Math.imul(v, 747796405) + 2891336453) >>> 0;
    const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
    return ((word >>> 22) ^ word) >>> 0;
}

/** Hash of an integer lattice point (latticeHash2 with seed 0). */
export function windLatticeHash(ix: number, iy: number): number {
    return latticeHash2(ix, iy, 0);
}

/**
 * Hash of an integer lattice point under an integer `seed`; seed 0 is windLatticeHash. The WGSL twin is
 * the Creator's world/shaders/worldNoiseCommon.wgsl `latticeHash2` (u32 arithmetic, identical bits).
 */
export function latticeHash2(ix: number, iy: number, seed: number): number {
    return windPcg((Math.imul(ix, 1597334677) ^ Math.imul(iy, 3812015801) ^ Math.imul(seed, 2654435761)) >>> 0);
}

/**
 * Two numbers in [-1, 1) from a lattice point's hash, written into `out`. 24-bit, so they are exact in
 * f32 and a shader computing `f32(h >> 8u) / 16777216.0 * 2.0 - 1.0` gets the same bits.
 */
export function latticeUnit2(ix: number, iy: number, seed: number, out: number[]): number[] {
    const a = latticeHash2(ix, iy, seed);
    const b = windPcg(a);
    out[0] = (a >>> 8) / 16777216 * 2 - 1;
    out[1] = (b >>> 8) / 16777216 * 2 - 1;
    return out;
}

/** The WGSL's literal, not `Math.SQRT1_2`: the diagonal gradients must round as the shader's do. */
const WIND_SQRT1_2 = 0.70710678;

/** One of 8 unit gradients (4 axes, 4 diagonals) from a hash; no trig. Written into `out` [x, y]. */
function windGradient(h: number, out: number[]): number[] {
    const sx = (h & 1) !== 0 ? 1 : -1, sy = (h & 2) !== 0 ? 1 : -1;
    if ((h & 4) !== 0) { out[0] = sx * WIND_SQRT1_2; out[1] = sy * WIND_SQRT1_2; }
    else if ((h & 8) !== 0) { out[0] = 0; out[1] = sy; }
    else { out[0] = sx; out[1] = 0; }
    return out;
}

const _ga = [0, 0], _gb = [0, 0], _gc = [0, 0], _gd = [0, 0];

/** 2D gradient (Perlin) noise with a quintic fade, roughly -0.7..0.7, 0 on every lattice point. */
export function windPerlin(x: number, y: number): number {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const ga = windGradient(windLatticeHash(ix, iy), _ga), gb = windGradient(windLatticeHash(ix + 1, iy), _gb);
    const gc = windGradient(windLatticeHash(ix, iy + 1), _gc), gd = windGradient(windLatticeHash(ix + 1, iy + 1), _gd);
    const a = ga[0] * fx + ga[1] * fy;
    const b = gb[0] * (fx - 1) + gb[1] * fy;
    const c = gc[0] * fx + gc[1] * (fy - 1);
    const d = gd[0] * (fx - 1) + gd[1] * (fy - 1);
    const ab = a + (b - a) * ux, cd = c + (d - c) * ux;
    return ab + (cd - ab) * uy;
}

/**
 * windPerlin and its analytic gradient (Quilez): `out` = [value, d/dx, d/dy]. Exact, so the turbulence
 * curl is divergence-free.
 */
export function windPerlinGrad(x: number, y: number, out: number[] = [0, 0, 0]): number[] {
    return perlinGrad2(x, y, 0, out);
}

/**
 * Seeded 2D gradient (Perlin) noise with its analytic gradient: `out` = [value, d/dx, d/dy], value
 * roughly -0.7..0.7. Seed 0 is windPerlinGrad. The WGSL twin is world/shaders/worldNoiseCommon.wgsl
 * `perlinGrad2` in the Creator, operation for operation.
 */
export function perlinGrad2(x: number, y: number, seed: number, out: number[] = [0, 0, 0]): number[] {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10), uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const dux = 30 * fx * fx * (fx * (fx - 2) + 1), duy = 30 * fy * fy * (fy * (fy - 2) + 1);
    const ga = windGradient(latticeHash2(ix, iy, seed), _ga), gb = windGradient(latticeHash2(ix + 1, iy, seed), _gb);
    const gc = windGradient(latticeHash2(ix, iy + 1, seed), _gc), gd = windGradient(latticeHash2(ix + 1, iy + 1, seed), _gd);
    const a = ga[0] * fx + ga[1] * fy;
    const b = gb[0] * (fx - 1) + gb[1] * fy;
    const c = gc[0] * fx + gc[1] * (fy - 1);
    const d = gd[0] * (fx - 1) + gd[1] * (fy - 1);
    const k = a - b - c + d;
    out[0] = a + (b - a) * ux + (c - a) * uy + k * ux * uy;
    out[1] = ga[0] + (gb[0] - ga[0]) * ux + (gc[0] - ga[0]) * uy + (ga[0] - gb[0] - gc[0] + gd[0]) * ux * uy
           + dux * ((b - a) + k * uy);
    out[2] = ga[1] + (gb[1] - ga[1]) * ux + (gc[1] - ga[1]) * uy + (ga[1] - gb[1] - gc[1] + gd[1]) * ux * uy
           + duy * ((c - a) + k * ux);
    return out;
}

// Shaping curves on 0..1 (the erosion filter's mask shaping, after Rune Skovbo Johansen). Each clamps its
// input to 0..1 first.

/** 1 - (1 - t)^2: fast out of 0, flat into 1. */
export function easeOut(t: number): number {
    const v = 1 - (t < 0 ? 0 : t > 1 ? 1 : t);
    return 1 - v * v;
}

/** 1 - (1 - t)^power: an ease-out of any strength (power 1 is the identity on 0..1). */
export function powInv(t: number, power: number): number {
    return 1 - Math.pow(1 - (t < 0 ? 0 : t > 1 ? 1 : t), power);
}

/**
 * `t` with its start rounded off over `smoothing`: a parabola below it, the line `t - smoothing / 2`
 * above, meeting with matching slope. Smoothing 0 is the identity. Not clamped.
 */
export function smoothStart(t: number, smoothing: number): number {
    if (t >= smoothing) return t - 0.5 * smoothing;
    return 0.5 * t * t / smoothing;
}

// =================================================================================================
// Keyed curves
//
// Curves over TIME (seconds), for numbers and short vectors, plus stepped strings and booleans: what a
// sequence's tracks are keyed with. Each key picks its own interpolation, and the default must not
// overshoot: a camera's progress along a path that overshoots would run backwards for a moment, which
// reads as a stutter. (The normalized-time curves below, for particles, take explicit tangents instead.)
// =================================================================================================

/** How a key leaves for the next one. `auto` is a cubic that never overshoots its neighbours. */
export type KeyInterp = 'constant' | 'linear' | 'cubic' | 'auto';

/** One key. `v` is a number or a short vector; strings and booleans only step. */
export interface TimedKey<V = number | number[] | string | boolean> {
    t: number;
    v: V;
    /** How this key interpolates to the next. Default `auto`. */
    interp?: KeyInterp;
}

/** Keys sorted by `t`. */
export interface KeyedCurve<V = number | number[] | string | boolean> {
    keys: TimedKey<V>[];
}

/** Index of the last key with `t <= time` (0 when `time` is before every key). Keys are sorted. */
function keyIndex(keys: readonly TimedKey<unknown>[], time: number): number {
    let lo = 0, hi = keys.length - 1;
    if (time <= keys[0].t) return 0;
    if (time >= keys[hi].t) return hi;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (keys[mid].t <= time) lo = mid; else hi = mid;
    }
    return lo;
}

function scalarOf(v: unknown, c: number): number {
    if (typeof v === 'number') return v;
    if (Array.isArray(v)) return typeof v[c] === 'number' ? v[c] : 0;
    if (typeof v === 'boolean') return v ? 1 : 0;
    return 0;
}

/**
 * The slope at key `i` for component `c`, in value per second.
 *
 * `cubic` is plain Catmull-Rom. `auto` is Catmull-Rom made monotone (Fritsch-Carlson): flat at a local
 * extremum, and limited so the curve never leaves the range of the two keys it joins. That is what an
 * animator means by "smooth" for a camera move or a fade, and why it is the default.
 */
function keySlope(keys: readonly TimedKey<unknown>[], i: number, c: number, monotone: boolean): number {
    const n = keys.length;
    if (n < 2) return 0;
    const prev = keys[Math.max(0, i - 1)], next = keys[Math.min(n - 1, i + 1)];
    const dt = next.t - prev.t;
    if (dt <= 1e-9) return 0;
    let m = (scalarOf(next.v, c) - scalarOf(prev.v, c)) / dt;
    if (!monotone) return m;
    // The two secants either side; a sign change (or a flat side) makes this key an extremum.
    const here = scalarOf(keys[i].v, c);
    const dIn = i > 0 ? (here - scalarOf(keys[i - 1].v, c)) / Math.max(1e-9, keys[i].t - keys[i - 1].t) : 0;
    const dOut = i < n - 1 ? (scalarOf(keys[i + 1].v, c) - here) / Math.max(1e-9, keys[i + 1].t - keys[i].t) : 0;
    if (i === 0 || i === n - 1) return 0;
    if (dIn * dOut <= 0) return 0;
    // Clamp to 3x the smaller secant: the Fritsch-Carlson bound for no overshoot.
    const limit = 3 * Math.min(Math.abs(dIn), Math.abs(dOut));
    if (Math.abs(m) > limit) m = Math.sign(m) * limit;
    return m;
}

/** One component of a numeric curve at `time`, held flat before the first key and after the last. */
function evaluateKeyedComponent(keys: readonly TimedKey<unknown>[], time: number, c: number): number {
    const i = keyIndex(keys, time);
    const a = keys[i];
    if (i === keys.length - 1 || time <= a.t) return scalarOf(a.v, c);
    const b = keys[i + 1];
    const span = b.t - a.t;
    if (span <= 1e-9) return scalarOf(b.v, c);
    const s = (time - a.t) / span;
    const va = scalarOf(a.v, c), vb = scalarOf(b.v, c);
    const mode = a.interp ?? 'auto';
    if (mode === 'constant') return va;
    if (mode === 'linear') return va + (vb - va) * s;
    const monotone = mode === 'auto';
    const m0 = keySlope(keys, i, c, monotone) * span;
    const m1 = keySlope(keys, i + 1, c, monotone) * span;
    return hermite(va, m0, vb, m1, s);
}

/** A numeric curve at `time`. An empty or absent curve is `fallback`. */
export function evaluateKeyedNumber(curve: KeyedCurve | undefined, time: number, fallback = 0): number {
    const keys = curve?.keys;
    if (!keys || keys.length === 0) return fallback;
    return evaluateKeyedComponent(keys, time, 0);
}

/** A vector curve at `time`, written into `out` (its length is the vector size). */
export function evaluateKeyedVector(curve: KeyedCurve | undefined, time: number, out: number[]): number[] {
    const keys = curve?.keys;
    if (!keys || keys.length === 0) return out;
    for (let c = 0; c < out.length; c++) out[c] = evaluateKeyedComponent(keys, time, c);
    return out;
}

/** A stepped curve (strings, booleans, or a number read as a step): the last key at or before `time`. */
export function evaluateKeyedStep<V>(curve: KeyedCurve<V> | undefined, time: number, fallback: V): V {
    const keys = curve?.keys;
    if (!keys || keys.length === 0) return fallback;
    return keys[keyIndex(keys, time)].v;
}

/** How many components a curve's values have: 1 for numbers, the array length for vectors. */
export function keyedCurveWidth(curve: KeyedCurve | undefined): number {
    const v = curve?.keys?.[0]?.v;
    return Array.isArray(v) ? v.length : 1;
}

/**
 * The weight at `time` of a span from `start` to `end`: ramps 0→1 over its ease-in, 1→0 over its
 * ease-out, with smoothstep shaping so a cross-fade starts and ends without a kink. A sequence section's
 * fade over the one below it.
 */
export function rampWeight(start: number, end: number, easeIn: number | undefined, easeOut: number | undefined,
                           time: number): number {
    let w = 1;
    const span = Math.max(0, end - start);
    const ein = Math.min(span, Math.max(0, easeIn ?? 0));
    const eout = Math.min(span, Math.max(0, easeOut ?? 0));
    if (ein > 0 && time < start + ein) w = Math.min(w, (time - start) / ein);
    if (eout > 0 && time > end - eout) w = Math.min(w, (end - time) / eout);
    w = Math.min(1, Math.max(0, w));
    return w * w * (3 - 2 * w);
}

// =================================================================================================
// Normalized curves and gradients
//
// Authored functions of NORMALIZED time (0..1 over a lifetime), as the particle system's modules key
// them: scalar curves with optional explicit tangents, and colour/alpha gradients. particles/curves.ts
// bakes them into the LUT the GPU reads.
// =================================================================================================

/** One key of a {@link Curve}. Tangents are slopes (dv/dt); absent means "auto" (Catmull-Rom). */
export interface CurveKey {
    t: number;
    v: number;
    inTangent?: number;
    outTangent?: number;
}

/** A scalar function of normalized time, cubic Hermite between keys and flat beyond the ends. */
export interface Curve {
    keys: CurveKey[];
}

export interface ColorKey { t: number; c: [number, number, number]; }
export interface AlphaKey { t: number; a: number; }

/** Colour and alpha keyed separately, as every DCC and engine gradient editor does. Linear between keys. */
export interface Gradient {
    color: ColorKey[];
    alpha: AlphaKey[];
}

/** A curve holding `v` everywhere. */
export function constantCurve(v: number): Curve {
    return { keys: [{ t: 0, v }, { t: 1, v }] };
}

/** A curve from `from` at t = 0 to `to` at t = 1. */
export function linearCurve(from: number, to: number): Curve {
    return { keys: [{ t: 0, v: from }, { t: 1, v: to }] };
}

/** Opaque white everywhere: the gradient that leaves a particle's colour alone. */
export function whiteGradient(): Gradient {
    return { color: [{ t: 0, c: [1, 1, 1] }, { t: 1, c: [1, 1, 1] }], alpha: [{ t: 0, a: 1 }, { t: 1, a: 1 }] };
}

/** White, fading in quickly and out slowly — the default "colour over life" every engine ships. */
export function fadeGradient(): Gradient {
    return {
        color: [{ t: 0, c: [1, 1, 1] }, { t: 1, c: [1, 1, 1] }],
        alpha: [{ t: 0, a: 0 }, { t: 0.1, a: 1 }, { t: 0.7, a: 1 }, { t: 1, a: 0 }],
    };
}

/** Tolerant parse: drops malformed keys, sorts, and never returns an empty curve. */
export function parseCurve(json: any, fallback: Curve = constantCurve(1)): Curve {
    const raw = Array.isArray(json?.keys) ? json.keys : null;
    if (!raw) return { keys: fallback.keys.map(k => ({ ...k })) };
    const keys: CurveKey[] = [];
    for (const k of raw) {
        if (!k || typeof k !== 'object') continue;
        const key: CurveKey = { t: clamp01(finiteOr(k.t, 0)), v: finiteOr(k.v, 0) };
        if (typeof k.inTangent === 'number' && Number.isFinite(k.inTangent)) key.inTangent = k.inTangent;
        if (typeof k.outTangent === 'number' && Number.isFinite(k.outTangent)) key.outTangent = k.outTangent;
        keys.push(key);
    }
    if (keys.length === 0) return { keys: fallback.keys.map(k => ({ ...k })) };
    keys.sort((a, b) => a.t - b.t);
    return { keys };
}

/** Tolerant parse: drops malformed keys and sorts; an empty colour or alpha list takes the fallback's. */
export function parseGradient(json: any, fallback: Gradient = whiteGradient()): Gradient {
    const color: ColorKey[] = [];
    const alpha: AlphaKey[] = [];
    if (Array.isArray(json?.color))
        for (const k of json.color) {
            if (!k || !Array.isArray(k.c)) continue;
            color.push({ t: clamp01(finiteOr(k.t, 0)),
                         c: [finiteOr(k.c[0], 1), finiteOr(k.c[1], 1), finiteOr(k.c[2], 1)] });
        }
    if (Array.isArray(json?.alpha))
        for (const k of json.alpha) {
            if (!k) continue;
            alpha.push({ t: clamp01(finiteOr(k.t, 0)), a: clamp01(finiteOr(k.a, 1)) });
        }
    color.sort((a, b) => a.t - b.t);
    alpha.sort((a, b) => a.t - b.t);
    return {
        color: color.length ? color : fallback.color.map(k => ({ t: k.t, c: [...k.c] as [number, number, number] })),
        alpha: alpha.length ? alpha : fallback.alpha.map(k => ({ ...k })),
    };
}

/** The slope a key leaves with when it carries none: Catmull-Rom from its neighbours, flat at the ends. */
function autoTangent(keys: readonly CurveKey[], i: number): number {
    if (keys.length < 2) return 0;
    const prev = keys[Math.max(0, i - 1)];
    const next = keys[Math.min(keys.length - 1, i + 1)];
    const dt = next.t - prev.t;
    return dt > 1e-6 ? (next.v - prev.v) / dt : 0;
}

/** Evaluate `curve` at `t`, clamped to the first and last key's value outside their range. */
export function evaluateCurve(curve: Curve, t: number): number {
    const keys = curve.keys;
    if (keys.length === 0) return 0;
    if (keys.length === 1 || t <= keys[0].t) return keys[0].v;
    const last = keys[keys.length - 1];
    if (t >= last.t) return last.v;

    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i], b = keys[i + 1];
    const span = b.t - a.t;
    if (span <= 1e-6) return b.v;
    const s = (t - a.t) / span;
    // Tangents are dv/dt; Hermite wants them scaled to the segment's parameter span.
    const m0 = (a.outTangent ?? autoTangent(keys, i)) * span;
    const m1 = (b.inTangent ?? autoTangent(keys, i + 1)) * span;
    return hermite(a.v, m0, b.v, m1, s);
}

function lerpKeys<K extends { t: number }>(keys: readonly K[], t: number, read: (k: K) => number[]): number[] {
    if (keys.length === 0) return [];
    if (t <= keys[0].t) return read(keys[0]);
    const last = keys[keys.length - 1];
    if (t >= last.t) return read(last);
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const a = keys[i], b = keys[i + 1];
    const span = b.t - a.t;
    const s = span > 1e-6 ? (t - a.t) / span : 1;
    const va = read(a), vb = read(b);
    return va.map((x, c) => x + (vb[c] - x) * s);
}

/** Evaluate `gradient` at `t` as linear RGBA. */
export function evaluateGradient(gradient: Gradient, t: number): [number, number, number, number] {
    const rgb = lerpKeys(gradient.color, t, k => k.c);
    const a = lerpKeys(gradient.alpha, t, k => [k.a]);
    return [rgb[0] ?? 1, rgb[1] ?? 1, rgb[2] ?? 1, a[0] ?? 1];
}

// =================================================================================================
// Splines
// =================================================================================================

/**
 * A Catmull-Rom cubic's four weights at `t` (0..1) between the second and third of four evenly spaced samples.
 * They sum to 1, and at `t` = 0 the second sample is returned as it is: what a grid is resampled with when a
 * linear lookup would smear it (water/waveSim.ts carries its waves with it).
 */
export function catmullRomWeights(t: number, out: number[] = [0, 0, 0, 0]): number[] {
    const t2 = t * t, t3 = t2 * t;
    out[0] = -0.5 * t3 + t2 - 0.5 * t;
    out[1] = 1.5 * t3 - 2.5 * t2 + 1;
    out[2] = -1.5 * t3 + 2 * t2 + 0.5 * t;
    out[3] = 0.5 * t3 - 0.5 * t2;
    return out;
}

/** A 3D point or vector as a plain tuple. */
export type Vec3Tuple = [number, number, number];

const SPLINE_SAMPLES_PER_SEGMENT = 48;

/** Barry-Goldman evaluation of one centripetal Catmull-Rom segment between p1 and p2, at s in 0..1. */
function centripetalSegmentPoint(p0: Vec3Tuple, p1: Vec3Tuple, p2: Vec3Tuple, p3: Vec3Tuple, s: number,
                                 out: Vec3Tuple): Vec3Tuple {
    const knot = (a: Vec3Tuple, b: Vec3Tuple) =>
        Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])));
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const t = t1 + (t2 - t1) * s;
    for (let c = 0; c < 3; c++) {
        const a1 = (t1 - t) / (t1 - t0) * p0[c] + (t - t0) / (t1 - t0) * p1[c];
        const a2 = (t2 - t) / (t2 - t1) * p1[c] + (t - t1) / (t2 - t1) * p2[c];
        const a3 = (t3 - t) / (t3 - t2) * p2[c] + (t - t2) / (t3 - t2) * p3[c];
        const b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2;
        const b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3;
        out[c] = (t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2;
    }
    return out;
}

/**
 * A 3D path through control points: centripetal Catmull-Rom, sampled by ARC LENGTH.
 *
 * Centripetal (alpha 0.5) because the uniform variant loops and cusps where control points bunch up, and a
 * camera path is exactly where they do (a slow orbit followed by a long glide). Arc-length parameterised
 * because a parameter `u` that maps to equal DISTANCES is what makes a move constant-speed: uniform
 * Catmull-Rom parameter speed varies with the spacing of the points, which reads as the camera surging.
 */
export class Spline3 {
    private readonly _points: Vec3Tuple[];
    /** Cumulative length at each LUT sample; `_lut.length === segments * SAMPLES + 1`. */
    private readonly _lut: Float64Array;
    private readonly _segments: number;
    private readonly _scratch: Vec3Tuple = [0, 0, 0];

    /** `closed`: the last point runs on to the first, as smoothly as any other. */
    constructor(points: readonly (readonly number[])[], private readonly _closed = false) {
        const pts = points.filter(p => p && p.length >= 3 && p.every(Number.isFinite))
            .map(p => [p[0], p[1], p[2]] as Vec3Tuple);
        // Drop consecutive duplicates: a zero-length segment has no direction to look along.
        this._points = pts.filter((p, i) => i === 0 || Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1], p[2] - pts[i - 1][2]) > 1e-6);
        if (_closed && this._points.length > 2) {
            const a = this._points[0], b = this._points[this._points.length - 1];
            if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= 1e-6) this._points.pop();
        }
        if (this._points.length < 3) this._closed = false;
        this._segments = this._closed ? this._points.length : Math.max(0, this._points.length - 1);
        this._lut = new Float64Array(this._segments * SPLINE_SAMPLES_PER_SEGMENT + 1);
        const prev: Vec3Tuple = [0, 0, 0], here: Vec3Tuple = [0, 0, 0];
        let total = 0;
        if (this._segments > 0) this._evaluate(0, 0, prev);
        for (let seg = 0; seg < this._segments; seg++) {
            for (let k = 1; k <= SPLINE_SAMPLES_PER_SEGMENT; k++) {
                this._evaluate(seg, k / SPLINE_SAMPLES_PER_SEGMENT, here);
                total += Math.hypot(here[0] - prev[0], here[1] - prev[1], here[2] - prev[2]);
                this._lut[seg * SPLINE_SAMPLES_PER_SEGMENT + k] = total;
                prev[0] = here[0]; prev[1] = here[1]; prev[2] = here[2];
            }
        }
    }

    /** The path's length in metres. */
    public get length(): number { return this._lut[this._lut.length - 1] ?? 0; }

    public get pointCount(): number { return this._points.length; }

    /** Pieces of the path, one between each two neighbouring points. */
    public get segmentCount(): number { return this._segments; }

    /** Control point `i`, with the ends reflected so the first and last segments have a neighbour. */
    private _control(i: number): Vec3Tuple {
        const pts = this._points, n = pts.length;
        if (this._closed) return pts[((i % n) + n) % n];
        if (i >= 0 && i < n) return pts[i];
        if (n === 1) return pts[0];
        if (i < 0) {
            const a = pts[0], b = pts[1];
            return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
        }
        const a = pts[n - 1], b = pts[n - 2];
        return [2 * a[0] - b[0], 2 * a[1] - b[1], 2 * a[2] - b[2]];
    }

    private _evaluate(seg: number, s: number, out: Vec3Tuple): Vec3Tuple {
        if (this._points.length === 0) { out[0] = out[1] = out[2] = 0; return out; }
        if (this._points.length === 1) { const p = this._points[0]; out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out; }
        return centripetalSegmentPoint(this._control(seg - 1), this._control(seg), this._control(seg + 1), this._control(seg + 2), s, out);
    }

    /** The point `distance` metres along the path (clamped to the ends). */
    public pointAtDistance(distance: number, out: Vec3Tuple = [0, 0, 0]): Vec3Tuple {
        const lut = this._lut;
        if (this._segments === 0) return this._evaluate(0, 0, out);
        const total = this.length;
        const d = Math.min(total, Math.max(0, distance));
        let lo = 0, hi = lut.length - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (lut[mid] <= d) lo = mid; else hi = mid;
        }
        const span = lut[hi] - lut[lo];
        const f = span > 1e-12 ? (d - lut[lo]) / span : 0;
        const sample = lo + f;
        const seg = Math.min(this._segments - 1, Math.floor(sample / SPLINE_SAMPLES_PER_SEGMENT));
        const s = Math.min(1, sample / SPLINE_SAMPLES_PER_SEGMENT - seg);
        return this._evaluate(seg, s, out);
    }

    /**
     * Metres along the path at control point `i` (after consecutive duplicates were dropped, so index
     * into the points the spline kept: {@link pointCount}). Clamped to the ends.
     */
    public distanceAtPoint(i: number): number {
        if (this._segments === 0) return 0;
        const k = Math.max(0, Math.min(this._segments, Math.round(i)));
        return this._lut[k * SPLINE_SAMPLES_PER_SEGMENT];
    }

    /** The point at `u` (0..1) of the path's LENGTH. */
    public pointAt(u: number, out: Vec3Tuple = [0, 0, 0]): Vec3Tuple {
        return this.pointAtDistance(u * this.length, out);
    }

    /** Unit direction of travel at `u`, from a short chord (exact enough for aiming). */
    public tangentAt(u: number, out: Vec3Tuple = [0, 0, 0]): Vec3Tuple {
        const total = this.length;
        if (total <= 1e-9) { out[0] = 0; out[1] = 0; out[2] = 1; return out; }
        const d = u * total, h = Math.min(0.25, total * 0.001);
        const a = this.pointAtDistance(Math.max(0, d - h), this._scratch);
        const ax = a[0], ay = a[1], az = a[2];
        const b = this.pointAtDistance(Math.min(total, d + h), out);
        const dx = b[0] - ax, dy = b[1] - ay, dz = b[2] - az;
        const len = Math.hypot(dx, dy, dz) || 1;
        out[0] = dx / len; out[1] = dy / len; out[2] = dz / len;
        return out;
    }
}

/**
 * A closed, smooth XZ outline through `points` (x, z read from [x, y, z]): centripetal Catmull-Rom with the
 * loop wrapped, so the closing corner is as round as the rest. Flat [x0, z0, x1, z1, ...], about one
 * vertex per `spacing` metres. Fewer than three points: the points themselves.
 */
export function closedSplineXZ(points: readonly (readonly number[])[], spacing = 1): number[] {
    const pts = points.filter(p => p && p.length >= 3 && Number.isFinite(p[0]) && Number.isFinite(p[2]));
    if (pts.length < 3) return pts.flatMap(p => [p[0], p[2]]);
    const n = pts.length;
    // Wrapped: the last point before the first and the first two after the last, so every original
    // segment has its true neighbours. Spline3 reflects its end points, which only touches the padding.
    const wrapped = [pts[n - 1], ...pts, pts[0], pts[1]].map(p => [p[0], 0, p[2]]);
    const spline = new Spline3(wrapped);
    if (spline.pointCount !== wrapped.length) {
        // Duplicate neighbours: the index mapping is gone; fall back to the raw polygon.
        return pts.flatMap(p => [p[0], p[2]]);
    }
    const start = spline.distanceAtPoint(1), end = spline.distanceAtPoint(n + 1);
    const steps = Math.max(n * 2, Math.min(4096, Math.ceil((end - start) / Math.max(0.05, spacing))));
    const out: number[] = [];
    const p: Vec3Tuple = [0, 0, 0];
    for (let i = 0; i < steps; i++) {
        spline.pointAtDistance(start + (end - start) * i / steps, p);
        out.push(p[0], p[2]);
    }
    return out;
}

// =================================================================================================
// FFT
// =================================================================================================

/**
 * In-place radix-2 FFT of `re.length` complex values (re, im); the inverse when `inverse` (unscaled: the
 * caller divides by n if it wants the true inverse). The length must be a power of two.
 */
export function fftRadix2(re: Float64Array, im: Float64Array, inverse: boolean): void {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) {
            let t = re[i]; re[i] = re[j]; re[j] = t;
            t = im[i]; im[i] = im[j]; im[j] = t;
        }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = (2 * Math.PI) / len * (inverse ? 1 : -1);
        const wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const a = i + k, b = a + len / 2;
                const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr; im[b] = im[a] - ti;
                re[a] += tr; im[a] += ti;
                const ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = ncr;
            }
        }
    }
}

/** 2D FFT in place over a `size` x `size` row-major grid (both axes, radix-2). */
export function fft2d(re: Float64Array, im: Float64Array, size: number, inverse: boolean): void {
    const rr = new Float64Array(size), ri = new Float64Array(size);
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) { rr[x] = re[y * size + x]; ri[x] = im[y * size + x]; }
        fftRadix2(rr, ri, inverse);
        for (let x = 0; x < size; x++) { re[y * size + x] = rr[x]; im[y * size + x] = ri[x]; }
    }
    for (let x = 0; x < size; x++) {
        for (let y = 0; y < size; y++) { rr[y] = re[y * size + x]; ri[y] = im[y * size + x]; }
        fftRadix2(rr, ri, inverse);
        for (let y = 0; y < size; y++) { re[y * size + x] = rr[y]; im[y * size + x] = ri[y]; }
    }
}

// =================================================================================================
// Half floats
// =================================================================================================

const _halfF32 = new Float32Array(1);
const _halfU32 = new Uint32Array(_halfF32.buffer);

/** IEEE 754 binary16 bits of `v`, rounded to nearest; overflow saturates to infinity. */
export function floatToHalf(v: number): number {
    _halfF32[0] = v;
    const x = _halfU32[0];
    const sign = (x >>> 16) & 0x8000;
    const exp = (x >>> 23) & 0xff;
    let mant = x & 0x7fffff;
    if (exp === 0xff) return sign | 0x7c00 | (mant ? 0x200 : 0);
    let e = exp - 127 + 15;
    if (e >= 0x1f) return sign | 0x7c00;
    if (e <= 0) {
        if (e < -10) return sign;
        mant = (mant | 0x800000) >>> (1 - e);
        return sign | ((mant + 0x1000) >>> 13);
    }
    const h = sign | (e << 10) | (mant >>> 13);
    // Round to nearest: carries into the exponent correctly.
    return (mant & 0x1000) ? h + 1 : h;
}

/** The number binary16 bits `h` hold: {@link floatToHalf}'s inverse. */
export function halfToFloat(h: number): number {
    const sign = h & 0x8000 ? -1 : 1;
    const exp = (h >> 10) & 0x1f;
    const mant = h & 0x3ff;
    if (exp === 0) return sign * mant * 2 ** -24;
    if (exp === 31) return mant ? NaN : sign * Infinity;
    return sign * (1 + mant / 1024) * 2 ** (exp - 15);
}

/** Convert a float array to binary16 bits, element for element. */
export function floatsToHalves(src: Float32Array, dst: Uint16Array): void {
    const n = Math.min(src.length, dst.length);
    for (let i = 0; i < n; i++) dst[i] = floatToHalf(src[i]);
}

// =================================================================================================
// Vector and quaternion helpers
//
// Plain-tuple arithmetic for code that works in `[x, y, z]` arrays rather than gl-matrix vectors (packed
// data, collider parts, CPU twins of shaders), and a few gl-matrix compositions. Quaternions are
// `[x, y, z, w]`.
// =================================================================================================

export function dot3(a: ArrayLike<number>, b: ArrayLike<number>): number {
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: ArrayLike<number>, b: ArrayLike<number>): Vec3Tuple {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function add3(a: ArrayLike<number>, b: ArrayLike<number>): Vec3Tuple {
    return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a: ArrayLike<number>, b: ArrayLike<number>): Vec3Tuple {
    return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function scale3(a: ArrayLike<number>, s: number): Vec3Tuple {
    return [a[0] * s, a[1] * s, a[2] * s];
}

/** The euclidean length, as `sqrt(dot(a, a))`. */
export function length3(a: ArrayLike<number>): number {
    return Math.sqrt(dot3(a, a));
}

/** `a` scaled by `1 / |a|`. A zero vector has no direction and comes out NaN; {@link normalize3OrZero} guards it. */
export function normalize3(a: ArrayLike<number>): Vec3Tuple {
    const s = 1 / Math.hypot(a[0], a[1], a[2]);
    return [a[0] * s, a[1] * s, a[2] * s];
}

/** `a` divided by its {@link length3}, or `[0, 0, 0]` for a zero vector. */
export function normalize3OrZero(a: ArrayLike<number>): Vec3Tuple {
    const l = length3(a);
    return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

export function lerp3(a: ArrayLike<number>, b: ArrayLike<number>, t: number): Vec3Tuple {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Squared distance between two points. */
export function distSq3(a: ArrayLike<number>, b: ArrayLike<number>): number {
    const x = a[0] - b[0], y = a[1] - b[1], z = a[2] - b[2];
    return x * x + y * y + z * z;
}

/** Rotate `v` by the unit quaternion `q` ([x,y,z,w]). */
export function quatRotateTuple(q: readonly number[], v: readonly number[]): Vec3Tuple {
    const [qx, qy, qz, qw] = q;
    const [vx, vy, vz] = v;
    // t = 2 * cross(q.xyz, v); v' = v + w*t + cross(q.xyz, t)
    const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx);
    return [vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)];
}

/** The conjugate: the inverse of a unit quaternion. */
export function quatConjugateTuple(q: readonly number[]): [number, number, number, number] {
    return [-q[0], -q[1], -q[2], q[3]];
}

/** `a * b`: the rotation `b` followed by `a`. */
export function quatMultiplyTuple(a: readonly number[], b: readonly number[]): [number, number, number, number] {
    return [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ];
}

/** The rotation whose matrix has columns `x`, `y`, `z` (an orthonormal basis), via `quat.fromMat3`. */
export function quatFromBasis(out: quat, x: vec3, y: vec3, z: vec3): quat {
    const m3 = [x[0], x[1], x[2], y[0], y[1], y[2], z[0], z[1], z[2]] as unknown as Parameters<typeof quat.fromMat3>[1];
    quat.fromMat3(out, m3);
    return quat.normalize(out, out);
}

/**
 * Reflect a rotation across the plane normal to `n`, in the frame the quaternion is expressed in.
 *
 * A reflection `M` is improper (det = -1) and has no quaternion of its own, but the conjugate `M R M`
 * (`M` is its own inverse) has det `(-1)(1)(-1) = +1` and IS a rotation: the one about the reflected axis
 * `H a` by the NEGATED angle `-t`. Negating the angle is the same as negating the axis, so:
 *
 *     v' = 2(v.n)n - v      (reflect the vector part, then negate it)   w' = w
 *
 * For n = x that is the familiar `(qx, -qy, -qz, qw)`; for n = y, `(-qx, qy, -qz, qw)`.
 *
 * NOTE the asymmetry with {@link reflectVec3}: a rotation reflects AND negates, a translation only
 * reflects. Getting that wrong is the classic mirror bug where the hips slide the wrong way while the
 * pelvis rotation looks right.
 */
export function mirrorQuat(out: quat, q: quat, n: vec3): quat {
    const d = q[0] * n[0] + q[1] * n[1] + q[2] * n[2];
    out[0] = 2 * d * n[0] - q[0];
    out[1] = 2 * d * n[1] - q[1];
    out[2] = 2 * d * n[2] - q[2];
    out[3] = q[3];
    return out;
}

/** Householder reflection of a vector across the plane normal to `n`: `v - 2(v.n)n`. No negation. */
export function reflectVec3(out: vec3, v: vec3, n: vec3): vec3 {
    const d = vec3.dot(v, n) * 2;
    out[0] = v[0] - d * n[0];
    out[1] = v[1] - d * n[1];
    out[2] = v[2] - d * n[2];
    return out;
}

/** Unit vector, for callers holding a light direction that may not be normalised. */
export function unitDirection(d: ArrayLike<number>, out: vec3): vec3 {
    vec3.set(out, d[0], d[1], d[2]);
    return vec3.normalize(out, out);
}

// Scratch for the two tuple transforms below. A Float32Array on purpose: the values pass through f32
// exactly as they did when each caller kept its own vec3.
const _tupleScratch = vec3.create();

/** A direction through `m`'s upper 3x3 (no translation), optionally renormalized, as a fresh tuple. */
export function transformDirectionTuple(m: mat4, d: readonly number[], normalize: boolean): Vec3Tuple {
    const v = _tupleScratch;
    vec3.set(v, d[0], d[1], d[2]);
    vec3.transformMat4(v, v, mat4.fromValues(m[0], m[1], m[2], 0, m[4], m[5], m[6], 0, m[8], m[9], m[10], 0, 0, 0, 0, 1));
    if (normalize) vec3.normalize(v, v);
    return [v[0], v[1], v[2]];
}

/** A point through `m`, as a fresh tuple. */
export function transformPointTuple(m: mat4, p: readonly number[]): Vec3Tuple {
    const v = _tupleScratch;
    vec3.set(v, p[0], p[1], p[2]);
    vec3.transformMat4(v, v, m);
    return [v[0], v[1], v[2]];
}

// The octahedral map of chunks/octNormal.wgsl: the G-buffer's normal encoding, and the layout of the GI
// probes' tiles and the reflection atlas. Operation for operation the WGSL's, so a shader and the CPU
// agree on which texel is which direction.

/** The fold of chunks/octNormal.wgsl `octWrap`. */
export function octWrap(x: number, y: number): [number, number] {
    return [(1 - Math.abs(y)) * (x >= 0 ? 1 : -1), (1 - Math.abs(x)) * (y >= 0 ? 1 : -1)];
}

/** A direction to [-1, 1]^2: chunks/octNormal.wgsl `octEncode`. */
export function octEncode(d: ArrayLike<number>): [number, number] {
    const l1 = Math.max(Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]), 1e-6);
    const x = d[0] / l1, y = d[1] / l1;
    return d[2] >= 0 ? [x, y] : octWrap(x, y);
}

/** [-1, 1]^2 to the octahedron's surface, before normalizing: chunks/octNormal.wgsl `octDecode`. */
export function octDecodeRaw(u: number, v: number): Vec3Tuple {
    const z = 1 - Math.abs(u) - Math.abs(v);
    if (z < 0) {
        const w = octWrap(u, v);
        return [w[0], w[1], z];
    }
    return [u, v, z];
}

/** [-1, 1]^2 to a unit direction: chunks/octNormal.wgsl `octDecode`. */
export function octDecode(u: number, v: number): Vec3Tuple {
    const p = octDecodeRaw(u, v);
    const len = Math.hypot(p[0], p[1], p[2]) || 1;
    return [p[0] / len, p[1] / len, p[2] / len];
}

/**
 * A point just OUTSIDE [-1, 1]^2 to the point inside it that the octahedron's fold makes its neighbour:
 * past an edge the map continues mirrored along that edge, past a corner at the opposite corner.
 */
export function octWrapOutside(u: number, v: number): [number, number] {
    let x = u, y = v;
    if (y > 1) { x = -x; y = 2 - y; } else if (y < -1) { x = -x; y = -2 - y; }
    if (x > 1) { y = -y; x = 2 - x; } else if (x < -1) { y = -y; x = -2 - x; }
    return [x, y];
}

/**
 * Split an affine matrix into translation, rotation and scale, never producing NaN.
 *
 * Not `mat4.getRotation`: gl-matrix 3.4 divides by the scale unguarded — a zero-scale axis gives
 * `0 * Infinity = NaN` and poisons the whole quaternion — and it divides each column by the wrong
 * axis's scale, so a non-uniformly scaled matrix decomposes to the wrong rotation.
 *
 * A mirrored matrix (negative determinant) reports its X scale negative, so compose(decompose(m)) is m.
 * A zero-scale axis keeps scale 0; the rotation is then only as good as the remaining axes allow, but
 * it is always a finite unit quaternion.
 */
export function decomposeTRS(m: mat4, outT: vec3, outR: quat, outS: vec3): void {
    outT[0] = m[12]; outT[1] = m[13]; outT[2] = m[14];

    let sx = Math.hypot(m[0], m[1], m[2]);
    const sy = Math.hypot(m[4], m[5], m[6]);
    const sz = Math.hypot(m[8], m[9], m[10]);
    const det = m[0] * (m[5] * m[10] - m[6] * m[9])
        - m[4] * (m[1] * m[10] - m[2] * m[9])
        + m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (det < 0) sx = -sx;
    outS[0] = sx; outS[1] = sy; outS[2] = sz;

    const EPS = 1e-8;
    const ix = Math.abs(sx) > EPS ? 1 / sx : 0;
    const iy = Math.abs(sy) > EPS ? 1 / sy : 0;
    const iz = Math.abs(sz) > EPS ? 1 / sz : 0;
    const r = mat3.fromValues(
        m[0] * ix, m[1] * ix, m[2] * ix,
        m[4] * iy, m[5] * iy, m[6] * iy,
        m[8] * iz, m[9] * iz, m[10] * iz);
    quat.fromMat3(outR, r);
    const len = quat.length(outR);
    if (!Number.isFinite(len) || len < EPS) quat.identity(outR);
    else quat.scale(outR, outR, 1 / len);
}

// =================================================================================================
// Geometry: intersections and closest points
// =================================================================================================

// Möller–Trumbore scratch (reused; the routine is never re-entrant with itself).
const _e1 = vec3.create();
const _e2 = vec3.create();
const _pv = vec3.create();
const _tv = vec3.create();
const _qv = vec3.create();

/**
 * Möller–Trumbore ray/triangle intersection.
 * Returns the ray parameter `t` (> 0) of the front/back intersection, or `null` if the ray misses.
 */
export function rayTriangleIntersection(
    origin: vec3, direction: vec3,
    v0: vec3, v1: vec3, v2: vec3
): number | null {
    const EPS = 1e-7;
    vec3.subtract(_e1, v1, v0);
    vec3.subtract(_e2, v2, v0);
    vec3.cross(_pv, direction, _e2);
    const det = vec3.dot(_e1, _pv);
    if (det > -EPS && det < EPS) return null; // ray parallel to triangle
    const invDet = 1.0 / det;

    vec3.subtract(_tv, origin, v0);
    const u = invDet * vec3.dot(_tv, _pv);
    if (u < 0 || u > 1) return null;

    vec3.cross(_qv, _tv, _e1);
    const v = invDet * vec3.dot(direction, _qv);
    if (v < 0 || u + v > 1) return null;

    const t = invDet * vec3.dot(_e2, _qv);
    return t > EPS ? t : null;
}

/** Ray-sphere intersection: the nearest positive ray parameter `t`, or null on a miss. */
export function raySphereIntersection(origin: vec3, direction: vec3, center: vec3, radius: number): number | null {
    const oc = vec3.create();
    vec3.subtract(oc, origin, center);

    const a = vec3.dot(direction, direction);
    const b = 2.0 * vec3.dot(oc, direction);
    const c = vec3.dot(oc, oc) - radius * radius;

    const discriminant = b * b - 4 * a * c;

    if (discriminant < 0) {
        return null;
    }

    const t1 = (-b - Math.sqrt(discriminant)) / (2 * a);
    const t2 = (-b + Math.sqrt(discriminant)) / (2 * a);

    if (t1 > 0) return t1;
    if (t2 > 0) return t2;
    return null;
}

/**
 * Ray-box (AABB) intersection, by slabs: the entry parameter `t`, or the exit one when the ray starts
 * inside the box, or null on a miss or a box wholly behind the ray.
 */
export function rayBoxIntersection(origin: vec3, direction: vec3, min: vec3, max: vec3): number | null {
    let tMin = -Infinity;
    let tMax = Infinity;

    for (let i = 0; i < 3; i++) {
        if (Math.abs(direction[i]) < 1e-8) {
            if (origin[i] < min[i] || origin[i] > max[i]) {
                return null;
            }
        } else {
            const t1 = (min[i] - origin[i]) / direction[i];
            const t2 = (max[i] - origin[i]) / direction[i];

            const tNear = Math.min(t1, t2);
            const tFar = Math.max(t1, t2);

            tMin = Math.max(tMin, tNear);
            tMax = Math.min(tMax, tFar);

            if (tMin > tMax) {
                return null;
            }
        }
    }

    if (tMax < 0) {
        return null;
    }

    return tMin > 0 ? tMin : tMax;
}

/**
 * Ray against an oriented box: its `centre`, its three unit `axes` and its `half` extent along each. The ray is
 * taken into the box's frame and met by slabs ({@link rayBoxIntersection}): the entry `t`, the exit one from inside,
 * or null.
 */
export function rayOrientedBoxIntersection(origin: ArrayLike<number>, direction: ArrayLike<number>, centre: ArrayLike<number>,
                                           axes: readonly ArrayLike<number>[], half: ArrayLike<number>): number | null {
    const d = [origin[0] - centre[0], origin[1] - centre[1], origin[2] - centre[2]];
    const o = vec3.create(), r = vec3.create(), min = vec3.create(), max = vec3.create();
    for (let a = 0; a < 3; a++) {
        const axis = axes[a];
        o[a] = d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2];
        r[a] = direction[0] * axis[0] + direction[1] * axis[1] + direction[2] * axis[2];
        min[a] = -half[a];
        max[a] = half[a];
    }
    return rayBoxIntersection(o, r, min, max);
}

/** Closest point on segment ab to p. */
export function closestOnSegment(p: Vec3Tuple, a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
    const ab = sub3(b, a);
    const len2 = dot3(ab, ab);
    if (len2 < 1e-12) return [a[0], a[1], a[2]];
    return lerp3(a, b, clamp01(dot3(sub3(p, a), ab) / len2));
}

/**
 * Closest point on triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5): by Voronoi region, a
 * corner, a point on an edge, or the projection onto the face.
 */
export function closestOnTriangle(p: ArrayLike<number>, a: ArrayLike<number>, b: ArrayLike<number>, c: ArrayLike<number>): Vec3Tuple {
    const ab = sub3(b, a), ac = sub3(c, a), ap = sub3(p, a);
    const d1 = dot3(ab, ap), d2 = dot3(ac, ap);
    if (d1 <= 0 && d2 <= 0) return [a[0], a[1], a[2]];
    const bp = sub3(p, b);
    const d3 = dot3(ab, bp), d4 = dot3(ac, bp);
    if (d3 >= 0 && d4 <= d3) return [b[0], b[1], b[2]];
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return lerp3(a, b, d1 / (d1 - d3));
    const cp = sub3(p, c);
    const d5 = dot3(ab, cp), d6 = dot3(ac, cp);
    if (d6 >= 0 && d5 <= d6) return [c[0], c[1], c[2]];
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return lerp3(a, c, d2 / (d2 - d6));
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return lerp3(b, c, (d4 - d3) / ((d4 - d3) + (d5 - d6)));
    const denom = 1 / (va + vb + vc);
    const v = vb * denom, w = vc * denom;
    return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
}

/** Closest points between segments p1q1 and p2q2 (Ericson, Real-Time Collision Detection 5.1.9). */
export function closestSegmentSegment(p1: Vec3Tuple, q1: Vec3Tuple, p2: Vec3Tuple, q2: Vec3Tuple): { c1: Vec3Tuple; c2: Vec3Tuple; dist2: number } {
    const d1 = sub3(q1, p1), d2 = sub3(q2, p2), r = sub3(p1, p2);
    const a = dot3(d1, d1), e = dot3(d2, d2), f = dot3(d2, r);
    let s: number, t: number;
    if (a <= 1e-12 && e <= 1e-12) { s = t = 0; }
    else if (a <= 1e-12) { s = 0; t = clamp01(f / e); }
    else {
        const c = dot3(d1, r);
        if (e <= 1e-12) { t = 0; s = clamp01(-c / a); }
        else {
            const b = dot3(d1, d2), denom = a * e - b * b;
            s = denom > 1e-12 ? clamp01((b * f - c * e) / denom) : 0;
            t = (b * s + f) / e;
            if (t < 0) { t = 0; s = clamp01(-c / a); }
            else if (t > 1) { t = 1; s = clamp01((b - c) / a); }
        }
    }
    const c1 = lerp3(p1, q1, s), c2 = lerp3(p2, q2, t);
    return { c1, c2, dist2: distSq3(c1, c2) };
}

/**
 * How far a rounded rectangle on the plane reaches from its centre in the direction (dx, dz) (a unit vector):
 * its long axis (ax, az) (unit), half its length `a` along it and half its width `b` across, its corners rounded
 * by `r`. The support distance: what a flow meeting it head-on from that side first touches.
 */
export function roundedRectSupport(ax: number, az: number, a: number, b: number, r: number, dx: number, dz: number): number {
    return a * Math.abs(dx * ax + dz * az) + b * Math.abs(-dx * az + dz * ax) + r;
}

/**
 * The tangent-space (OpenGL: +X right, +Y up the image, +Z out of it) unit normal of a height field at texel
 * (`x`, `y`) of a `w` x `h` image whose row 0 is the TOP, into `out`: central differences, clamped at the edges.
 * `scale` turns a height step of one texel into slope. A surface rising to the right leans left (negative x); one
 * rising toward the image's top leans down it (negative y).
 */
export function heightToTangentNormal(height: ArrayLike<number>, w: number, h: number, x: number, y: number, scale: number,
                                      out: [number, number, number] = [0, 0, 1]): [number, number, number] {
    const at = (px: number, py: number) => height[Math.min(h - 1, Math.max(0, py)) * w + Math.min(w - 1, Math.max(0, px))];
    const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5;
    const dRow = (at(x, y + 1) - at(x, y - 1)) * 0.5;
    const nx = -scale * dx, ny = scale * dRow;
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
    out[0] = nx * inv; out[1] = ny * inv; out[2] = inv;
    return out;
}

/**
 * How much of a light survives `tau` optical depth of a scattering medium once its MULTIPLE scattering is
 * counted (Wrenninge's octave sum): `exp(-tau)` alone is the light that never scattered, and leaves a thick
 * cloud's shaded side black; each octave scatters a fraction of what the last absorbed. 1 at 0, falling to a
 * floor above 0 for any thickness.
 */
export function multiScatter(tau: number): number {
    const t = Math.max(0, tau);
    return (Math.exp(-t) + 0.5 * Math.exp(-0.4 * t) + 0.25 * Math.exp(-0.16 * t)) / 1.75;
}

/** Closest point on an axis-aligned box (centred at the origin, half extents `h`) to p. */
export function clampToBox(p: Vec3Tuple, h: Vec3Tuple): Vec3Tuple {
    return [Math.max(-h[0], Math.min(h[0], p[0])), Math.max(-h[1], Math.min(h[1], p[1])), Math.max(-h[2], Math.min(h[2], p[2]))];
}

/**
 * Closest points between segment ab and an origin-centred axis-aligned box. The distance from a point
 * on the segment to a convex set is a convex function of the segment parameter, so a golden-section
 * search finds its minimum exactly (to float precision) without the 13-case analytic version.
 */
export function closestSegmentBox(a: Vec3Tuple, b: Vec3Tuple, h: Vec3Tuple): { onSegment: Vec3Tuple; onBox: Vec3Tuple; dist2: number } {
    const at = (t: number) => { const p = lerp3(a, b, t); const q = clampToBox(p, h); return { p, q, d: distSq3(p, q) }; };
    let lo = 0, hi = 1;
    const g = 0.6180339887498949;
    let x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
    let f1 = at(x1).d, f2 = at(x2).d;
    for (let i = 0; i < 40 && hi - lo > 1e-6; i++) {
        if (f1 <= f2) { hi = x2; x2 = x1; f2 = f1; x1 = hi - g * (hi - lo); f1 = at(x1).d; }
        else { lo = x1; x1 = x2; f1 = f2; x2 = lo + g * (hi - lo); f2 = at(x2).d; }
    }
    // The ends can beat an interior minimum only when the function is flat; check them anyway.
    let best = at((lo + hi) / 2);
    for (const t of [0, 1]) { const c = at(t); if (c.d < best.d) best = c; }
    return { onSegment: best.p, onBox: best.q, dist2: best.d };
}

/** Separating-axis test between two oriented boxes. Rotations are 3x3 column bases. */
export function boxesOverlap(ca: Vec3Tuple, ha: Vec3Tuple, axesA: Vec3Tuple[], cb: Vec3Tuple, hb: Vec3Tuple, axesB: Vec3Tuple[]): boolean {
    const t = sub3(cb, ca);
    const test = (axis: Vec3Tuple) => {
        const len2 = dot3(axis, axis);
        if (len2 < 1e-10) return true;            // parallel edges: the face axes already covered it
        const ra = ha[0] * Math.abs(dot3(axesA[0], axis)) + ha[1] * Math.abs(dot3(axesA[1], axis)) + ha[2] * Math.abs(dot3(axesA[2], axis));
        const rb = hb[0] * Math.abs(dot3(axesB[0], axis)) + hb[1] * Math.abs(dot3(axesB[1], axis)) + hb[2] * Math.abs(dot3(axesB[2], axis));
        return Math.abs(dot3(t, axis)) <= ra + rb;
    };
    for (const ax of axesA) if (!test(ax)) return false;
    for (const ax of axesB) if (!test(ax)) return false;
    for (const u of axesA) for (const v of axesB) {
        if (!test([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])) return false;
    }
    return true;
}

/**
 * The part of segment ab inside every half-space `n·x <= d + pad` (planes as [nx, ny, nz, d], n unit), as a
 * parameter range [t0, t1] on ab, or null when nothing of it is inside. Cyrus-Beck clipping: with `pad` a sphere's
 * radius, a non-null answer says a capsule around ab reaches the convex polytope the planes bound (conservatively
 * near its edges and corners, where the padded planes bulge past the rounded Minkowski sum).
 */
export function clipSegmentToPlanes(a: ArrayLike<number>, b: ArrayLike<number>, planes: readonly ArrayLike<number>[], pad = 0): [number, number] | null {
    let t0 = 0, t1 = 1;
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    for (const p of planes) {
        const startOver = p[0] * a[0] + p[1] * a[1] + p[2] * a[2] - (p[3] + pad);
        const along = p[0] * dx + p[1] * dy + p[2] * dz;
        if (Math.abs(along) < 1e-12) { if (startOver > 0) return null; continue; }
        const t = -startOver / along;
        if (along > 0) t1 = Math.min(t1, t); else t0 = Math.max(t0, t);
        if (t0 > t1) return null;
    }
    return [t0, t1];
}

// =================================================================================================
// Screen-space rectangles (draw-order batching)
// =================================================================================================

/** {@link quadClipRect} / {@link boxClipRect}: the rectangle was written. */
export const CLIP_RECT_BOUNDED = 0;
/** A corner is on or behind the eye plane: the projection is not a rectangle, so take it to cover the screen. */
export const CLIP_RECT_UNBOUNDED = 1;
/** Nothing of it can reach the screen: wholly behind the eye, or wholly past one side of the view. */
export const CLIP_RECT_CULLED = 2;

/**
 * The scale that brings something `onScreenPx` tall within [`minPx`, `maxPx`] on screen (either bound 0 for none):
 * 1 when it is already inside, so it is left exactly as it is. What keeps Studio's viewport icons readable far
 * away and unblown-up close.
 */
export function screenSizeClampFactor(onScreenPx: number, minPx: number, maxPx: number): number {
    if (!(onScreenPx > 0)) return 1;
    if (maxPx > 0 && onScreenPx > maxPx) return maxPx / onScreenPx;
    if (minPx > 0 && onScreenPx < minPx) return minPx / onScreenPx;
    return 1;
}

/** An axis-aligned rectangle on screen, y down: the shape {@link navigationScore} compares. */
export interface ScreenRectLike { x: number; y: number; width: number; height: number }

/**
 * How far `to` is from `from` for a step in the screen direction (`dx`, `dy`), each -1, 0 or 1 with exactly one of
 * them non-zero, y DOWN (dy = 1 is down the screen): lower is nearer, Infinity when `to` is not that way at all.
 * What a menu's arrow keys and pad stick pick the next button with.
 *
 * `to`'s centre must lie past `from`'s centre along the step. The score is the gap along the step (0 when the two
 * overlap), plus twice the gap across it (0 when they share a row or column), plus a twentieth of how far their
 * centres sit apart across it: a button straight ahead beats a nearer one off to the side, and among a row below,
 * the one under the middle wins.
 */
export function navigationScore(from: ScreenRectLike, to: ScreenRectLike, dx: number, dy: number): number {
    const horizontal = dx !== 0;
    const sign = horizontal ? Math.sign(dx) : Math.sign(dy);
    if (sign === 0) return Infinity;
    // Along the step: centres, then the gap from from's leading edge to to's trailing edge.
    const fromLo = horizontal ? from.x : from.y;
    const fromHi = fromLo + (horizontal ? from.width : from.height);
    const toLo = horizontal ? to.x : to.y;
    const toHi = toLo + (horizontal ? to.width : to.height);
    const along = ((toLo + toHi) - (fromLo + fromHi)) * 0.5 * sign;
    if (!(along > 1e-6)) return Infinity;
    const gapAlong = Math.max(0, sign > 0 ? toLo - fromHi : fromLo - toHi);
    // Across the step: the gap between the two spans, and their centres' offset.
    const fromA = horizontal ? from.y : from.x;
    const fromB = fromA + (horizontal ? from.height : from.width);
    const toA = horizontal ? to.y : to.x;
    const toB = toA + (horizontal ? to.height : to.width);
    const gapAcross = Math.max(0, toA - fromB, fromA - toB);
    const centreAcross = Math.abs((toA + toB) - (fromA + fromB)) * 0.5;
    return gapAlong + 2 * gapAcross + 0.05 * centreAcross;
}

/** One icon as {@link fanOutScreenIcons} lays it out: its centre on screen and its size, in the same units. */
export interface ScreenIcon { x: number; y: number; size: number }

/**
 * The block a group of icons fans out into ({@link fanOutScreenIcons}): its centre (the group's mean centre), the
 * size of one cell (the largest icon, plus the gap when there are two or more) and how many columns and rows it
 * takes: one row up to five, then as many rows as keep it about twice as wide as tall.
 */
export interface ScreenIconBlock { cx: number; cy: number; cell: number; cols: number; rows: number }

/** How many icons a fanned-out group lays side by side before it wraps into rows. */
const FAN_ROW_MAX = 5;

/** The block `members` (indices into `icons`) fan out into, `gap` apart. */
export function screenIconBlock(icons: readonly ScreenIcon[], members: readonly number[], gap: number): ScreenIconBlock {
    let cx = 0, cy = 0, cell = 0;
    for (const m of members) { cx += icons[m].x; cy += icons[m].y; cell = Math.max(cell, icons[m].size); }
    const count = Math.max(1, members.length);
    const cols = count <= FAN_ROW_MAX ? count : Math.ceil(Math.sqrt(count * 2));
    return { cx: cx / count, cy: cy / count, cell: count > 1 ? cell + gap : cell, cols, rows: Math.ceil(count / cols) };
}

/**
 * The crowds among `icons`: icons whose centres are within `near` x the larger one's size of each other
 * (transitively) are one group, and two groups whose fanned-out blocks ({@link screenIconBlock}, `gap` apart) would
 * overlap are merged into one, until none do (or a few rounds have passed). Every icon is in exactly one group, a
 * lone icon in a group of its own; each group lists its icons by index, in the order given.
 */
export function screenIconGroups(icons: readonly ScreenIcon[], gap: number, near = 0.6): number[][] {
    const n = icons.length;
    // Groups of icons on (about) the same spot, transitively.
    const owner = new Int32Array(n).fill(-1);
    let groups: number[][] = [];
    for (let i = 0; i < n; i++) {
        if (owner[i] >= 0) continue;
        const members = [i];
        owner[i] = i;
        for (let k = 0; k < members.length; k++) {
            const a = icons[members[k]];
            for (let j = i + 1; j < n; j++) {
                if (owner[j] >= 0) continue;
                const b = icons[j];
                const reach = near * Math.max(a.size, b.size);
                if (Math.abs(a.x - b.x) <= reach && Math.abs(a.y - b.y) <= reach) { owner[j] = i; members.push(j); }
            }
        }
        groups.push(members);
    }
    // Blocks that overlap are one crowd: merge them and lay it out again, until none do (or a few rounds have passed).
    for (let round = 0; round < 4 && groups.length > 1; round++) {
        const boxes = groups.map(g => screenIconBlock(icons, g, gap));
        const merged = groups.map((_, i) => i);
        const root = (i: number): number => (merged[i] === i ? i : (merged[i] = root(merged[i])));
        let any = false;
        for (let a = 0; a < groups.length; a++) for (let b = a + 1; b < groups.length; b++) {
            const p = boxes[a], q = boxes[b];
            const overlapX = Math.abs(p.cx - q.cx) < (p.cols * p.cell + q.cols * q.cell) / 2;
            const overlapY = Math.abs(p.cy - q.cy) < (p.rows * p.cell + q.rows * q.cell) / 2;
            if (overlapX && overlapY && root(a) !== root(b)) { merged[root(b)] = root(a); any = true; }
        }
        if (!any) break;
        const byRoot = new Map<number, number[]>();
        for (let g = 0; g < groups.length; g++) {
            const r = root(g);
            const list = byRoot.get(r) ?? [];
            list.push(...groups[g]);
            byRoot.set(r, list);
        }
        groups = [...byRoot.values()];
    }
    for (const g of groups) g.sort((p, q) => p - q);
    return groups;
}

/**
 * Icons that land on the same spot (a scene's environment nodes all at the origin, a lamp and its probe), spread
 * out so each can be seen and clicked: each group of two or more ({@link screenIconGroups}, or the `groups` given)
 * is laid out on its block's grid ({@link screenIconBlock}), `gap` apart, centred on the group's mean centre, so a
 * crowd seen from far away stays a block where it stands rather than a row across the view. Left to right by where
 * each icon was, icons on the very same spot in the order given (sort them by something stable). Returns the shift
 * of each icon, [dx, dy] pairs in its units; a lone icon's (and one in no group given) is zero.
 */
export function fanOutScreenIcons(icons: readonly ScreenIcon[], gap: number, near = 0.6,
                                  groups: readonly (readonly number[])[] = screenIconGroups(icons, gap, near)): Float32Array {
    const out = new Float32Array(icons.length * 2);
    for (const group of groups) {
        const count = group.length;
        if (count < 2) continue;
        // Left to right by where they were (half a unit counts as the same place), then in the order given.
        const members = [...group].sort((p, q) => (Math.abs(icons[p].x - icons[q].x) < 0.5 ? p - q : icons[p].x - icons[q].x));
        const { cx, cy, cell, cols, rows } = screenIconBlock(icons, members, gap);
        for (let k = 0; k < count; k++) {
            const m = members[k];
            const row = Math.floor(k / cols), col = k % cols;
            // The last row is centred on its own, when it is short.
            const inRow = row === rows - 1 ? count - row * cols : cols;
            out[2 * m] = cx + (col - (inRow - 1) / 2) * cell - icons[m].x;
            out[2 * m + 1] = cy + (row - (rows - 1) / 2) * cell - icons[m].y;
        }
    }
    return out;
}

/**
 * The clip-space (NDC) rectangle a placed unit quad covers: the corners `m x (+-0.5, +-0.5, 0, 1)` (the quad
 * `Geometry.Quad()` builds) through `viewProj`, padded by `padX` / `padY` NDC units, written into
 * `out[offset..offset+3]` as [x0, y0, x1, y1]. Returns one of the `CLIP_RECT_*` codes; `out` is written only
 * for {@link CLIP_RECT_BOUNDED}.
 *
 * Conservative by construction: a padded box round the four projected corners covers the quad they span, so
 * two rectangles that do not overlap are two draws that cannot touch the same pixel.
 */
export function quadClipRect(m: ArrayLike<number>, viewProj: ArrayLike<number>, padX: number, padY: number,
                             out: { [i: number]: number }, offset = 0): number {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, behind = 0;
    for (let k = 0; k < 4; k++) {
        const qx = (k & 1) ? 0.5 : -0.5, qy = (k & 2) ? 0.5 : -0.5;
        const wx = m[0] * qx + m[4] * qy + m[12], wy = m[1] * qx + m[5] * qy + m[13];
        const wz = m[2] * qx + m[6] * qy + m[14], ww = m[3] * qx + m[7] * qy + m[15];
        const cw = viewProj[3] * wx + viewProj[7] * wy + viewProj[11] * wz + viewProj[15] * ww;
        if (cw <= 1e-6) { behind++; continue; }
        const nx = (viewProj[0] * wx + viewProj[4] * wy + viewProj[8] * wz + viewProj[12] * ww) / cw;
        const ny = (viewProj[1] * wx + viewProj[5] * wy + viewProj[9] * wz + viewProj[13] * ww) / cw;
        if (nx < x0) x0 = nx;
        if (nx > x1) x1 = nx;
        if (ny < y0) y0 = ny;
        if (ny > y1) y1 = ny;
    }
    return clipRectResult(behind, 4, x0 - padX, y0 - padY, x1 + padX, y1 + padY, out, offset);
}

/** {@link quadClipRect} for a world-space axis-aligned box, by its eight corners: a tilemap chunk or depth band. */
export function boxClipRect(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number,
                            viewProj: ArrayLike<number>, padX: number, padY: number,
                            out: { [i: number]: number }, offset = 0): number {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, behind = 0;
    for (let k = 0; k < 8; k++) {
        const wx = (k & 1) ? maxX : minX, wy = (k & 2) ? maxY : minY, wz = (k & 4) ? maxZ : minZ;
        const cw = viewProj[3] * wx + viewProj[7] * wy + viewProj[11] * wz + viewProj[15];
        if (cw <= 1e-6) { behind++; continue; }
        const nx = (viewProj[0] * wx + viewProj[4] * wy + viewProj[8] * wz + viewProj[12]) / cw;
        const ny = (viewProj[1] * wx + viewProj[5] * wy + viewProj[9] * wz + viewProj[13]) / cw;
        if (nx < x0) x0 = nx;
        if (nx > x1) x1 = nx;
        if (ny < y0) y0 = ny;
        if (ny > y1) y1 = ny;
    }
    return clipRectResult(behind, 8, x0 - padX, y0 - padY, x1 + padX, y1 + padY, out, offset);
}

function clipRectResult(behind: number, corners: number, x0: number, y0: number, x1: number, y1: number,
                        out: { [i: number]: number }, offset: number): number {
    if (behind === corners) return CLIP_RECT_CULLED;
    if (behind > 0) return CLIP_RECT_UNBOUNDED;
    if (x1 < -1 || x0 > 1 || y1 < -1 || y0 > 1) return CLIP_RECT_CULLED;
    out[offset] = x0; out[offset + 1] = y0; out[offset + 2] = x1; out[offset + 3] = y1;
    return CLIP_RECT_BOUNDED;
}

/** Whether the rectangles [x0, y0, x1, y1] at `a[ai]` and `b[bi]` share any point (touching counts). */
export function rectsOverlap(a: ArrayLike<number>, ai: number, b: ArrayLike<number>, bi: number): boolean {
    return !(a[ai + 2] < b[bi] || b[bi + 2] < a[ai] || a[ai + 3] < b[bi + 1] || b[bi + 3] < a[ai + 1]);
}

// =================================================================================================
// 2D: sprite quads, the 2D camera, parallax
// =================================================================================================

/**
 * Size and pivot a sprite's unit quad in place: `m` is its world matrix with the quad's corners at
 * (+-0.5, +-0.5); after this it draws `width` by `height` (in the matrix's own units, before its scale)
 * with the point `pivot` of the image -- (0, 0) its bottom-left, (1, 1) its top-right, (0.5, 0.5) its
 * centre -- at the matrix's origin.
 */
export function spriteQuadInto(m: { [i: number]: number }, width: number, height: number,
                               pivotX: number, pivotY: number): void {
    for (let i = 0; i < 3; i++) { m[i] *= width; m[4 + i] *= height; }
    const ox = 0.5 - pivotX, oy = 0.5 - pivotY;
    m[12] += m[0] * ox + m[4] * oy;
    m[13] += m[1] * ox + m[5] * oy;
    m[14] += m[2] * ox + m[6] * oy;
}

/**
 * The matrix that lays a unit quad (corners at +-0.5, y up) over a world rectangle given by three of its corners: its
 * top-left, top-right and bottom-left. Its third axis is the rectangle's normal, one unit long. What a world UI panel
 * drawn into the frame draws with.
 */
export function quadFromCornersInto(out: mat4, topLeft: vec3, topRight: vec3, bottomLeft: vec3): mat4 {
    const xx = topRight[0] - topLeft[0], xy = topRight[1] - topLeft[1], xz = topRight[2] - topLeft[2];
    const yx = topLeft[0] - bottomLeft[0], yy = topLeft[1] - bottomLeft[1], yz = topLeft[2] - bottomLeft[2];
    let nx = xy * yz - xz * yy, ny = xz * yx - xx * yz, nz = xx * yy - xy * yx;
    const n = Math.hypot(nx, ny, nz) || 1;
    nx /= n; ny /= n; nz /= n;
    out[0] = xx; out[1] = xy; out[2] = xz; out[3] = 0;
    out[4] = yx; out[5] = yy; out[6] = yz; out[7] = 0;
    out[8] = nx; out[9] = ny; out[10] = nz; out[11] = 0;
    out[12] = (topRight[0] + bottomLeft[0]) / 2;
    out[13] = (topRight[1] + bottomLeft[1]) / 2;
    out[14] = (topRight[2] + bottomLeft[2]) / 2;
    out[15] = 1;
    return out;
}

/**
 * A point of the screen (`x`, `y` in CSS pixels, top-down) at the normalized depth `ndcZ`, back in the world through
 * `invViewProj` (the inverse of the camera's projection times view). Null when it has no image (w of zero).
 */
export function unprojectScreenInto(out: vec3, invViewProj: mat4, x: number, y: number, ndcZ: number,
                                    viewportWidth: number, viewportHeight: number): vec3 | null {
    const nx = (x / viewportWidth) * 2 - 1;
    const ny = 1 - (y / viewportHeight) * 2;
    const m = invViewProj;
    const w = m[3] * nx + m[7] * ny + m[11] * ndcZ + m[15];
    if (Math.abs(w) < 1e-12) return null;
    out[0] = (m[0] * nx + m[4] * ny + m[8] * ndcZ + m[12]) / w;
    out[1] = (m[1] * nx + m[5] * ny + m[9] * ndcZ + m[13]) / w;
    out[2] = (m[2] * nx + m[6] * ny + m[10] * ndcZ + m[14]) / w;
    return out;
}

/** What a 2D camera shows: its pixel scale and the size of its view in virtual (art) pixels. */
export interface Camera2DLayout {
    /** Screen pixels per art pixel. A whole number when pixel-perfect. */
    scale: number;
    /** The view in art pixels: the screen size over `scale`. */
    virtualWidth: number;
    virtualHeight: number;
}

/**
 * A 2D camera's layout on a `viewWidth` x `viewHeight` screen. `fit` is the scale at which the reference
 * resolution just fits the screen; `zoom` multiplies it. Pixel-perfect rounds the scale DOWN to a whole
 * number (never below 1), so every art pixel is the same number of screen pixels, and the view shows
 * however many art pixels that scale leaves room for -- at least the reference resolution at zoom 1.
 */
export function camera2DLayout(viewWidth: number, viewHeight: number, refWidth: number, refHeight: number,
                               zoom: number, pixelPerfect: boolean, out: Camera2DLayout): Camera2DLayout {
    const vw = Math.max(1, viewWidth), vh = Math.max(1, viewHeight);
    const fit = camera2DFit(viewWidth, viewHeight, refWidth, refHeight);
    const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
    out.scale = pixelPerfect ? Math.max(1, Math.floor(fit * z + 1e-6)) : Math.max(1e-6, fit * z);
    out.virtualWidth = vw / out.scale;
    out.virtualHeight = vh / out.scale;
    return out;
}

/** The scale at which a `refWidth` x `refHeight` reference resolution just fits a `viewWidth` x `viewHeight` screen. */
export function camera2DFit(viewWidth: number, viewHeight: number, refWidth: number, refHeight: number): number {
    return Math.min(Math.max(1, viewWidth) / Math.max(1, refWidth), Math.max(1, viewHeight) / Math.max(1, refHeight));
}

/**
 * The zoom a 2D camera at `zoom` is actually seen at: pixel-perfect, the one its whole-number scale works out to
 * ({@link camera2DLayout} rounds the scale down), so a change of zoom can glide from and to what is on screen rather
 * than jump at either end. Not pixel-perfect: `zoom` itself.
 */
export function shownZoom2D(viewWidth: number, viewHeight: number, refWidth: number, refHeight: number,
                            zoom: number, pixelPerfect: boolean): number {
    const z = zoom > 0 && Number.isFinite(zoom) ? zoom : 1;
    if (!pixelPerfect) return z;
    const fit = camera2DFit(viewWidth, viewHeight, refWidth, refHeight);
    return Math.max(1, Math.floor(fit * z + 1e-6)) / fit;
}

/**
 * The art-resolution target a pixel-perfect 2D frame draws into, for a `viewWidth` x `viewHeight` screen at `scale`
 * screen pixels per art pixel, with `margin` art pixels all round (for the sub-pixel shift of the upscale). Both sides
 * are EVEN: the snapped camera sits on an art pixel and sees half the target each way, so an odd side would put its
 * edges, and every pixel centre, half an art pixel off the texel grid. Each tile would then sample its neighbour's
 * edge row in the atlas: tiles drawn a pixel off, and a line of background where that neighbour is transparent.
 */
export function pixelPerfectTargetSize(viewWidth: number, viewHeight: number, scale: number, margin: number): [number, number] {
    const s = Math.max(1, Math.round(scale));
    const side = (v: number) => {
        const n = Math.ceil(Math.max(1, v) / s) + 2 * Math.max(0, Math.round(margin));
        return n + (n & 1);
    };
    return [side(viewWidth), side(viewHeight)];
}

/**
 * One axis of a dead-zone follow: the camera centre `camera` moves only as far as it takes to keep
 * `target` within `half` of it.
 */
export function deadzoneAxis(camera: number, target: number, half: number): number {
    const h = Math.max(0, half);
    if (target > camera + h) return target - h;
    if (target < camera - h) return target + h;
    return camera;
}

/** How a value goes from where it is to where it is going: at once, at an even pace, or eased at one end or both. */
export type TransitionEasing = 'instant' | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';
export const TRANSITION_EASINGS: readonly TransitionEasing[] = ['instant', 'linear', 'easeIn', 'easeOut', 'easeInOut'];

/**
 * How far through a change of `easing` its progress `t` (0..1, clamped) has gone, 0..1: `instant` is all the way at
 * once, `easeIn` (t^2) starts slow, `easeOut` (1 - (1 - t)^2) ends slow, `easeInOut` (smoothstep) does both.
 */
export function easeTransition(easing: TransitionEasing, t: number): number {
    const x = t < 0 ? 0 : t > 1 ? 1 : t;
    switch (easing) {
        case 'instant': return 1;
        case 'easeIn': return x * x;
        case 'easeOut': return 1 - (1 - x) * (1 - x);
        case 'easeInOut': return x * x * (3 - 2 * x);
        default: return x;
    }
}

/**
 * The easings a UI animation (`node.animate`) takes: the transition easings, plus a stronger ease out (`easeOutCubic`)
 * and in-out (`easeInOutCubic`), one that overshoots a little and settles (`easeOutBack`, a button popping in) and one
 * that springs (`easeOutElastic`).
 */
export type UIEasing = TransitionEasing | 'easeOutCubic' | 'easeInOutCubic' | 'easeOutBack' | 'easeOutElastic';
export const UI_EASINGS: readonly UIEasing[] = [...TRANSITION_EASINGS, 'easeOutCubic', 'easeInOutCubic', 'easeOutBack', 'easeOutElastic'];

/** How far through a UI animation of `easing` its progress `t` (0..1, clamped) has gone: 0 at the start, 1 at the end. */
export function easeUI(easing: UIEasing, t: number): number {
    const x = t < 0 ? 0 : t > 1 ? 1 : t;
    switch (easing) {
        case 'easeOutCubic': return 1 - (1 - x) ** 3;
        case 'easeInOutCubic': return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
        case 'easeOutBack': { const c = 1.70158; return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2; }
        case 'easeOutElastic': return x === 0 || x === 1 ? x : 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * (2 * Math.PI) / 3) + 1;
        default: return easeTransition(easing, x);
    }
}

/**
 * A zoom `k` (0..1) of the way from `from` to `to`, geometrically: each step scales the view by the same factor, so
 * 1 to 4 passes 2 halfway and the change looks even. A zoom that is not positive is met linearly.
 */
export function zoomBetween(from: number, to: number, k: number): number {
    if (!(from > 0) || !(to > 0)) return from + (to - from) * k;
    return from * Math.pow(to / from, k);
}

/**
 * One axis of a camera confined to [min, max]: the centre that keeps a view of half-width `halfView`
 * inside it, or the middle of the range when the range is narrower than the view.
 */
export function confineAxis(center: number, halfView: number, min: number, max: number): number {
    if (!(max > min)) return center;
    if (max - min <= 2 * halfView) return (min + max) * 0.5;
    return Math.min(max - halfView, Math.max(min + halfView, center));
}

/** A critically damped spring's state for {@link smoothDamp}. */
export interface SmoothDampState { velocity: number; }

/**
 * Ease `current` toward `target` with a critically damped spring that settles in about `smoothTime`
 * seconds, frame-rate independent (Game Programming Gems 4, 1.10). `smoothTime` 0 or less snaps.
 */
export function smoothDamp(current: number, target: number, state: SmoothDampState, smoothTime: number, dt: number): number {
    if (!(smoothTime > 0) || !(dt > 0)) { state.velocity = 0; return target; }
    const omega = 2 / smoothTime;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = current - target;
    const temp = (state.velocity + omega * change) * dt;
    state.velocity = (state.velocity - omega * temp) * exp;
    let result = target + (change + temp) * exp;
    // No overshoot past the target.
    if ((target - current > 0) === (result > target)) { result = target; state.velocity = 0; }
    return result;
}

/** `value` on the nearest multiple of `step`; `step` 0 or less leaves it. */
export function snapToGrid(value: number, step: number): number {
    return step > 0 ? Math.round(value / step) * step : value;
}

/** One axis of a parallax layer's quad: where it spans and which part of its image it shows there. */
export interface ParallaxSpan {
    /** The quad's extent on the axis, world units. */
    min: number;
    max: number;
    /** The image coordinates at those edges, in repeats of the image: 0 its first edge, 1 its far one. */
    from: number;
    to: number;
}

/**
 * One axis of a parallax layer (ParallaxLayerNode): an image `unit` wide whose centre sits at `origin`
 * moved by `parallax` of the camera's travel -- 1 moves with the world, 0 stays with the camera.
 * Repeating, it covers the view [`viewCenter` +- `halfView`] exactly, with the image coordinates running
 * on past 1 to tile; otherwise it is the image once, where its centre is.
 */
export function parallaxSpan(viewCenter: number, halfView: number, origin: number, unit: number,
                             parallax: number, repeat: boolean, out: ParallaxSpan): ParallaxSpan {
    const u = Math.abs(unit) > 1e-9 ? Math.abs(unit) : 1;
    const anchor = origin + viewCenter * (1 - parallax);
    const start = anchor - u * 0.5;
    if (repeat) {
        out.min = viewCenter - halfView;
        out.max = viewCenter + halfView;
    } else {
        out.min = start;
        out.max = start + u;
    }
    out.from = (out.min - start) / u;
    out.to = (out.max - start) / u;
    return out;
}

/** Whether the rectangles [minX, minY, maxX, maxY] `a` and `b` overlap; touching edges do not. */
export function rects2DIntersect(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
    return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
}

/**
 * The height of a slope's surface at `t` across it (0 its left edge, 1 its right), from its heights at the
 * two edges: a straight line, clamped to the edges.
 */
export function slopeHeightAt(left: number, right: number, t: number): number {
    const u = t < 0 ? 0 : t > 1 ? 1 : t;
    return left + (right - left) * u;
}

/** `current` moved toward `target` by at most `maxDelta` (never past it). */
export function moveToward(current: number, target: number, maxDelta: number): number {
    if (current < target) return Math.min(target, current + maxDelta);
    return Math.max(target, current - maxDelta);
}

/**
 * Move the 2D vector `v` toward (tx, ty) by at most `maxDelta` along the straight line between them,
 * in place: a flier easing to a new velocity, which a per-axis {@link moveToward} would bend.
 */
export function moveToward2D(v: [number, number], tx: number, ty: number, maxDelta: number): [number, number] {
    const dx = tx - v[0], dy = ty - v[1];
    const d = Math.hypot(dx, dy);
    if (d <= maxDelta || d === 0) { v[0] = tx; v[1] = ty; return v; }
    const k = maxDelta / d;
    v[0] += dx * k; v[1] += dy * k;
    return v;
}

// --- Small linear systems and image-plane lines ---------------------------------------------------

/**
 * Solve the n×n system `a·x = b` by Gaussian elimination with partial pivoting (a camera solve's normal
 * equations, a least-squares fit). `a` is row-major; neither argument is changed. Null when the system is
 * singular (a pivot below `eps` times the largest entry).
 */
export function solveLinear(a: ArrayLike<ArrayLike<number>>, b: ArrayLike<number>, eps = 1e-12): number[] | null {
    const n = b.length;
    const m: number[][] = [];
    let scale = 0;
    for (let i = 0; i < n; i++) {
        const row: number[] = [];
        for (let j = 0; j < n; j++) { row.push(a[i][j]); scale = Math.max(scale, Math.abs(a[i][j])); }
        row.push(b[i]);
        m.push(row);
    }
    if (!(scale > 0)) return null;
    for (let c = 0; c < n; c++) {
        let p = c;
        for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
        if (Math.abs(m[p][c]) <= eps * scale) return null;
        if (p !== c) { const t = m[p]; m[p] = m[c]; m[c] = t; }
        for (let r = c + 1; r < n; r++) {
            const k = m[r][c] / m[c][c];
            if (k === 0) continue;
            for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
        }
    }
    const x = new Array<number>(n).fill(0);
    for (let r = n - 1; r >= 0; r--) {
        let s = m[r][n];
        for (let j = r + 1; j < n; j++) s -= m[r][j] * x[j];
        x[r] = s / m[r][r];
    }
    return x.every(Number.isFinite) ? x : null;
}

/** The line through two image points, in homogeneous form [a, b, c] (a·x + b·y + c = 0). */
export function lineThrough(p: ArrayLike<number>, q: ArrayLike<number>): [number, number, number] {
    return [p[1] - q[1], q[0] - p[0], p[0] * q[1] - q[0] * p[1]];
}

/**
 * Where two homogeneous lines cross (a vanishing point, for two images of parallel lines). Null when they
 * are parallel in the image too: the crossing is at infinity.
 */
export function intersectLines(l: ArrayLike<number>, m: ArrayLike<number>, eps = 1e-12): [number, number] | null {
    const x = l[1] * m[2] - l[2] * m[1];
    const y = l[2] * m[0] - l[0] * m[2];
    const w = l[0] * m[1] - l[1] * m[0];
    const size = Math.hypot(l[0], l[1]) * Math.hypot(m[0], m[1]);
    if (!(Math.abs(w) > eps * Math.max(1e-300, size))) return null;
    return [x / w, y / w];
}

// ---- reactive ragdolls (physics/reactive/) ----

/** The rotation vector (axis × angle, the short way round) of a unit quaternion [x y z w]. */
export function quatToRotationVector(q: ArrayLike<number>): Vec3Tuple {
    let x = q[0], y = q[1], z = q[2], w = q[3];
    if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
    const s = Math.hypot(x, y, z);
    if (s < 1e-12) return [2 * x, 2 * y, 2 * z];
    const k = 2 * Math.atan2(s, w) / s;
    return [x * k, y * k, z * k];
}

/** The unit quaternion [x y z w] turning by rotation vector `v` (axis × angle). */
export function rotationVectorToQuat(v: ArrayLike<number>): [number, number, number, number] {
    const angle = Math.hypot(v[0], v[1], v[2]);
    if (angle < 1e-12) return [v[0] / 2, v[1] / 2, v[2] / 2, 1];
    const s = Math.sin(angle / 2) / angle;
    return [v[0] * s, v[1] * s, v[2] * s, Math.cos(angle / 2)];
}

/** Spherical blend of unit quaternions [x y z w] from `a` (t = 0) to `b` (t = 1), the short way round. */
export function quatSlerpTuple(a: ArrayLike<number>, b: ArrayLike<number>, t: number): [number, number, number, number] {
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let cos = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let k0: number, k1: number;
    if (cos > 0.9995) { k0 = 1 - t; k1 = t; }
    else {
        const omega = Math.acos(Math.min(1, cos)), sin = Math.sin(omega);
        k0 = Math.sin((1 - t) * omega) / sin; k1 = Math.sin(t * omega) / sin;
    }
    const x = a[0] * k0 + bx * k1, y = a[1] * k0 + by * k1, z = a[2] * k0 + bz * k1, w = a[3] * k0 + bw * k1;
    const n = Math.hypot(x, y, z, w) || 1;
    return [x / n, y / n, z / n, w / n];
}

/** The shortest rotation [x y z w] turning unit direction `from` onto unit direction `to`. */
export function quatFromToTuple(from: ArrayLike<number>, to: ArrayLike<number>): [number, number, number, number] {
    const d = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
    if (d < -0.999999) {
        // Half a turn about any axis square to `from`.
        let ax = 0, ay = -from[2], az = from[1];
        if (Math.hypot(ax, ay, az) < 1e-6) { ax = from[2]; ay = 0; az = -from[0]; }
        const n = Math.hypot(ax, ay, az) || 1;
        return [ax / n, ay / n, az / n, 0];
    }
    const cx = from[1] * to[2] - from[2] * to[1], cy = from[2] * to[0] - from[0] * to[2], cz = from[0] * to[1] - from[1] * to[0];
    const w = 1 + d, n = Math.hypot(cx, cy, cz, w) || 1;
    return [cx / n, cy / n, cz / n, w / n];
}

/**
 * The convex hull of 2D points [x, y] (Andrew's monotone chain), counter-clockwise, collinear points dropped.
 * Fewer than three distinct points come back as they are (a point or a segment).
 */
export function convexHull2D(points: readonly (readonly [number, number])[]): [number, number][] {
    const p = points.map(q => [q[0], q[1]] as [number, number]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower: [number, number][] = [], upper: [number, number][] = [];
    for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
    for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
    lower.pop(); upper.pop();
    return lower.concat(upper);
}

/**
 * Signed distance from 2D point (x, y) to a convex polygon (counter-clockwise, as convexHull2D gives it):
 * negative inside, positive outside. A segment or a point measures its distance (positive). Infinity for none.
 */
export function convexPolygonDistance2D(poly: readonly (readonly [number, number])[], x: number, y: number): number {
    const n = poly.length;
    if (n === 0) return Infinity;
    const segDist = (a: readonly number[], b: readonly number[]) => {
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
        return Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t);
    };
    if (n === 1) return Math.hypot(x - poly[0][0], y - poly[0][1]);
    if (n === 2) return segDist(poly[0], poly[1]);
    let inside = true, best = Infinity;
    for (let i = 0; i < n; i++) {
        const a = poly[i], b = poly[(i + 1) % n];
        if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) inside = false;
        best = Math.min(best, segDist(a, b));
    }
    return inside ? -best : best;
}

/** How many corners {@link capsulePolygon2D} gives a capsule or a circle. */
export const CAPSULE_2D_CORNERS = 12;
// Its corners' directions: every 30 degrees from 15, so the outline has a flat top, bottom and sides.
const _CAPSULE_COS: number[] = [];
const _CAPSULE_SIN: number[] = [];
for (let i = 0; i < CAPSULE_2D_CORNERS; i++) {
    const a = (15 + 30 * i) * Math.PI / 180;
    _CAPSULE_COS.push(Math.cos(a));
    _CAPSULE_SIN.push(Math.sin(a));
}

/**
 * A capsule's outline in 2D, `halfWidth` by `halfHeight` round (cx, cy), as {@link CAPSULE_2D_CORNERS} corners
 * counter-clockwise, written into `out` as flat xy pairs from `offset`: a circle of the smaller half's radius cut
 * through its middle and pulled apart along the longer side. With equal halves it is a circle's 12-gon (within 1.7%
 * of the radius), with a flat top, bottom and sides. Returns `out`.
 */
export function capsulePolygon2D(cx: number, cy: number, halfWidth: number, halfHeight: number,
                                 out: number[] = [], offset = 0): number[] {
    const r = Math.max(0, Math.min(halfWidth, halfHeight));
    const ex = Math.max(0, halfWidth - r), ey = Math.max(0, halfHeight - r);
    for (let i = 0; i < CAPSULE_2D_CORNERS; i++) {
        const c = _CAPSULE_COS[i], s = _CAPSULE_SIN[i];
        out[offset + i * 2] = cx + r * c + (c > 0 ? ex : -ex);
        out[offset + i * 2 + 1] = cy + r * s + (s > 0 ? ey : -ey);
    }
    return out;
}

/** Twice the signed area of a polygon (flat xy pairs, `count` corners): positive counter-clockwise. */
export function polygonArea2x2D(pts: ArrayLike<number>, count: number): number {
    let a = 0;
    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        a += pts[i * 2] * pts[j * 2 + 1] - pts[j * 2] * pts[i * 2 + 1];
    }
    return a;
}

/**
 * A polygon that does not cross itself (flat xy pairs, counter-clockwise, folding inward or not) as triangles: three
 * corner indices each, counter-clockwise. By clipping ears. An outline that does cross itself still gives triangles,
 * though not all of them right.
 */
export function triangulatePolygon2D(pts: ArrayLike<number>): number[] {
    const left: number[] = [], out: number[] = [];
    for (let i = 0; i < Math.floor(pts.length / 2); i++) left.push(i);
    const turn = (a: number, b: number, c: number) =>
        (pts[b * 2] - pts[a * 2]) * (pts[c * 2 + 1] - pts[a * 2 + 1]) - (pts[b * 2 + 1] - pts[a * 2 + 1]) * (pts[c * 2] - pts[a * 2]);
    const same = (a: number, b: number) => pts[a * 2] === pts[b * 2] && pts[a * 2 + 1] === pts[b * 2 + 1];
    while (left.length > 3) {
        const n = left.length;
        let ear = -1, flat = -1;
        for (let i = 0; i < n && ear < 0; i++) {
            const a = left[(i + n - 1) % n], b = left[i], c = left[(i + 1) % n], area = turn(a, b, c);
            if (area <= 0) { if (area === 0 && flat < 0) flat = i; continue; }
            // An ear: no other corner is inside it. One in the same place as one of its own is not in the way.
            let clear = true;
            for (const p of left) {
                if (p === a || p === b || p === c || same(p, a) || same(p, b) || same(p, c)) continue;
                if (turn(a, b, p) >= 0 && turn(b, c, p) >= 0 && turn(c, a, p) >= 0) { clear = false; break; }
            }
            if (clear) ear = i;
        }
        // Nothing to clip: a corner on a straight run goes for nothing, else the outline crosses itself.
        const at = ear >= 0 ? ear : flat >= 0 ? flat : 0;
        if (ear >= 0 || flat < 0) out.push(left[(at + n - 1) % n], left[at], left[(at + 1) % n]);
        left.splice(at, 1);
    }
    if (left.length === 3 && turn(left[0], left[1], left[2]) > 0) out.push(left[0], left[1], left[2]);
    return out;
}

/**
 * A polygon that does not cross itself (flat xy pairs, counter-clockwise) as convex ones covering it, flat xy pairs,
 * counter-clockwise: itself when it does not fold inward, else its triangles joined wherever two make a convex piece.
 */
export function convexPieces2D(pts: ArrayLike<number>): number[][] {
    const n = Math.floor(pts.length / 2);
    if (n < 3) return [];
    const corner = (loop: readonly number[], i: number) => {
        const a = loop[(i + loop.length - 1) % loop.length], b = loop[i % loop.length], c = loop[(i + 1) % loop.length];
        return (pts[b * 2] - pts[a * 2]) * (pts[c * 2 + 1] - pts[b * 2 + 1]) - (pts[b * 2 + 1] - pts[a * 2 + 1]) * (pts[c * 2] - pts[b * 2]);
    };
    const convex = (loop: readonly number[]) => loop.every((_, i) => corner(loop, i) >= -1e-12);
    const whole = Array.from({ length: n }, (_, i) => i);
    let loops: number[][];
    if (convex(whole)) loops = [whole];
    else {
        loops = [];
        const tris = triangulatePolygon2D(pts);
        for (let i = 0; i < tris.length; i += 3) loops.push([tris[i], tris[i + 1], tris[i + 2]]);
        for (let merged = true; merged;) {
            merged = false;
            for (let i = 0; i < loops.length && !merged; i++) for (let j = i + 1; j < loops.length && !merged; j++) {
                const a = loops[i], b = loops[j];
                for (let e = 0; e < a.length && !merged; e++) {
                    // The edge e to e + 1 of one, run the other way by the other.
                    const from = a[e], to = a[(e + 1) % a.length], k = b.indexOf(to);
                    if (k < 0 || b[(k + 1) % b.length] !== from) continue;
                    const joined: number[] = [];
                    for (let s = 1; s <= a.length; s++) joined.push(a[(e + s) % a.length]);
                    for (let s = 2; s < b.length; s++) joined.push(b[(k + s) % b.length]);
                    if (!convex(joined)) continue;
                    loops[i] = joined;
                    loops.splice(j, 1);
                    merged = true;
                }
            }
        }
    }
    return loops.map(loop => loop.flatMap(i => [pts[i * 2], pts[i * 2 + 1]]));
}

/** Whether (x, y) is inside a convex polygon (flat xy pairs, counter-clockwise, `count` corners), its edges included. */
export function pointInConvexPolygon2D(pts: ArrayLike<number>, count: number, x: number, y: number): boolean {
    if (count < 3) return false;
    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const ax = pts[i * 2], ay = pts[i * 2 + 1];
        if ((pts[j * 2] - ax) * (y - ay) - (pts[j * 2 + 1] - ay) * (x - ax) < 0) return false;
    }
    return true;
}

/**
 * Whether the rectangle [minX, minY, maxX, maxY] and a convex polygon (flat xy pairs, counter-clockwise, `count`
 * corners) overlap, by separating axes: the rectangle's two and each edge's normal. Touching is not overlapping.
 */
export function rectOverlapsConvexPolygon2D(pts: ArrayLike<number>, count: number,
                                            minX: number, minY: number, maxX: number, maxY: number): boolean {
    if (count < 3) return false;
    const EPS = 1e-9;
    let pminX = Infinity, pminY = Infinity, pmaxX = -Infinity, pmaxY = -Infinity;
    for (let i = 0; i < count; i++) {
        const x = pts[i * 2], y = pts[i * 2 + 1];
        if (x < pminX) pminX = x; if (x > pmaxX) pmaxX = x;
        if (y < pminY) pminY = y; if (y > pmaxY) pmaxY = y;
    }
    if (pmaxX <= minX + EPS || pminX >= maxX - EPS || pmaxY <= minY + EPS || pminY >= maxY - EPS) return false;
    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const ax = pts[i * 2], ay = pts[i * 2 + 1];
        // The outward normal of a counter-clockwise edge; the polygon lies at or below `a`'s projection on it.
        const nx = pts[j * 2 + 1] - ay, ny = -(pts[j * 2] - ax);
        const limit = nx * ax + ny * ay;
        // The rectangle's corner furthest against the normal.
        const near = nx * (nx > 0 ? minX : maxX) + ny * (ny > 0 ? minY : maxY);
        if (near >= limit - EPS * Math.hypot(nx, ny)) return false;
    }
    return true;
}

/**
 * Where the ray from (ox, oy) along (dx, dy) enters a convex polygon (flat xy pairs, counter-clockwise, `count`
 * corners), by Cyrus-Beck clipping: writes [t, edge] into `out` -- `t` in lengths of (dx, dy), 0 when the ray starts
 * inside, and the edge it crossed in by (its first corner's index; -1 when it starts inside) -- and returns true; false
 * when it misses the polygon within `maxT`.
 */
export function rayEntersConvexPolygon2D(pts: ArrayLike<number>, count: number, ox: number, oy: number,
                                         dx: number, dy: number, maxT: number, out: [number, number]): boolean {
    if (count < 3) return false;
    let tIn = 0, tOut = maxT, edge = -1;
    for (let i = 0; i < count; i++) {
        const j = (i + 1) % count;
        const ax = pts[i * 2], ay = pts[i * 2 + 1];
        const nx = pts[j * 2 + 1] - ay, ny = -(pts[j * 2] - ax);
        const denom = nx * dx + ny * dy;
        // How far outside this edge's line the origin is (> 0 outside).
        const dist = nx * (ox - ax) + ny * (oy - ay);
        if (denom === 0) {
            if (dist > 0) return false;
            continue;
        }
        const t = -dist / denom;
        if (denom < 0) { if (t > tIn) { tIn = t; edge = i; } }
        else if (t < tOut) tOut = t;
        if (tIn > tOut) return false;
    }
    out[0] = tIn;
    out[1] = edge;
    return true;
}

/**
 * Where a body balancing over a point must step to stop (the linear inverted pendulum's capture point): its
 * centre of mass's ground position plus its velocity times √(height / g). Horizontal [x, z].
 */
export function capturePoint(com: ArrayLike<number>, velocity: ArrayLike<number>, height: number, gravity = 9.81): [number, number] {
    const t = Math.sqrt(Math.max(0, height) / Math.max(1e-6, gravity));
    return [com[0] + velocity[0] * t, com[2] + velocity[2] * t];
}

// Rigid poses [px py pz qx qy qz qw], written into `out` (no allocation: a skin drawn from its bodies every frame).
// `out` may be `a` or `b`.

/** The pose `b` (in `a`'s frame) carried into `a`'s parent frame: a · b. */
export function poseMultiplyInto(a: ArrayLike<number>, b: ArrayLike<number>, out: number[]): number[] {
    const ax = a[3], ay = a[4], az = a[5], aw = a[6], bx = b[3], by = b[4], bz = b[5], bw = b[6];
    // a's rotation applied to b's position.
    const px = b[0], py = b[1], pz = b[2];
    const tx = 2 * (ay * pz - az * py), ty = 2 * (az * px - ax * pz), tz = 2 * (ax * py - ay * px);
    const rx = px + aw * tx + (ay * tz - az * ty), ry = py + aw * ty + (az * tx - ax * tz), rz = pz + aw * tz + (ax * ty - ay * tx);
    out[0] = a[0] + rx; out[1] = a[1] + ry; out[2] = a[2] + rz;
    out[3] = aw * bx + ax * bw + ay * bz - az * by;
    out[4] = aw * by - ax * bz + ay * bw + az * bx;
    out[5] = aw * bz + ax * by - ay * bx + az * bw;
    out[6] = aw * bw - ax * bx - ay * by - az * bz;
    return out;
}

/** The pose `b` in `a`'s frame: inv(a) · b. */
export function poseRelativeInto(a: ArrayLike<number>, b: ArrayLike<number>, out: number[]): number[] {
    const ax = -a[3], ay = -a[4], az = -a[5], aw = a[6], bx = b[3], by = b[4], bz = b[5], bw = b[6];
    const px = b[0] - a[0], py = b[1] - a[1], pz = b[2] - a[2];
    const tx = 2 * (ay * pz - az * py), ty = 2 * (az * px - ax * pz), tz = 2 * (ax * py - ay * px);
    out[0] = px + aw * tx + (ay * tz - az * ty); out[1] = py + aw * ty + (az * tx - ax * tz); out[2] = pz + aw * tz + (ax * ty - ay * tx);
    out[3] = aw * bx + ax * bw + ay * bz - az * by;
    out[4] = aw * by - ax * bz + ay * bw + az * bx;
    out[5] = aw * bz + ax * by - ay * bx + az * bw;
    out[6] = aw * bw - ax * bx - ay * by - az * bz;
    return out;
}

/** From pose `a` (t = 0) toward `b` (t = 1): the positions lerped, the rotations slerped the short way round. */
export function poseLerpInto(a: ArrayLike<number>, b: ArrayLike<number>, t: number, out: number[]): number[] {
    let bx = b[3], by = b[4], bz = b[5], bw = b[6];
    let cos = a[3] * bx + a[4] * by + a[5] * bz + a[6] * bw;
    if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let k0: number, k1: number;
    if (cos > 0.9995) { k0 = 1 - t; k1 = t; }
    else { const omega = Math.acos(Math.min(1, cos)), sin = Math.sin(omega); k0 = Math.sin((1 - t) * omega) / sin; k1 = Math.sin(t * omega) / sin; }
    const x = a[3] * k0 + bx * k1, y = a[4] * k0 + by * k1, z = a[5] * k0 + bz * k1, w = a[6] * k0 + bw * k1;
    const n = Math.hypot(x, y, z, w) || 1;
    out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
    out[3] = x / n; out[4] = y / n; out[5] = z / n; out[6] = w / n;
    return out;
}

/**
 * A unit quaternion [x y z w] split about a unit `axis`: its twist (the turn about the axis, the short way round, as a
 * quaternion and a signed angle) and its swing (what is left, q = swing · twist). A hinge keeps the twist alone.
 */
export function quatSwingTwistTuple(q: ArrayLike<number>, axis: ArrayLike<number>): { swing: [number, number, number, number]; twist: [number, number, number, number]; angle: number } {
    let x = q[0], y = q[1], z = q[2], w = q[3];
    if (w < 0) { x = -x; y = -y; z = -z; w = -w; }
    const d = x * axis[0] + y * axis[1] + z * axis[2];
    let tx = axis[0] * d, ty = axis[1] * d, tz = axis[2] * d, tw = w;
    const n = Math.hypot(tx, ty, tz, tw);
    if (n < 1e-9) { tx = 0; ty = 0; tz = 0; tw = 1; }
    else { tx /= n; ty /= n; tz /= n; tw /= n; }
    const angle = 2 * Math.atan2(tx * axis[0] + ty * axis[1] + tz * axis[2], tw);
    // swing = q · inv(twist)
    const swing: [number, number, number, number] = [
        w * -tx + x * tw + y * -tz - z * -ty,
        w * -ty - x * -tz + y * tw + z * -tx,
        w * -tz + x * -ty - y * -tx + z * tw,
        w * tw - x * -tx - y * -ty - z * -tz,
    ];
    return { swing, twist: [tx, ty, tz, tw], angle };
}

// ---------------------------------------------------------------------------------------------------------------
// Cube maps and equirectangular panoramas (the HDRI sky conversion, editor utils/hdri).
// ---------------------------------------------------------------------------------------------------------------

/** The six faces of a cubemap, in the order it holds them: +X, -X, +Y, -Y, +Z, -Z. */
export const CUBE_FACES = ['+X', '-X', '+Y', '-Y', '+Z', '-Z'] as const;

/**
 * The direction (not normalised) through the point (s, t) of cube face `face` (an index into CUBE_FACES), with s
 * and t in [0, 1] and t = 0 the face image's top row. The GL / WebGPU cubemap convention, which the Skybox samples
 * with its cube's local position: s = (sc / |ma| + 1) / 2, t = (tc / |ma| + 1) / 2 for the major axis ma.
 */
export function cubeFaceTexelDirection(face: number, s: number, t: number, out: number[] | Float32Array = [0, 0, 0]): number[] | Float32Array {
    const sc = 2 * s - 1;
    const tc = 2 * t - 1;
    switch (face) {
        case 0: out[0] = 1; out[1] = -tc; out[2] = -sc; break;   // +X
        case 1: out[0] = -1; out[1] = -tc; out[2] = sc; break;   // -X
        case 2: out[0] = sc; out[1] = 1; out[2] = tc; break;     // +Y
        case 3: out[0] = sc; out[1] = -1; out[2] = -tc; break;   // -Y
        case 4: out[0] = sc; out[1] = -tc; out[2] = 1; break;    // +Z
        default: out[0] = -sc; out[1] = -tc; out[2] = -1; break; // -Z
    }
    return out;
}

/** The cube face and face point (s, t in [0, 1], t = 0 at the top) a direction looks through: cubeFaceTexelDirection's inverse. */
export function directionToCubeFaceTexel(x: number, y: number, z: number): { face: number; s: number; t: number } {
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    let face: number, sc: number, tc: number, ma: number;
    if (ax >= ay && ax >= az) {
        ma = ax;
        if (x >= 0) { face = 0; sc = -z; tc = -y; } else { face = 1; sc = z; tc = -y; }
    } else if (ay >= az) {
        ma = ay;
        if (y >= 0) { face = 2; sc = x; tc = z; } else { face = 3; sc = x; tc = -z; }
    } else {
        ma = az;
        if (z >= 0) { face = 4; sc = x; tc = -y; } else { face = 5; sc = -x; tc = -y; }
    }
    const inv = ma > 0 ? 1 / ma : 0;
    return { face, s: (sc * inv + 1) / 2, t: (tc * inv + 1) / 2 };
}

/**
 * Where a direction falls on an equirectangular (lat/long) panorama: u across in [0, 1), v down from the top row in
 * [0, 1]. The engine's convention (panoramaCube.wgsl, shProject.ts): the centre column looks down -Z, u grows
 * towards +X (to the right of a viewer looking down -Z), and the top row is straight up.
 */
export function directionToEquirect(x: number, y: number, z: number): [number, number] {
    const len = Math.hypot(x, y, z) || 1;
    const lon = Math.atan2(x, -z);
    const lat = Math.asin(Math.max(-1, Math.min(1, y / len)));
    let u = lon / (2 * Math.PI) + 0.5;
    if (u >= 1) u -= 1;
    return [u, 0.5 - lat / Math.PI];
}

/** The unit direction through panorama point (u, v), v down from the top row: directionToEquirect's inverse. */
export function equirectToDirection(u: number, v: number, out: number[] | Float32Array = [0, 0, 0]): number[] | Float32Array {
    const lon = (u - 0.5) * 2 * Math.PI;
    const lat = (0.5 - v) * Math.PI;
    const c = Math.cos(lat);
    out[0] = c * Math.sin(lon);
    out[1] = Math.sin(lat);
    out[2] = -c * Math.cos(lon);
    return out;
}

/**
 * What an RGBE (Radiance .hdr) pixel's mantissas are multiplied by for its exponent byte: a channel is
 * (m + 0.5) · rgbeScale(e). 0 for the exponent 0, which encodes black.
 */
export function rgbeScale(exponent: number): number {
    return exponent === 0 ? 0 : Math.pow(2, exponent - 136);
}

/**
 * A soft ceiling at 1: unchanged up to `knee`, then easing towards 1 without ever reaching it, continuous in value and
 * slope at the knee. Keeps an HDR sky's bright clouds from flattening into one white when it is stored in 8 bits.
 */
export function softClip(x: number, knee = 0.8): number {
    if (!(x > knee)) return Math.max(0, x);
    const room = 1 - knee;
    return knee + room * (1 - Math.exp(-(x - knee) / room));
}

/** Linear to gamma-encoded, the inverse of the shaders' `toLinear` (pow 2.2). */
export function gammaEncode(x: number, gamma = 2.2): number {
    return x <= 0 ? 0 : Math.pow(x, 1 / gamma);
}

// --- Height fields and normal maps from pixels ----------------------------------------------------------------
// The kernels behind a generated normal map (graphics/tilemap/normalMapGen.ts). Each works on one compact w x h
// block (a tile's pixels, copied out of its atlas): reads past the block's edge CLAMP to it, so a tile never takes a
// slope from its neighbour in the atlas.

/**
 * A height field from RGBA bytes: each pixel's luminance (Rec. 709 weights on the stored values) times its alpha,
 * 0..1, so bright paint stands up and a transparent pixel is the floor. `out[i]` is pixel i of the w x h block.
 */
export function luminanceHeight(rgba: ArrayLike<number>, width: number, height: number, out: Float32Array): Float32Array {
    for (let i = 0, n = width * height; i < n; i++) {
        const o = i * 4;
        out[i] = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255 * (rgba[o + 3] / 255);
    }
    return out;
}

/**
 * Chamfer distance (3-4, two passes, in pixels) from every pixel of a w x h block to the nearest pixel whose alpha
 * is under half. Pixels past the block's edge do not count as transparent (the block clamps), so a fully opaque
 * block is Infinity everywhere and a transparent pixel is 0.
 */
export function distanceToTransparent(rgba: ArrayLike<number>, width: number, height: number, out: Float32Array): Float32Array {
    const BIG = 1e9;
    for (let i = 0, n = width * height; i < n; i++) out[i] = rgba[i * 4 + 3] < 128 ? 0 : BIG;
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = y * width + x;
            let d = out[i];
            if (d === 0) continue;
            if (x > 0) d = Math.min(d, out[i - 1] + 3);
            if (y > 0) {
                d = Math.min(d, out[i - width] + 3);
                if (x > 0) d = Math.min(d, out[i - width - 1] + 4);
                if (x < width - 1) d = Math.min(d, out[i - width + 1] + 4);
            }
            out[i] = d;
        }
    }
    for (let y = height - 1; y >= 0; y--) {
        for (let x = width - 1; x >= 0; x--) {
            const i = y * width + x;
            let d = out[i];
            if (d === 0) continue;
            if (x < width - 1) d = Math.min(d, out[i + 1] + 3);
            if (y < height - 1) {
                d = Math.min(d, out[i + width] + 3);
                if (x < width - 1) d = Math.min(d, out[i + width + 1] + 4);
                if (x > 0) d = Math.min(d, out[i + width - 1] + 4);
            }
            out[i] = d;
        }
    }
    for (let i = 0, n = width * height; i < n; i++) out[i] = out[i] >= BIG ? Infinity : out[i] / 3;
    return out;
}

/**
 * A rounded bevel from a {@link distanceToTransparent} field: 0 on a transparent pixel, rising along a quarter circle
 * to 1 at `radius` pixels in, flat beyond. In place.
 */
export function bevelHeight(distance: Float32Array, radius: number): Float32Array {
    for (let i = 0; i < distance.length; i++) {
        const d = distance[i];
        if (!(radius > 0) || d >= radius) { distance[i] = d === 0 ? 0 : 1; continue; }
        const t = 1 - d / radius;
        distance[i] = Math.sqrt(Math.max(0, 1 - t * t));
    }
    return distance;
}

/**
 * Tangent-space normals (OpenGL: x right, y UP the picture, z toward the viewer) from a w x h height field by the
 * Sobel operator, clamped at the block's edges, encoded as RGBA bytes (x, y, z mapped from -1..1 to 0..255; alpha
 * 255). `strength` is how many pixels tall a 0-to-1 rise in height is: 1 makes a one-pixel step of full height a
 * 45° slope. A flat field is (128, 128, 255).
 */
export function sobelNormals(heights: ArrayLike<number>, width: number, height: number, strength: number,
                             out: Uint8Array | Uint8ClampedArray): Uint8Array | Uint8ClampedArray {
    const at = (x: number, y: number) =>
        heights[Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const tl = at(x - 1, y - 1), t = at(x, y - 1), tr = at(x + 1, y - 1);
            const l = at(x - 1, y), r = at(x + 1, y);
            const bl = at(x - 1, y + 1), b = at(x, y + 1), br = at(x + 1, y + 1);
            // Per-pixel slopes: the Sobel sums over 8 (two pixels apart, weighted 1-2-1).
            const dx = ((tr + 2 * r + br) - (tl + 2 * l + bl)) / 8 * strength;
            const dDown = ((bl + 2 * b + br) - (tl + 2 * t + tr)) / 8 * strength;
            // Rising to the right tilts the normal left; rising DOWN the picture tilts it up.
            const nx = -dx, ny = dDown, inv = 1 / Math.hypot(nx, ny, 1);
            const o = (y * width + x) * 4;
            out[o] = Math.round((nx * inv * 0.5 + 0.5) * 255);
            out[o + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
            out[o + 2] = Math.round((inv * 0.5 + 0.5) * 255);
            out[o + 3] = 255;
        }
    }
    return out;
}

/**
 * Whether the segment p-q crosses the segment a-b: the 2D shadow test, from a lit pixel to a light across an
 * occluder's edge (shaders/wgsl/chunks/shadow2D.wgsl `shadow2DCrosses`, the same test). p and q must lie on opposite
 * sides of a-b's line; a and b on opposite sides of p-q's line or ON it, so a segment through a corner shared by two
 * edges meets both and no light leaks between them. Parallel or collinear segments never cross.
 */
export function segmentsCross2D(px: number, py: number, qx: number, qy: number,
                                ax: number, ay: number, bx: number, by: number): boolean {
    const rx = qx - px, ry = qy - py, sx = bx - ax, sy = by - ay;
    const d1 = rx * (ay - py) - ry * (ax - px);
    const d2 = rx * (by - py) - ry * (bx - px);
    const d3 = sx * (py - ay) - sy * (px - ax);
    const d4 = sx * (qy - ay) - sy * (qx - ax);
    return d1 * d2 <= 0 && d3 * d4 < 0;
}

/**
 * How far map-local (x, y) lies inside the edges of the hexagonal cell holding it, cells `cellWidth` x `cellHeight`
 * laid as a tilemap lays them (cellMath cellToWorld): pointy-top rows (flat-top columns) `(along + side) / 2` apart,
 * the odd ones shifted half a cell when `odd`, else the even ones. 0 on an edge. The TS twin of grid.wgsl's
 * hexEdgeDistance, which draws the 2D grid's hexagons.
 */
export function hexCellInside2D(x: number, y: number, cellWidth: number, cellHeight: number, flat: boolean, odd: boolean, side: number): number {
    const inside = (dx: number, dy: number, a: number, b: number, s2: number) => {
        const ax = Math.abs(dx), ay = Math.abs(dy), k = b - s2;
        return Math.min(a - ax, (a * b - ax * k - ay * a) / Math.max(Math.sqrt(k * k + a * a), 1e-8));
    };
    const shifted = (i: number) => { const p = ((i % 2) + 2) % 2; return odd ? p === 1 : p === 0; };
    const w = cellWidth, h = cellHeight;
    let best = -Infinity;
    if (!flat) {
        const spacing = Math.max((h + side) / 2, 1e-6);
        const r0 = Math.floor((-y - h / 2) / spacing);
        for (let dr = 0; dr < 2; dr++) {
            const r = r0 + dr, shift = shifted(r) ? 0.5 : 0;
            const c0 = Math.floor(x / w - 0.5 - shift);
            for (let dc = 0; dc < 2; dc++) {
                const cx = (c0 + dc + 0.5 + shift) * w, cy = -(r * spacing + h / 2);
                best = Math.max(best, inside(x - cx, y - cy, w / 2, h / 2, side / 2));
            }
        }
    } else {
        const spacing = Math.max((w + side) / 2, 1e-6);
        const c0 = Math.floor((x - w / 2) / spacing);
        for (let dc = 0; dc < 2; dc++) {
            const c = c0 + dc, shift = shifted(c) ? 0.5 : 0;
            const r0 = Math.floor(-y / h - 0.5 - shift);
            for (let dr = 0; dr < 2; dr++) {
                const cx = c * spacing + w / 2, cy = -((r0 + dr + 0.5 + shift) * h);
                best = Math.max(best, inside(y - cy, x - cx, h / 2, w / 2, side / 2));
            }
        }
    }
    return best;
}

/** Distance from the 2D point (x, y) to the segment a-b (a point, when a and b meet). */
export function segmentDistance2D(x: number, y: number, ax: number, ay: number, bx: number, by: number): number {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    return Math.hypot(x - ax - dx * t, y - ay - dy * t);
}

/**
 * The smallest froxel tile (screen pixels per froxel column, at least `tile`) whose volumetric-fog atlas fits a
 * `maxTexture` texture for a `width` x `height` frame: the atlas is ceil(width/tile) x `columns` wide and
 * ceil(height/tile) x (slices/columns) tall (render/volumetricFog.ts). A fine grid on a large frame (a 4K or 8K
 * still) would otherwise ask for a texture the device cannot make.
 */
export function fogTileToFit(tile: number, width: number, height: number, slices: number, columns: number, maxTexture: number): number {
    let t = Math.max(1, Math.round(tile));
    const rows = Math.max(1, Math.ceil(slices / columns));
    const limit = Math.max(1, maxTexture);
    while (t < 4096 && (Math.ceil(width / t) * columns > limit || Math.ceil(height / t) * rows > limit)) t++;
    return t;
}
