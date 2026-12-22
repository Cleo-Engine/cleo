import { Children, isValidElement, type ComponentType, type ReactElement, type ReactNode } from 'react'
import type { TextureManager } from 'cleo'
import { VIEWPORT_ICON_KINDS, iconTextureId, type ViewportIconKind } from '../utils/viewportIconKinds'
import {
  AmbientSoundIcon, AreaLightIcon, CloudsIcon, DecalIcon, DirectionalLightIcon, ExposureVolumeIcon, FluidVolumeIcon,
  ForceFieldIcon, GiVolumeIcon, LightProbeIcon, NavMeshIcon, OcclusionVolumeIcon, ParticlesIcon, PointLightIcon,
  ReverbZoneIcon, ListenerIcon, TrailIcon, FootstepsIcon, MusicIcon, DialogueIcon, SkyAtmosphereIcon, SkyboxIcon, SkyLightIcon, SoundIcon, SpotlightIcon, TriggerIcon, VolumetricFogIcon,
  WaterVolumeIcon, WeatherIcon, WindIcon, InstancedModelIcon, SpriteEffectIcon,
} from './sceneInspector/nodeIcons'

// Studio's viewport icons: one per kind of placed node that has nothing (or nothing small enough) to click on in
// the view. Each is the node type's own Scene-tree glyph on a round badge, so the tree and the view show the same
// picture, rasterised once at startup from the glyph component's own elements (no second copy of any drawing to
// drift, and no SVG to render and decode: the elements are walked and drawn onto a canvas).
// Which node shows which icon, and its badge colour, is utils/viewportIconKinds.ts.
//
// The badge is drawn WHITE and the glyph DARK, because a sprite's tint multiplies its whole texture: the tint
// colours the badge (the node's category, or a light's own colour) and leaves the glyph dark on it, readable on any
// badge colour, a white light's included.

/** Every viewport icon kind's glyph: the node type's Scene-tree glyph (a light's and a sound's by their kind). */
export const VIEWPORT_ICON_GLYPHS: Record<ViewportIconKind, ComponentType> = {
  directionalLight: DirectionalLightIcon, pointLight: PointLightIcon, spotLight: SpotlightIcon, areaLight: AreaLightIcon,
  lightProbe: LightProbeIcon, giVolume: GiVolumeIcon, exposureVolume: ExposureVolumeIcon, occlusionVolume: OcclusionVolumeIcon,
  waterVolume: WaterVolumeIcon, fluidVolume: FluidVolumeIcon,
  volumetricFog: VolumetricFogIcon, skyAtmosphere: SkyAtmosphereIcon, skybox: SkyboxIcon, skyLight: SkyLightIcon,
  volumetricClouds: CloudsIcon, wind: WindIcon, weather: WeatherIcon,
  navMesh: NavMeshIcon, trigger: TriggerIcon,
  sound: SoundIcon, ambientSound: AmbientSoundIcon, reverbZone: ReverbZoneIcon, listener: ListenerIcon, trail: TrailIcon, footsteps: FootstepsIcon, music: MusicIcon, dialogue: DialogueIcon,
  particleSystem: ParticlesIcon, spriteEffect: SpriteEffectIcon, forceField: ForceFieldIcon, decal: DecalIcon,
  instancedModel: InstancedModelIcon,
}

// ---------------------------------------------------------------------------------------------------
// Rasterising
// ---------------------------------------------------------------------------------------------------

/** Icons are laid out in 64-unit coordinates on a canvas this many times that size (at most 64 CSS px on screen). */
const ICON_RASTER_SCALE = 2
/** The glyph's colour on the badge. */
const GLYPH_COLOR = '#17171d'
/** The glyph's box on the badge, in the 64-unit layout. */
const GLYPH_BOX = 40
/** The tree's 1.8-unit strokes thickened by this much: the badge is seen from 28 px up, the tree's 16 px glyph is not shrunk. */
const GLYPH_STROKE_SCALE = 1.15

