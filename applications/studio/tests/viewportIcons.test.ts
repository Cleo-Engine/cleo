import { describe, it, expect } from 'vitest'
import { DirectionalLight, PointLight, Spotlight, AreaLight, LightNode, SoundNode, GIVolumeNode, TriggerNode, Node, Scene, InstancedModelNode } from 'cleo'
import { VIEWPORT_ICON_KINDS, iconTextureId, viewportIconKindOf, viewportIconTint } from '../src/utils/viewportIconKinds'
import { ICON_CATEGORY_HEX, hexToRgb01, readableLightColor } from '@cleo/app-kit/ui/iconCategories'
import { VIEWPORT_ICON_GLYPHS, drawGlyph, glyphElements, iconStackLabel, iconStackTextureId, type GlyphContext } from '../src/features/viewportIcons'
import { pickedByIcon } from '../src/utils/viewportPick'
import { collisionWireShown, insidePlacedTemplate } from '../src/utils/editorHelpers'
import { GiVolumeIcon, DecalIcon } from '../src/features/sceneInspector/nodeIcons'

// Studio's viewport icons: each placed node that has nothing (small enough) to click shows its own Scene-tree glyph on
// a badge of its category's colour, and is picked in the viewport only through that icon. Before, six types wore
// the same rings in different tints, and a GI volume, the sky or the wind was picked through boxes that swallowed
// every click aimed at what they surround.

describe('which icon a node shows', () => {
  it('gives every kind a glyph and a texture of its own', () => {
    for (const kind of VIEWPORT_ICON_KINDS) expect(VIEWPORT_ICON_GLYPHS[kind], kind).toBeTypeOf('function')
    expect(new Set(VIEWPORT_ICON_KINDS.map(iconTextureId)).size).toBe(VIEWPORT_ICON_KINDS.length)
    // No two kinds share a glyph: the complaint was one shape in several colours.
    expect(new Set(VIEWPORT_ICON_KINDS.map(k => VIEWPORT_ICON_GLYPHS[k])).size).toBe(VIEWPORT_ICON_KINDS.length)
  })

  it('tells a light by its type and wears its colour, a sound by its mode, the rest by their node type', () => {
    expect(viewportIconKindOf(new LightNode('sun', new DirectionalLight({})))).toBe('directionalLight')
    expect(viewportIconKindOf(new LightNode('bulb', new PointLight({})))).toBe('pointLight')
    expect(viewportIconKindOf(new LightNode('spot', new Spotlight({})))).toBe('spotLight')
    expect(viewportIconKindOf(new LightNode('panel', new AreaLight()))).toBe('areaLight')
    const red = new LightNode('torch', new PointLight({}))
    red.light.diffuse[0] = 1; red.light.diffuse[1] = 0.2; red.light.diffuse[2] = 0.1
    // The light's hue, as its Scene-tree glyph shows it (readableLightColor): full strength, a touch toward white.
    // (float32 channels, so close rather than equal)
    viewportIconTint(red).forEach((v, i) => expect(v).toBeCloseTo(readableLightColor([1, 0.2, 0.1])[i], 6))
    expect(viewportIconKindOf(new SoundNode('music', { mode: 'ambient' } as any))).toBe('ambientSound')
    expect(viewportIconKindOf(new SoundNode('step', { mode: 'spatial' } as any))).toBe('sound')
    const gi = new GIVolumeNode('Hamlet GI')
    expect(viewportIconKindOf(gi)).toBe('giVolume')
    // The rest wear their node's category colour, the same as their Scene-tree glyph: a GI volume is environment.
    expect(viewportIconTint(gi)).toEqual(hexToRgb01(ICON_CATEGORY_HEX.environment))
    expect(viewportIconTint(new SoundNode('step', { mode: 'spatial' } as any))).toEqual(hexToRgb01(ICON_CATEGORY_HEX.audio))
    expect(viewportIconKindOf(new Node('group'))).toBeNull()
  })

  it('picks a node with an icon only through it, but a 2D trigger through its box', () => {
    expect(pickedByIcon(new GIVolumeNode('Hamlet GI'))).toBe(true)
    expect(pickedByIcon(new LightNode('sun', new DirectionalLight({})))).toBe(true)
    expect(pickedByIcon(new Node('group'))).toBe(false)
    const trigger = new TriggerNode('zone')
    expect(pickedByIcon(trigger)).toBe(true)
    const flat = new Scene()
    ;(flat as any).dimension = '2D'
    flat.addNode(trigger)
    expect(trigger.is2D).toBe(true)
    expect(pickedByIcon(trigger)).toBe(false)
  })

  it('badges an Instanced Model at its origin, in the models’ colour, and still picks its instances as drawn', () => {
    const rocks = new InstancedModelNode('Rocks')
    expect(viewportIconKindOf(rocks)).toBe('instancedModel')
    expect(viewportIconTint(rocks)).toEqual(hexToRgb01(ICON_CATEGORY_HEX.geometry))
    // Not icon-only: a ray finds the instance it meets (InstancedModelNode.raycastNode), the badge the whole set.
    expect(pickedByIcon(rocks)).toBe(false)
  })
})

