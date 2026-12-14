import { vec3 } from 'gl-matrix';
import type { Animation, Skin } from './animatedModel';
import { clipPoser } from './footLockWindows';
import { humanoidRigOf } from './animationRetarget';
import { clipDuration } from './clipEdit';

// ---------------------------------------------------------------------------
// Finding where a cycle closes in a long capture.
//
// A take of someone walking holds dozens of strides, but a loop cut from it only loops cleanly when its last
// frame is its first: the same pose, moving the same way. So the end is searched near where it was asked for,
// comparing the body against the start in the body's OWN frame (over its hips, turned to face the way they
// face), since by then the walker has travelled and probably turned. Pure: no GL, no Scene.
// ---------------------------------------------------------------------------

/** How {@link findLoop} searches. */
export interface LoopSearchOptions {
    /** Seconds either side of the asked-for end to look for the closing frame. Default 0.6, half a slow stride. */
    window?: number;
    /** Samples a second over the window. Default 60. */
    fps?: number;
}

/** The loop {@link findLoop} found. */
export interface LoopFit {
    start: number;
    end: number;
    /**
     * How far the closing frame's pose is from the start's: the root mean square of the limb joints' distances in the
     * body's own frame, in the clip's units. Under a centimetre or two of a capture in centimetres is seamless.
     */
    poseError: number;
    /** The same for their motion: how far each joint moves differently over a tenth of a second. */
    motionError: number;
}

/** The slots compared: the limb ends and the joints that place them. */
const SLOTS = ['foot.L', 'foot.R', 'toe.L', 'toe.R', 'leg.L', 'leg.R', 'hand.L', 'hand.R', 'foreArm.L', 'foreArm.R', 'head'];

/** Seconds a velocity difference is measured over, so it reads as a distance like the pose. */
const MOTION_SPAN = 0.1;

/**
 * The end, near `end`, at which the clip comes back to the pose and motion it has at `start`: what makes
 * `[start, end]` a seamless loop. Null when the skeleton has no humanoid hips and legs to measure the body by, or
 * the window holds no time after `start`.
 */
export function findLoop(clip: Animation, skin: Skin, start: number, end: number, opts: LoopSearchOptions = {}): LoopFit | null {
    const rig = humanoidRigOf(skin);
    const hips = rig.get('hips'), legL = rig.get('upLeg.L'), legR = rig.get('upLeg.R');
    if (hips === undefined || legL === undefined || legR === undefined) return null;
    const joints = SLOTS.map(s => rig.get(s)).filter((n): n is number => n !== undefined);
    if (!joints.length) return null;

    const duration = clipDuration(clip);
    const window = Math.max(0, opts.window ?? 0.6);
    const fps = Math.max(1, opts.fps ?? 60);
    const pose = clipPoser(clip, skin);
    const dt = 1 / fps;

    // The joints at `t`, in the body's frame at `frameTime`: over its hips on the ground, x across the hips.
    const bodyFrame = (frameTime: number) => {
        const at = pose(frameTime);
        const origin = at(hips);
        const across = vec3.sub(vec3.create(), at(legR), at(legL));
        across[1] = 0;
        if (vec3.length(across) < 1e-9) vec3.set(across, 1, 0, 0);
        vec3.normalize(across, across);
        const ahead = vec3.fromValues(-across[2], 0, across[0]);
        return (p: vec3) => {
            const d = vec3.sub(vec3.create(), p, origin);
            return vec3.fromValues(vec3.dot(d, across), d[1], vec3.dot(d, ahead));
        };
    };
    const features = (t: number) => {
        const frame = bodyFrame(t);
        const now = pose(t), soon = pose(Math.min(duration, t + MOTION_SPAN));
        return joints.map(j => {
            const p = frame(now(j));
            return { p, v: vec3.sub(vec3.create(), frame(soon(j)), p) };
        });
    };

    const a = Math.max(0, Math.min(start, duration));
    const from = Math.max(a + dt, end - window);
    const to = Math.min(duration - MOTION_SPAN, end + window);
    if (to < from) return null;

    const ref = features(a);
    let best: LoopFit | null = null;
    let bestCost = Infinity;
    for (let t = from; t <= to + 1e-9; t += dt) {
        const f = features(t);
        let pos = 0, mot = 0;
        for (let i = 0; i < f.length; i++) {
            pos += vec3.squaredDistance(f[i].p, ref[i].p);
            mot += vec3.squaredDistance(f[i].v, ref[i].v);
        }
        const cost = pos + mot;
        if (cost < bestCost) {
            bestCost = cost;
            best = { start: a, end: t, poseError: Math.sqrt(pos / f.length), motionError: Math.sqrt(mot / f.length) };
        }
    }
    return best;
}