/** What drawing a glyph needs of a 2D context: the subset of CanvasRenderingContext2D used, for tests. */
export interface GlyphContext {
  save(): void
  restore(): void
  translate(x: number, y: number): void
  scale(x: number, y: number): void
  setLineDash(segments: number[]): void
  fill(path: Path2D): void
  stroke(path: Path2D): void
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  lineCap: CanvasLineCap
  lineJoin: CanvasLineJoin
  globalAlpha: number
}

/** One element of a glyph: an SVG tag and its props (React's camelCase names), as the component builds it. */
export interface GlyphElement { tag: string; props: Record<string, unknown>; children: GlyphElement[] }

/**
 * A glyph component's element tree, down to its SVG tags: the component is called, and so is each wrapper it
 * renders through (the tree's `Glyph`, which supplies the `<svg>` and its stroke defaults). Glyph components are
 * plain functions of no state, so calling them outside React is just reading what they draw.
 */
export function glyphElements(glyph: ComponentType): GlyphElement | null {
  const resolve = (node: ReactNode): GlyphElement | null => {
    let el: unknown = node
    // Unwrap function components (the glyph, then `Glyph`) until a host tag.
    for (let depth = 0; isValidElement(el) && typeof (el as ReactElement).type === 'function' && depth < 8; depth++) {
      const fn = (el as ReactElement).type as (props: unknown) => ReactNode
      el = fn((el as ReactElement).props)
    }
    if (!isValidElement(el) || typeof (el as ReactElement).type !== 'string') return null
    const { children, ...props } = ((el as ReactElement).props ?? {}) as Record<string, unknown> & { children?: ReactNode }
    const kids: GlyphElement[] = []
    Children.forEach(children, child => { const k = resolve(child); if (k) kids.push(k) })
    return { tag: (el as ReactElement).type as string, props, children: kids }
  }
  return resolve((glyph as (props: object) => ReactNode)({}))
}

/** A glyph's presentation, inherited down its elements as SVG does. */
interface GlyphStyle {
  fill: string; stroke: string; width: number; cap: string; join: string
  dash: number[]; opacity: number; fillOpacity: number; strokeOpacity: number
}

const numOf = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''))
  return Number.isFinite(n) ? n : fallback
}

function styleOf(props: Record<string, unknown>, parent: GlyphStyle): GlyphStyle {
  const dash = props.strokeDasharray
  return {
    fill: props.fill !== undefined ? String(props.fill) : parent.fill,
    stroke: props.stroke !== undefined ? String(props.stroke) : parent.stroke,
    width: props.strokeWidth !== undefined ? numOf(props.strokeWidth, parent.width) : parent.width,
    cap: props.strokeLinecap !== undefined ? String(props.strokeLinecap) : parent.cap,
    join: props.strokeLinejoin !== undefined ? String(props.strokeLinejoin) : parent.join,
    dash: dash !== undefined
      ? (dash === 'none' ? [] : String(dash).split(/[\s,]+/).map(Number).filter(Number.isFinite))
      : parent.dash,
    // Opacity multiplies down the tree; fill and stroke opacity are inherited as they are.
    opacity: parent.opacity * (props.opacity !== undefined ? numOf(props.opacity, 1) : 1),
    fillOpacity: props.fillOpacity !== undefined ? numOf(props.fillOpacity, 1) : parent.fillOpacity,
    strokeOpacity: props.strokeOpacity !== undefined ? numOf(props.strokeOpacity, 1) : parent.strokeOpacity,
  }
}

