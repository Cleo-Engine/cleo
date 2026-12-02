import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { quat, vec3 } from 'gl-matrix'
import { aimFromDirection, eulerFromQuatDeg } from 'cleo'

// Pilot puts a shot's view on the Studio camera and gives the camera back when it ends. The fly camera turns that
// camera by ADDING to its euler pitch and yaw (viewCamera.ts rotateX / rotateY), so whatever Pilot writes must leave
// an euler that turns the right way. Through `setQuaternion` it did not: a heading past +/-90 degrees decomposes into
// pitch and roll of 180, and from there a mouse-look turns the camera backwards.

/** The heading a node with these euler angles (degrees) looks along, after `dYaw` more of yaw. */
function headingAfterTurn(euler: ArrayLike<number>, dYaw: number): number {
  const q = quat.fromEuler(quat.create(), euler[0], euler[1] + dYaw, euler[2])
  const forward = vec3.transformQuat(vec3.create(), vec3.fromValues(0, 0, 1), q)
  return aimFromDirection(forward).yaw
}

const SHOT = quat.fromEuler(quat.create(), 20, 150, 0)   // heading 150 degrees, 20 down
const forward = vec3.transformQuat(vec3.create(), vec3.fromValues(0, 0, 1), SHOT)

describe('Pilot and the fly camera', () => {
  it('aims the Studio camera as a pitch and a full-range yaw, so a turn goes the way the mouse does', () => {
    const aim = aimFromDirection(forward)
    expect(aim.yaw).toBeCloseTo(150, 3)
    expect(aim.pitch).toBeCloseTo(20, 3)
    expect(headingAfterTurn([aim.pitch, aim.yaw, 0], 5)).toBeCloseTo(155, 2)
  })

  it('would turn backwards from the quaternion\'s decomposition, which is why it is not used', () => {
    const folded = eulerFromQuatDeg(vec3.create(), SHOT)
    expect(Math.abs(folded[2])).toBeCloseTo(180, 2)
    expect(headingAfterTurn(folded, 5)).toBeCloseTo(145, 2)
  })

  it('gives the Studio camera back its own euler, not a quaternion', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'features', 'sequencer', 'useSequencePreview.ts'), 'utf-8')
    expect(src).not.toContain('.setQuaternion(')
    expect(src).toContain('euler: Array.from(cam.rotation)')
    expect(src).toContain('save.cam.setRotation(')
    expect(src).toContain('cam.setRotation(vec3.fromValues(aim.pitch, aim.yaw, 0))')
  })
})
