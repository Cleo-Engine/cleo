import { describe, expect, it } from 'vitest'
import { Scene, Camera2DNode, LightNode } from 'cleo'
import { createEmpty2DScene, createEmptyScene, editorViewCamera } from '../src/features/demoScene/createEmptyScene'

// A new 2D scene: Studio's camera to look through, the application's Camera 2D at the project's pixels per unit, no
// sun, and drawn as 2D from the first frame. A new 3D scene keeps its sun.

describe('createEmpty2DScene', () => {
  it("makes a 2D scene with an active Camera 2D at the project's pixels per unit and no sun", () => {
    const scene = new Scene()
    createEmpty2DScene(scene, 24)
    expect(scene.dimension).toBe('2D')
    const cameras = [...scene.nodes].filter((n): n is Camera2DNode => n instanceof Camera2DNode)
    expect(cameras).toHaveLength(1)
    expect(cameras[0].pixelsPerUnit).toBe(24)
    expect(cameras[0].active).toBe(true)
    expect([...scene.nodes].some(n => n instanceof LightNode)).toBe(false)
    // Studio still looks through its own camera, never the application's.
    expect(editorViewCamera(scene)?.name).toBe('__editor__Camera')
  })

  it('leaves a 3D scene its sun and its dimension', () => {
    const scene = new Scene()
    createEmptyScene(scene)
    expect(scene.dimension).toBe('3D')
    expect([...scene.nodes].some(n => n instanceof LightNode)).toBe(true)
    expect([...scene.nodes].some(n => n instanceof Camera2DNode)).toBe(false)
  })
})