/** An element's outline as a path, or null for one that draws nothing (a group, the `<svg>`, an unknown tag). */
function shapeOf(el: GlyphElement, makePath: (d?: string) => Path2D): Path2D | null {
  const n = (name: string, fallback = 0) => numOf(el.props[name], fallback)
  switch (el.tag) {
    case 'path': return makePath(String(el.props.d ?? ''))
    case 'circle': {
      const p = makePath()
      p.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2)
      return p
    }
    case 'ellipse': {
      const p = makePath()
      p.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2)
      return p
    }
    case 'rect': {
      const p = makePath()
      const x = n('x'), y = n('y'), w = n('width'), h = n('height')
      const r = Math.min(n('rx', n('ry')), w / 2, h / 2)
      if (r > 0 && typeof p.roundRect === 'function') p.roundRect(x, y, w, h, r)
      else p.rect(x, y, w, h)
      return p
    }
    case 'line': {
      const p = makePath()
      p.moveTo(n('x1'), n('y1'))
      p.lineTo(n('x2'), n('y2'))
      return p
    }
    case 'polyline':
    case 'polygon': {
      const pts = String(el.props.points ?? '').trim().split(/[\s,]+/).map(Number)
      if (pts.length < 4) return null
      const p = makePath()
      p.moveTo(pts[0], pts[1])
      for (let i = 2; i + 1 < pts.length; i += 2) p.lineTo(pts[i], pts[i + 1])
      if (el.tag === 'polygon') p.closePath()
      return p
    }
    default: return null
  }
}

/**
 * Draw a glyph (its element tree, {@link glyphElements}) onto `ctx` at `x`, `y`, `size` units across, in `color`
 * wherever it says `currentColor`: paths, circles, ellipses, rects, lines and polylines, with their fills,
 * strokes, dash arrays and opacities. `strokeScale` thickens every stroke.
 */
export function drawGlyph(ctx: GlyphContext, svg: GlyphElement, x: number, y: number, size: number, color: string,
                          deps: { makePath?: (d?: string) => Path2D; strokeScale?: number } = {}): void {
  const makePath = deps.makePath ?? ((d?: string) => (d === undefined ? new Path2D() : new Path2D(d)))
  const view = String(svg.props.viewBox ?? '0 0 24 24').split(/[\s,]+/).map(Number)
  const k = size / (view[2] || 24)
  const paint = (value: string) => (value === 'currentColor' ? color : value)
  const root: GlyphStyle = {
    fill: 'black', stroke: 'none', width: 1, cap: 'butt', join: 'miter', dash: [], opacity: 1, fillOpacity: 1, strokeOpacity: 1,
  }
  const strokeScale = deps.strokeScale ?? 1
  const walk = (el: GlyphElement, parent: GlyphStyle) => {
    const style = styleOf(el.props, parent)
    const shape = shapeOf(el, makePath)
    if (shape) {
      if (style.fill !== 'none') {
        ctx.globalAlpha = style.opacity * style.fillOpacity
        ctx.fillStyle = paint(style.fill)
        ctx.fill(shape)
      }
      if (style.stroke !== 'none') {
        ctx.globalAlpha = style.opacity * style.strokeOpacity
        ctx.strokeStyle = paint(style.stroke)
        ctx.lineWidth = style.width * strokeScale
        ctx.lineCap = style.cap as CanvasLineCap
        ctx.lineJoin = style.join as CanvasLineJoin
        ctx.setLineDash(style.dash)
        ctx.stroke(shape)
      }
    }
    for (const child of el.children) walk(child, style)
  }
  ctx.save()
  ctx.translate(x - (view[0] || 0) * k, y - (view[1] || 0) * k)
  ctx.scale(k, k)
  walk(svg, root)
  ctx.restore()
  ctx.globalAlpha = 1
  ctx.setLineDash([])
}

/** One icon as a PNG data URL: its glyph, dark, on a white round badge with a dark rim. '' without a 2D canvas. */
export function rasterizeViewportIcon(kind: ViewportIconKind): string {
  const svg = glyphElements(VIEWPORT_ICON_GLYPHS[kind])
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size * ICON_RASTER_SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx || !svg) return ''
  ctx.scale(ICON_RASTER_SCALE, ICON_RASTER_SCALE)
  const c = size / 2
  // A dark rim round the badge, so a pale one still reads against snow or sky.
  ctx.beginPath(); ctx.arc(c, c, 30, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(12, 12, 16, 0.6)'; ctx.fill()
  ctx.beginPath(); ctx.arc(c, c, 27, 0, Math.PI * 2)
  ctx.fillStyle = 'white'; ctx.fill()
  drawGlyph(ctx, svg, c - GLYPH_BOX / 2, c - GLYPH_BOX / 2, GLYPH_BOX, GLYPH_COLOR, { strokeScale: GLYPH_STROKE_SCALE })
  return canvas.toDataURL('image/png')
}