// --- drawing a glyph -------------------------------------------------------------------------------------

class FakePath {
  calls: string[] = []
  constructor(public d?: string) {}
  arc(...a: number[]) { this.calls.push(`arc ${a.slice(0, 3).join(',')}`) }
  ellipse(...a: number[]) { this.calls.push(`ellipse ${a.slice(0, 4).join(',')}`) }
  rect(...a: number[]) { this.calls.push(`rect ${a.join(',')}`) }
  roundRect(...a: number[]) { this.calls.push(`roundRect ${a.join(',')}`) }
  moveTo() {} lineTo() {} closePath() {}
}

function recordingContext() {
  const ops: { op: 'fill' | 'stroke'; path: FakePath; style: string; alpha: number; dash: number[]; width: number }[] = []
  let dash: number[] = []
  const ctx: GlyphContext & { ops: typeof ops; transforms: string[] } = {
    ops, transforms: [],
    fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt', lineJoin: 'miter', globalAlpha: 1,
    save() {}, restore() {},
    translate(x, y) { this.transforms.push(`translate ${x},${y}`) },
    scale(x, y) { this.transforms.push(`scale ${x},${y}`) },
    setLineDash(d) { dash = d },
    fill(p) { ops.push({ op: 'fill', path: p as unknown as FakePath, style: String(this.fillStyle), alpha: this.globalAlpha, dash, width: this.lineWidth }) },
    stroke(p) { ops.push({ op: 'stroke', path: p as unknown as FakePath, style: String(this.strokeStyle), alpha: this.globalAlpha, dash, width: this.lineWidth }) },
  }
  return ctx
}

const deps = { makePath: (d?: string) => new FakePath(d) as unknown as Path2D }

