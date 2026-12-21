import { SplatNode, UIRootNode, UISliderNode, UITextNode, UIToggleNode, type Node, type NodeName, type SplatsHeader } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { CAPTURES, showDataset, type Dataset } from '@/Viewer/Scripts/Datasets'
import { formatCount, fractionOf, markChoice, setSlider, setText, setToggle, valueAt } from '@/Viewer/Scripts/Panel Kit'

/** The detail buttons, by name: the spherical harmonic degree each draws (0: one colour a splat). */
const DETAIL: Record<string, number> = { 'Flat': 0, 'Low': 1, 'Medium': 2, 'Full': 3 }
const SCALE = [0.2, 2]
const BRIGHTNESS = [0.25, 2.5]
const BUDGET = [250_000, 6_000_000]
/** The share of a capture's splats, on each axis, its dense middle holds, and the room left round it. */
const CORE_SHARE = 0.9
const CORE_PAD = 0.15

/** A box: its two corners. */
type Box = { min: [number, number, number]; max: [number, number, number] }

/**
 * Where a capture's splats are dense: on each axis, the range holding `share` of its own splats (weighted by how many
 * each leaf of its tree holds), padded. Null for a capture with no tree.
 */
export function denseCore(header: SplatsHeader, share = CORE_SHARE, pad = CORE_PAD): Box | null {
  const { parent, cell, bounds } = header.nodes
  const counts = header.partCounts
  const leaves: { c: number[]; k: number }[] = []
  for (let i = 0; i < parent.length; i++) {
    if (cell[i] !== 0 || !counts[i]) continue
    const b = bounds.slice(i * 6, i * 6 + 6)
    leaves.push({ c: [(b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2], k: counts[i] })
  }
  const total = leaves.reduce((n, l) => n + l.k, 0)
  if (!total) return null
  const at = (axis: number, fraction: number) => {
    const sorted = [...leaves].sort((a, b) => a.c[axis] - b.c[axis])
    let seen = 0
    for (const l of sorted) { seen += l.k; if (seen >= total * fraction) return l.c[axis] }
    return sorted[sorted.length - 1].c[axis]
  }
  const lo = (1 - share) / 2
  const min = [0, 1, 2].map(a => at(a, lo)), max = [0, 1, 2].map(a => at(a, 1 - lo))
  const size = Math.max(...[0, 1, 2].map(a => max[a] - min[a]), 0.01)
  const grow = size * pad
  return { min: min.map(v => v - grow) as Box['min'], max: max.map(v => v + grow) as Box['max'] }
}

/**
 * The Gaussian splats scene's panel: which capture shows (each read from its address and built in the browser), its
 * colours as captured or in the scene's light, how large the splats are drawn, how much view-dependent colour they
 * keep, the faintest splat drawn, how many are drawn, and a box that crops the capture's far floaters away.
 *
 * A capture holds its subject among splats that reach hundreds of metres out (the sky, the far trees, floaters). As a
 * capture arrives the panel crops it to its dense middle, where most of its splats are, so the view frames the subject;
 * Box size grows the crop from there out to the whole capture.
 */
export default class SplatPanelNode extends UIRootNode {
  /** The Gaussian Splats node the panel drives. */
  @attribute('Panel') splatsNode: NodeName = 'Capture'

  @child('Credit', UITextNode) private creditText: UITextNode | null = null
  @child('Budget Text', UITextNode) private budgetText: UITextNode | null = null

  private _splats: SplatNode | null = null
  private _splatDataset: Dataset | null = null
  /** Box size: 0 is the capture's dense middle, 1 the whole capture. */
  private _splatCrop = 0
  /** The capture the crop was made for (its stream's asset), and its dense middle. */
  private _splatCoreOf = ''
  private _splatCore: Box | null = null
  private _splatSince = 1

  onStart() {
    const node = this.scene?.findNode(this.splatsNode)
    this._splats = node instanceof SplatNode ? node : null
    this.refresh()
  }

  /** The capture node the panel drives. */
  get splats(): SplatNode | null { return this._splats }
  /** The capture showing (or loading). */
  get dataset(): Dataset | null { return this._splatDataset }

  /** Show capture `name` (one of CAPTURES). */
  show(name: string): void {
    const dataset = CAPTURES.find(d => d.name === name)
    if (!dataset || dataset === this._splatDataset) return
    this._splatDataset = dataset
    showDataset(dataset)
    this.refresh()
  }

  onUpdate(delta: number) {
    if (!this._splatDataset && CAPTURES.length) this.show(CAPTURES[0].name)
    // A capture that has just arrived is cropped to its dense middle (the view, not moved yet, frames it).
    const s = this._splats, header = s?.stream.header
    if (s && header && s.stream.assetId !== this._splatCoreOf) {
      const another = !!this._splatCoreOf
      this._splatCoreOf = s.stream.assetId
      this._splatCore = denseCore(header)
      this._splatCrop = 0
      s.cropEnabled = !!this._splatCore
      this.applyCrop()
      this.refresh()
      // The first capture is framed by the camera as it arrives; another one picked later, by fitting the view to it.
      if (another) ViewerEvents.fit()
    }
    this._splatSince += delta
    if (this._splatSince >= 0.5) { this._splatSince = 0; this.refresh() }
  }

  @eventListener('ui:Pressed') private _splatPressed(button: Node) {
    const s = this._splats
    const row = button.parent?.name ?? ''
    if (row === 'Capture') this.show(button.name)
    else if (!s) return
    else if (row === 'Colours') s.colours = button.name === 'Exact' ? 'exact' : 'scene'
    else if (row === 'Detail' && button.name in DETAIL) s.shDegree = DETAIL[button.name]
    else return
    this.refresh()
  }

  @eventListener('ui:ValueChanged') private _splatChanged(widget: Node, value: number | boolean) {
    const s = this._splats
    if (!s) return
    switch (widget.name) {
      case 'Splat Scale': s.splatScale = valueAt(Number(value), SCALE[0], SCALE[1]); break
      case 'Brightness': s.brightness = valueAt(Number(value), BRIGHTNESS[0], BRIGHTNESS[1]); break
      case 'Min Opacity': s.minOpacity = valueAt(Number(value), 0, 0.6); break
      case 'Budget': s.splatBudget = Math.round(BUDGET[0] * Math.pow(BUDGET[1] / BUDGET[0], Number(value))); break
      case 'Crop On': s.cropEnabled = !!value; this.applyCrop(); break
      case 'Crop Size': this._splatCrop = Number(value); s.cropEnabled = true; this.applyCrop(); break
      default: return
    }
    this.refresh()
  }

  /** The crop: the capture's dense middle grown toward its whole box, `_splatCrop` of the way. */
  private applyCrop(): void {
    const s = this._splats, header = s?.stream.header
    if (!s || !header) return
    const whole = header.bounds, core = this._splatCore ?? whole
    const t = this._splatCrop
    const min = [0, 1, 2].map(a => mix(core.min[a], whole.min[a], t)), max = [0, 1, 2].map(a => mix(core.max[a], whole.max[a], t))
    s.cropMin = [min[0], min[1], min[2]]
    s.cropMax = [max[0], max[1], max[2]]
  }

  private refresh(): void {
    markChoice(this.find('Capture') ?? null, this._splatDataset?.name ?? '')
    setText(this.creditText, this._splatDataset ? `${this._splatDataset.name}, ${this._splatDataset.megabytes} MB. ${this._splatDataset.credit}` : '')
    const s = this._splats
    if (!s) return
    markChoice(this.find('Colours') ?? null, s.colours === 'exact' ? 'Exact' : 'Scene Light')
    markChoice(this.find('Detail') ?? null, Object.keys(DETAIL).find(k => DETAIL[k] === s.shDegree) ?? '')
    setSlider(this.find('Splat Scale', UISliderNode) ?? null, fractionOf(s.splatScale, SCALE[0], SCALE[1]))
    setSlider(this.find('Brightness', UISliderNode) ?? null, fractionOf(s.brightness, BRIGHTNESS[0], BRIGHTNESS[1]))
    setSlider(this.find('Min Opacity', UISliderNode) ?? null, fractionOf(s.minOpacity, 0, 0.6))
    setSlider(this.find('Budget', UISliderNode) ?? null, Math.log(s.splatBudget / BUDGET[0]) / Math.log(BUDGET[1] / BUDGET[0]))
    setText(this.budgetText, `Up to ${formatCount(s.splatBudget)} splats`)
    setToggle(this.find('Crop On', UIToggleNode) ?? null, s.cropEnabled)
    setSlider(this.find('Crop Size', UISliderNode) ?? null, this._splatCrop)
  }
}

/** From `a` toward `b`, `t` of the way, closer to `a` for longer: a crop grows slowly from the subject, then fast. */
function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t * t * t
}
