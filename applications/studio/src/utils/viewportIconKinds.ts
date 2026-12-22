import { LightNode, SoundNode, type Node } from 'cleo'
import { ICON_CATEGORY_HEX, hexToRgb01, readableLightColor } from '@cleo/app-kit/ui/iconCategories'
import { nodeCategoryOf } from '../features/sceneInspector/nodeCategories'

// Which viewport icon a placed node shows and what colour its badge takes: the half of Studio's viewport icons the
// helpers (editorHelpers.ts) and picking need, without the glyphs and the canvas (features/viewportIcons.ts).

type Rgb = [number, number, number]

/**
 * Every viewport icon kind: a light by its type, a sound by its mode, the rest by their node type. Its badge takes its
 * node's category colour (sceneInspector/nodeCategories.ts), the same as its Scene-tree glyph; a light's, the light's.
 */
const KINDS = [
  'directionalLight', 'pointLight', 'spotLight', 'areaLight',
  'lightProbe', 'giVolume', 'exposureVolume', 'occlusionVolume', 'waterVolume', 'fluidVolume',
  'volumetricFog', 'skyAtmosphere', 'skybox', 'skyLight', 'volumetricClouds', 'wind', 'weather',
  'navMesh', 'trigger',
  'sound', 'ambientSound', 'reverbZone', 'listener', 'footsteps', 'music', 'dialogue',
  'particleSystem', 'spriteEffect', 'forceField', 'trail', 'decal',
  // At its origin: a handle on the whole set (an empty one draws nothing at all), its instances picked as drawn.
  'instancedModel',
] as const

export type ViewportIconKind = typeof KINDS[number]

export const VIEWPORT_ICON_KINDS: ViewportIconKind[] = [...KINDS]

const KIND_SET: ReadonlySet<string> = new Set(KINDS)

/** The texture an icon kind is drawn with. */
export const iconTextureId = (kind: ViewportIconKind): string => `__editor__icon_${kind}`

const LIGHT_KINDS: Record<string, ViewportIconKind> = {
  directional: 'directionalLight', point: 'pointLight', spotlight: 'spotLight', area: 'areaLight',
}

/**
 * The icon a node shows in the viewport, or null when it has none: a light by its type, a sound by its mode, the
 * rest by their node type. Says nothing about WHETHER the icon is shown (the eye menu, a 2D scene's trigger).
 */
export function viewportIconKindOf(node: Node): ViewportIconKind | null {
  if (node instanceof LightNode) return LIGHT_KINDS[node.type] ?? 'pointLight'
  if (node instanceof SoundNode) return node.mode === 'ambient' ? 'ambientSound' : 'sound'
  return KIND_SET.has(node.nodeType) ? node.nodeType as ViewportIconKind : null
}

/** The badge colour of a node's icon: a light's own colour (as its Scene-tree glyph shows it), otherwise its category's. */
export function viewportIconTint(node: Node): Rgb {
  if (node instanceof LightNode) return readableLightColor(node.light.diffuse)
  return hexToRgb01(ICON_CATEGORY_HEX[nodeCategoryOf(node.nodeType)])
}
