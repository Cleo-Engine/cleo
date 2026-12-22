// Which view a template opens in. A template keeps no 2D/3D flag of its own (a scene does, in the project's scene
// list), so its tab reads it from what the template holds: a 2D node (a tilemap, a 2D body, a Camera 2D, a Room...)
// makes it 2D; else a flat ('free') sprite with nothing 3D beside it (a pickup, a lamp) does. Anything else is 3D.

/** Node types that only a 2D scene has. */
const TWO_D_TYPES: ReadonlySet<string> = new Set([
  'tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'lightOccluder2D', 'shape2D', 'characterBody2D', 'body2D', 'area2D',
])

/** Node types that only a 3D scene has: a flat sprite beside one of these is a 3D template's sprite. */
const THREE_D_TYPES: ReadonlySet<string> = new Set([
  'model', 'landscape', 'character', 'vehicle', 'wheel', 'cloth', 'cameraRig', 'lodGroup', 'decal',
  'waterVolume', 'skyAtmosphere', 'volumetricClouds', 'volumetricFog', 'giVolume', 'lightProbe',
])

/** The dimension a template's serialized subtree (`Template.nodeJson`) is authored in. */
export function inferTemplateDimension(nodeJson: unknown): '2D' | '3D' {
  let flatSprite = false, threeD = false, twoD = false
  const walk = (n: any, depth: number) => {
    if (!n || typeof n !== 'object' || depth > 64 || twoD) return
    const type = typeof n.type === 'string' ? n.type : ''
    if (TWO_D_TYPES.has(type)) { twoD = true; return }
    if (THREE_D_TYPES.has(type)) threeD = true
    if ((type === 'sprite' || type === 'animatedSprite') && n.sprite?.constraints === 'free') flatSprite = true
    if (Array.isArray(n.children)) for (const c of n.children) walk(c, depth + 1)
  }
  walk(nodeJson, 0)
  return twoD || (flatSprite && !threeD) ? '2D' : '3D'
}
