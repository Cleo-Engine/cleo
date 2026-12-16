import { describe, expect, it } from 'vitest'
import {
  PITCH_LIMIT, orbitForward, orbitFromCamera, orbitLimits, orbitPose, stepFollowOrbit, type FollowOrbit, type OrbitView,
} from '../src/features/motionDatabase/followOrbit'

// The motion database viewport's turntable: it turns about the followed hips, never over the top, zooms within the
// character's scale and pans no farther than the character's size.

const VIEW: OrbitView = { dt: 1 / 60, lookSensitivity: 1, boost: 1, heightPx: 600, fov: 55 }
const limits = orbitLimits(1)
const still = { look: [0, 0] as const, pan: [0, 0] as const, wheel: 0 }
const near = (a: readonly number[], b: readonly number[], eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps)

describe('the motion database turntable', () => {
  it('reads an orbit back from a camera that looks at the followed point', () => {
    const o: FollowOrbit = { yaw: -135, pitch: 14, distance: 2.7, pan: [0, 0, 0] }
    const focus = [3, 1, -2]
    const { position } = orbitPose(o, focus)
    const back = orbitFromCamera(position, focus)
    expect(back.yaw).toBeCloseTo(-135, 6)
    expect(back.pitch).toBeCloseTo(14, 6)
    expect(back.distance).toBeCloseTo(2.7, 6)
  })

  it('turns about the followed point at the same distance, whatever the drag', () => {
    const o: FollowOrbit = { yaw: 0, pitch: 10, distance: 3, pan: [0, 0, 0] }
    const focus = [5, 1, 5]
    stepFollowOrbit(o, { ...still, look: [120, 0] }, VIEW, limits)
    expect(o.yaw).toBeLessThan(0)
    const { position, rotation } = orbitPose(o, focus)
    expect(Math.hypot(position[0] - 5, position[1] - 1, position[2] - 5)).toBeCloseTo(3, 6)
    // It looks at the point: the camera's forward from its rotation reaches it.
    const f = orbitForward({ pitch: rotation[0], yaw: rotation[1] })
    expect(near([position[0] + f[0] * 3, position[1] + f[1] * 3, position[2] + f[2] * 3], focus)).toBe(true)
  })

  it('never tilts over the top', () => {
    const o: FollowOrbit = { yaw: 0, pitch: 10, distance: 3, pan: [0, 0, 0] }
    for (let i = 0; i < 50; i++) stepFollowOrbit(o, { ...still, look: [0, 400] }, VIEW, limits)
    expect(o.pitch).toBe(PITCH_LIMIT)
    for (let i = 0; i < 100; i++) stepFollowOrbit(o, { ...still, look: [0, -400] }, VIEW, limits)
    expect(o.pitch).toBe(-PITCH_LIMIT)
  })

  it('zooms with the wheel, within the character\'s scale', () => {
    const o: FollowOrbit = { yaw: 0, pitch: 0, distance: 3, pan: [0, 0, 0] }
    stepFollowOrbit(o, { ...still, wheel: -100 }, VIEW, limits)
    expect(o.distance).toBeLessThan(3)
    for (let i = 0; i < 200; i++) stepFollowOrbit(o, { ...still, wheel: -100 }, VIEW, limits)
    expect(o.distance).toBe(limits.minDistance)
    for (let i = 0; i < 400; i++) stepFollowOrbit(o, { ...still, wheel: 100 }, VIEW, limits)
    expect(o.distance).toBe(limits.maxDistance)
  })

  it('pans with the pointer, but no farther from the hips than the character is big', () => {
    const o: FollowOrbit = { yaw: 0, pitch: 0, distance: 3, pan: [0, 0, 0] }
    // Dragging right carries the character right: the point looked at goes to the camera's left (+X at yaw 0).
    stepFollowOrbit(o, { ...still, pan: [10, 0] }, VIEW, limits)
    expect(o.pan[0]).toBeGreaterThan(0)
    // A pixel is a pixel's worth of the view at that distance.
    const perPx = 2 * 3 * Math.tan(27.5 * Math.PI / 180) / 600
    expect(o.pan[0]).toBeCloseTo(10 * perPx, 6)
    // Dragging down carries it down: the point goes up.
    stepFollowOrbit(o, { ...still, pan: [0, 10] }, VIEW, limits)
    expect(o.pan[1]).toBeGreaterThan(0)
    for (let i = 0; i < 100; i++) stepFollowOrbit(o, { ...still, pan: [300, 300] }, VIEW, limits)
    expect(Math.hypot(...o.pan)).toBeCloseTo(limits.maxPan, 6)
  })

  it('keeps its pan as the followed point moves on', () => {
    const o: FollowOrbit = { yaw: 30, pitch: 10, distance: 3, pan: [0.2, 0.3, 0] }
    const a = orbitPose(o, [0, 1, 0]).position, b = orbitPose(o, [4, 1, 2]).position
    expect(near([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [4, 0, 2])).toBe(true)
  })
})