describe('drawing a tree glyph onto a badge', () => {
  it("reads the glyph component itself, through the tree's Glyph wrapper, down to its SVG tags", () => {
    const svg = glyphElements(GiVolumeIcon)!
    expect(svg.tag).toBe('svg')
    expect(svg.props.viewBox).toBe('0 0 24 24')
    expect(svg.props.stroke).toBe('currentColor')
    expect(svg.children.map(c => c.tag)).toEqual(['path', 'circle', 'circle', 'circle', 'circle', 'circle'])
    for (const kind of Object.keys(VIEWPORT_ICON_GLYPHS) as (keyof typeof VIEWPORT_ICON_GLYPHS)[])
      expect(glyphElements(VIEWPORT_ICON_GLYPHS[kind])?.children.length, kind).toBeGreaterThan(0)
  })

  it('draws what the glyph component renders: its dashed box stroked, its probe dots filled, in the colour given', () => {
    const ctx = recordingContext()
    drawGlyph(ctx, glyphElements(GiVolumeIcon)!, 10, 20, 48, '#123456', deps)
    // 24-unit viewBox into 48 units at (10, 20).
    expect(ctx.transforms).toEqual(['translate 10,20', 'scale 2,2'])
    const strokes = ctx.ops.filter(o => o.op === 'stroke')
    const fills = ctx.ops.filter(o => o.op === 'fill')
    expect(strokes.map(s => s.style)).toEqual(['#123456', '#123456'])
    expect(strokes[0].path.d).toBe('M3.5 3.5h17v17h-17Z')
    expect(strokes[0].dash).toEqual([2.6, 2.2])
    expect(strokes[0].width).toBeCloseTo(1.8)
    expect(strokes[1].path.calls).toEqual(['arc 12,12,2.2'])
    expect(strokes[1].dash).toEqual([])
    expect(fills.map(f => f.path.calls[0])).toEqual(['arc 8,8,1.4', 'arc 16,8,1.4', 'arc 8,16,1.4', 'arc 16,16,1.4'])
  })

  it('honours fill opacity and ellipses, and thickens strokes when asked', () => {
    const ctx = recordingContext()
    drawGlyph(ctx, glyphElements(DecalIcon)!, 0, 0, 24, 'black', { ...deps, strokeScale: 1.5 })
    const print = ctx.ops.find(o => o.path.calls[0]?.startsWith('ellipse'))!
    expect(print.op).toBe('fill')
    expect(print.alpha).toBeCloseTo(0.35)
    expect(ctx.ops.filter(o => o.op === 'stroke').every(o => Math.abs(o.width - 2.7) < 1e-9)).toBe(true)
  })
})

describe("a crowd's badge", () => {
  it('counts the icons it stands for, up to 99, with one texture for every crowd past that', () => {
    expect(iconStackLabel(3)).toBe('+3')
    expect(iconStackLabel(99)).toBe('+99')
    expect(iconStackLabel(140)).toBe('99+')
    expect(iconStackTextureId(7)).toBe('__editor__icon_stack_7')
    expect(iconStackTextureId(100)).toBe(iconStackTextureId(512))
    // An editor texture: the explorer never lists it, and a project switch does not keep it (it is drawn again).
    expect(iconStackTextureId(5).startsWith('__editor__')).toBe(true)
  })
})

describe('icons inside a placed template', () => {
  // A placed lamp: its root carries the instance marker, the light and its embers sit under it.
  const lamp = () => {
    const root = new Node('Lamp')
    root.setVariable('__templateId', 'lamp-template', 'string')
    const light = new LightNode('Light', new PointLight({}))
    const nested = new Node('Embers holder')
    nested.setVariable('__templateId', 'embers-template', 'string')
    const embers = new SoundNode('Crackle')
    root.addChild(light)
    root.addChild(nested)
    nested.addChild(embers)
    return { root, light, nested, embers }
  }

  it("hides the parts of a placed copy, but keeps the copy root's own icon", () => {
    const { root, light, embers } = lamp()
    expect(insidePlacedTemplate(light)).toBe(true)
    expect(insidePlacedTemplate(embers)).toBe(true)
    expect(insidePlacedTemplate(root)).toBe(false)
    expect(insidePlacedTemplate(new LightNode('loose', new PointLight({})))).toBe(false)
  })

  it("shows them in the template's own tab, but not a copy of another template placed inside it", () => {
    const { root, light, nested, embers } = lamp()
    expect(insidePlacedTemplate(light, root.id)).toBe(false)
    expect(insidePlacedTemplate(nested, root.id)).toBe(false)
    expect(insidePlacedTemplate(embers, root.id)).toBe(true)
  })
})

describe("a selected collider's wireframe", () => {
  it('shows with its eye-menu row off, but only for the selected node, and not in a running game', () => {
    expect(collisionWireShown(false, 'wall', 'wall', 'editor')).toBe(true)
    expect(collisionWireShown(false, 'fence', 'wall', 'editor')).toBe(false)
    expect(collisionWireShown(false, 'wall', null, 'editor')).toBe(false)
    expect(collisionWireShown(false, 'wall', 'wall', 'runtime')).toBe(false)
    expect(collisionWireShown(true, 'fence', 'wall', 'runtime')).toBe(true)
  })
})
