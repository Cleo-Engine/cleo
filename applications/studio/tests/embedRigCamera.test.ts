import { describe, expect, it } from 'vitest'
import { Camera, CameraNode, CameraRigNode, Scene, type CleoEngine } from 'cleo'
import { createEmbedCommands, rigDriving, type EmbedHost } from '../src/player/embed/commands'
import { DEFAULT_EMBED_CONFIG, type EmbedRequest } from '../src/player/embed/protocol'

// A page that moves the camera of a scene whose camera a rig drives (an orbit camera, a walk): the rig rewrites its
// camera every frame, so the page's move goes through the rig (CameraRigNode.flyTo), or it would be undone at once.

function world() {
  const scene = new Scene()
  const rig = new CameraRigNode('Orbit Camera')
  rig.collisionEnabled = false
  const camera = new CameraNode('Camera', new Camera({ type: 'perspective' }))
  rig.addChild(camera)
  scene.addNode(rig)
  scene.root.updateTransforms(null)
  rig.lateUpdate(1 / 60, false)
  return { scene, rig, camera }
}

function commands(scene: Scene) {
  const host: EmbedHost = {
    engine: { scene } as unknown as CleoEngine,
    currentSceneName: () => 'Viewer',
    viewSize: () => ({ width: 800, height: 600 }),
    emitEvent: () => {},
  }
  const run = createEmbedCommands(host, { ...DEFAULT_EMBED_CONFIG.permissions })
  return (r: EmbedRequest) => run.run(r)
}

const near = (a: ArrayLike<number>, b: number[], digits = 4) => b.forEach((v, i) => expect(a[i]).toBeCloseTo(v, digits))

describe('rigDriving', () => {
  it('finds the rig over a camera it drives, and none for a free camera', () => {
    const { rig, camera } = world()
    expect(rigDriving(camera)).toBe(rig)
    expect(rigDriving(new CameraNode('Free', new Camera({})))).toBeNull()
  })
})

describe('the camera of a rig', () => {
  it('stands where it is put, and stays there through the next frames', async () => {
    const { scene, rig, camera } = world()
    const run = commands(scene)
    await run({ type: 'camera.set', position: [0, 3, -4], target: [0, 0, 0] })
    near(camera.worldPosition, [0, 3, -4])
    for (let i = 0; i < 10; i++) rig.lateUpdate(1 / 60, false)
    near(camera.worldPosition, [0, 3, -4])
    expect(rig.armLength).toBeCloseTo(5, 6)
  })

  it('flies there through the rig', async () => {
    const { scene, rig, camera } = world()
    const run = commands(scene)
    const flight = run({ type: 'camera.flyTo', position: [6, 0, 0], target: [0, 0, 0], seconds: 0.5 })
    expect(rig.flying).toBe(true)
    for (let i = 0; i < 40; i++) rig.lateUpdate(1 / 60, false)
    const state = await flight as any
    near(camera.worldPosition, [6, 0, 0])
    near(state.position, [6, 0, 0])
    expect(rig.flying).toBe(false)
  })
})