/** Register every viewport icon's texture (mipmapped: drawn small far away). Studio calls it once, at startup. */
export function registerViewportIcons(tm: TextureManager): void {
  for (const kind of VIEWPORT_ICON_KINDS) {
    const url = rasterizeViewportIcon(kind)
    if (url) tm.addTextureFromBase64(url, { mipMap: true }, iconTextureId(kind))
  }
}

// ---------------------------------------------------------------------------------------------------
// The "+n" badge of a crowd
// ---------------------------------------------------------------------------------------------------

/** The most a crowd's badge counts; past it, it says 99+. */
const STACK_COUNT_MAX = 99

/** What a crowd of `count` icons' badge says: +n, or 99+ past {@link STACK_COUNT_MAX}. */
export const iconStackLabel = (count: number): string => (count > STACK_COUNT_MAX ? `${STACK_COUNT_MAX}+` : `+${count}`)

/** The texture of the badge a crowd of `count` viewport icons collapses into (one for every crowd past 99). */
export const iconStackTextureId = (count: number): string =>
  `__editor__icon_stack_${count > STACK_COUNT_MAX ? `${STACK_COUNT_MAX}plus` : count}`

/**
 * A crowd's badge as a PNG data URL: its count ({@link iconStackLabel}), white, on a dark round badge with a pale
 * rim, the size and shape of every other icon's badge (and its outline's). Drawn untinted: it stands for no one
 * kind. '' without a 2D canvas.
 */
export function rasterizeIconStack(count: number): string {
  const size = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size * ICON_RASTER_SCALE
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  ctx.scale(ICON_RASTER_SCALE, ICON_RASTER_SCALE)
  const c = size / 2
  ctx.beginPath(); ctx.arc(c, c, 30, 0, Math.PI * 2)
  ctx.fillStyle = 'rgba(236, 236, 242, 0.92)'; ctx.fill()
  ctx.beginPath(); ctx.arc(c, c, 27, 0, Math.PI * 2)
  ctx.fillStyle = '#25252d'; ctx.fill()
  const label = iconStackLabel(count)
  ctx.fillStyle = 'white'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `700 ${label.length > 2 ? 21 : 25}px system-ui, "Segoe UI", sans-serif`
  ctx.fillText(label, c, c + 1)
  return canvas.toDataURL('image/png')
}

/** The crowd sizes whose badges are drawn at startup; any other is drawn the first time a crowd that size appears. */
const STACK_PREWARM = { from: 3, to: 12 }

/**
 * The renderer's source of crowd badges (Renderer.setEditorIconStackTexture): the texture id for a crowd of
 * `count`, or null until that badge is decoded and registered, which the first ask starts (the crowd is fanned out
 * meanwhile). A badge dropped with a project's textures is drawn again the next time it is asked for.
 */
export function viewportIconStackTextures(tm: TextureManager): (count: number) => string | null {
  const pending = new Set<string>()
  const textureFor = (count: number): string | null => {
    const id = iconStackTextureId(count)
    if (tm.getTexture(id)) return id
    if (pending.has(id)) return null
    pending.add(id)
    const url = rasterizeIconStack(count)
    if (!url) return null
    // Registered decoded (addTextureFromData), so being in the manager means being drawable.
    const image = new Image()
    image.src = url
    image.decode()
      .then(() => { tm.addTextureFromData(image, { mipMap: true }, id) })
      .catch(() => undefined)
      .finally(() => pending.delete(id))
    return null
  }
  for (let n = STACK_PREWARM.from; n <= STACK_PREWARM.to; n++) textureFor(n)
  return textureFor
}
