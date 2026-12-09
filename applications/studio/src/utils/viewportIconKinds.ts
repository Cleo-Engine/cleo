import { LightNode, SoundNode, type Node } from 'cleo'

// Which viewport icon a placed node shows and what colour its badge takes: the half of Studio's viewport icons the
// helpers (editorHelpers.ts) and picking need, without the glyphs and the canvas (features/viewportIcons.ts).

type Rgb = [number, number, number]

/** The badge colours, by category. */
export const ICON_CATEGORY_TINTS = {
  /** A light's badge takes the light's own colour; this is the fallback. */
  light: [1, 0.86, 0.55],
  probe: [0.45, 0.85, 1],
  gi: [0.4, 0.95, 0.8],
  exposure: [1, 0.78, 0.35],
  occlusion: [0.78, 0.58, 1],
  water: [0.4, 0.66, 1],
  environment: [0.66, 0.84, 1],
  audio: [0.45, 0.9, 0.6],
  effects: [1, 0.62, 0.32],
  gameplay: [0.72, 1, 0.42],
} as const satisfies Record<string, Rgb>

export type IconCategory = keyof typeof ICON_CATEGORY_TINTS

/** Every viewport icon kind and its category. */
export const ICON_KIND_CATEGORY = {
  directionalLight: 'light', pointLight: 'light', spotLight: 'light', areaLight: 'light',
  lightProbe: 'probe',
  giVolume: 'gi',
  exposureVolume: 'exposure',
  occlusionVolume: 'occlusion',
  waterVolume: 'water', fluidVolume: 'water',
  volumetricFog: 'environment', skyAtmosphere: 'environment', skybox: 'environment', skyLight: 'environment',
  volumetricClouds: 'environment', wind: 'environment', weather: 'environment',
  navMesh: 'gameplay', trigger: 'gameplay',
  sound: 'audio', ambientSound: 'audio', reverbZone: 'audio', footsteps: 'audio', music: 'audio', rhythm: 'audio', dialogue: 'audio',
  particleSystem: 'effects', forceField: 'effects', decal: 'effects',
} as const satisfies Record<string, IconCategory>

export type ViewportIconKind = keyof typeof ICON_KIND_CATEGORY

export const VIEWPORT_ICON_KINDS = Object.keys(ICON_KIND_CATEGORY) as ViewportIconKind[]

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
  return node.nodeType in ICON_KIND_CATEGORY ? node.nodeType as ViewportIconKind : null
}

/** The badge colour of a node's icon: a light's own colour, otherwise its category's. */
export function viewportIconTint(node: Node, kind: ViewportIconKind): Rgb {
  if (node instanceof LightNode) {
    const d = node.light.diffuse
    return [d[0], d[1], d[2]]
  }
  const t = ICON_CATEGORY_TINTS[ICON_KIND_CATEGORY[kind]]
  return [t[0], t[1], t[2]]
}
