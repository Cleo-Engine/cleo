import { Events, Input, UIButtonNode, UIPanelNode, UIRootNode, UITextNode, type ActionName, type ElementModelNode, type ElementShading } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { PointerGesture } from '@/Prefabs/Common Controls/Core/Scripts/Pointer Gesture'
import { ViewerEvents, keepMouseFree } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { applyView, levelOf, pickElement, resetView, typeLabel, viewOf } from '@/BIM/Scripts/Element Views'
import { setText, shown } from '@/BIM/Scripts/Panel Kit'

/** Sent when the selected element changes: the model and the element's index, or null and -1. */
export const ELEMENT_SELECTED = 'bim:ElementSelected'

/** An element picked: its model, its index, and where it was clicked (when it was). */
export interface Selection {
  model: ElementModelNode
  index: number
  point: [number, number, number] | null
}

/**
 * Inspect a BIM model element by element. Point at the model and the element under the pointer lights up; click it to
 * select it, and its card shows what the model knows about it: its name and IFC class, its type's name, its level, its
 * GlobalId, its materials, classifications and systems, and every property set with its values and units.
 *
 * The card's buttons fly the view to the element, hide it, show it alone, draw the rest of the model as a see-through
 * X-ray round it, and show everything again. Escape lets the selection go. While Measure is on, clicks measure.
 */
export default class ElementInspectorNode extends UIRootNode {
  /** Light up the element under the pointer. */
  @attribute('Inspect') hoverHighlight = true
  /** Seconds between two looks under the pointer while it moves. */
  @attribute('Inspect', { min: 0, max: 0.5, step: 0.01 }) interval = 0.05
  /** The most properties the card lists. */
  @attribute('Card', { min: 0, max: 400 }) maxProperties = 120
  /** A tap selects. */
  @attribute('Input') tapAction: ActionName = 'View Select'
  /** Lets the selection go. */
  @attribute('Input') cancelAction: ActionName = 'Cancel'

  @child('Card', UIPanelNode) private card: UIPanelNode | null = null
  @child('Card Title', UITextNode) private cardTitle: UITextNode | null = null
  @child('Card Kind', UITextNode) private cardKind: UITextNode | null = null
  @child('Card Details', UITextNode) private cardDetails: UITextNode | null = null
  @child('Isolate', UIButtonNode) private isolateButton: UIButtonNode | null = null
  @child('X-ray', UIButtonNode) private xrayButton: UIButtonNode | null = null

  private _bimOn = true
  private _bimPointer: PointerGesture | null = null
  private _bimSince = 1
  private _bimXY: [number, number] = [-1, -1]
  private _bimHover: { model: ElementModelNode; index: number } | null = null
  private _bimSelected: Selection | null = null
  /** The model drawn as X-ray round the selection, and its shading before. */
  private _bimXray: { model: ElementModelNode; was: ElementShading } | null = null
  /** The element data the selection and the hover are of (ElementModelNode.elementVersion). */
  private _bimVersion = new WeakMap<ElementModelNode, number>()

  onStart() {
    this._bimPointer = new PointerGesture()
    this.showCard()
  }

  /** The element selected now, or null. */
  get selection(): Selection | null { return this._bimSelected }

  @onEvent('viewer:Tool') private _bimOnTool(name: string) {
    this._bimOn = !name || name === 'inspect'
    if (!this._bimOn) this.setHover(null)
  }

  onUpdate(delta: number) {
    this.dropStale()
    const pointer = this._bimPointer!
    pointer.update()
    if (!this._bimOn) return
    keepMouseFree()
    const mouse = Input.mouse
    this._bimSince += delta
    const moved = mouse.x !== this._bimXY[0] || mouse.y !== this._bimXY[1]
    if (moved && this._bimSince >= this.interval) {
      this._bimSince = 0
      this._bimXY = [mouse.x, mouse.y]
      const busy = pointer.busyWithUI || pointer.held('left') || pointer.held('right')
      const hit = busy || !this.hoverHighlight ? null : pickElement()
      this.setHover(hit ? { model: hit.model, index: hit.index } : null)
    }
    if ((pointer.clicked === 'left' || Input.started(this.tapAction)) && !mouse.overUI) {
      const hit = pickElement()
      if (hit) this.select(hit.model, hit.index, hit.point)
      else this.select(null)
    }
    if (this._bimSelected && Input.started(this.cancelAction)) this.select(null)
  }

  /**
   * A model that shows another model now (its Data Binding loaded one): what was selected, pointed at or X-rayed in it
   * is gone with it. The selection and the hover go, and the X-ray gives the model its shading back.
   */
  private dropStale(): void {
    const stale = (m: ElementModelNode | undefined) => !!m && this._bimVersion.has(m) && this._bimVersion.get(m) !== m.elementVersion
    const s = this._bimSelected, h = this._bimHover, x = this._bimXray
    if (!stale(s?.model) && !stale(h?.model) && !stale(x?.model)) return
    if (stale(h?.model)) this._bimHover = null
    if (stale(x?.model)) { x!.model.shading = x!.was; this._bimXray = null }
    if (stale(s?.model)) {
      this._bimSelected = null
      this.showCard()
      Events.emit(ELEMENT_SELECTED, null, -1)
    }
    for (const m of [s?.model, h?.model, x?.model]) if (m) this._bimVersion.set(m, m.elementVersion)
  }

  /** Select element `index` of `model` (null: nothing). */
  select(model: ElementModelNode | null, index = -1, point: [number, number, number] | null = null): void {
    const was = this._bimSelected
    if (was && (was.model !== model || was.index !== index)) was.model.highlight(was.index, false)
    this._bimSelected = model && index >= 0 ? { model, index, point } : null
    if (model) this._bimVersion.set(model, model.elementVersion)
    if (this._bimSelected) model!.highlight(index, true)
    this.showCard()
    Events.emit(ELEMENT_SELECTED, model, index)
  }

  /** Fly the view to the selected element. */
  focusSelected(): void {
    const s = this._bimSelected
    if (!s) return
    const box = s.model.elementBounds(s.index)
    const centre = box ? [0, 1, 2].map(a => (box.min[a] + box.max[a]) / 2) as [number, number, number] : s.point
    if (!centre) return
    const radius = box ? Math.max(0.5, Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2) : 2
    const eye = this.scene?.activeCamera?.worldPosition
    const from = eye ? [eye[0] - centre[0], eye[1] - centre[1], eye[2] - centre[2]] : [1, 1, 1]
    const length = Math.hypot(from[0], from[1], from[2]) || 1
    const distance = radius * 3.2
    ViewerEvents.flyTo([centre[0] + from[0] / length * distance, centre[1] + from[1] / length * distance, centre[2] + from[2] / length * distance], centre)
  }

  @eventListener('ui:Pressed', { where: { name: 'Focus' } }) private _bimFocus() { this.focusSelected() }
  @eventListener('ui:Pressed', { where: { name: 'Hide' } }) private _bimHide() {
    const s = this._bimSelected
    if (!s) return
    viewOf(s.model).hiddenElements.add(s.index)
    applyView(s.model)
    this.select(null)
  }
  @eventListener('ui:Pressed', { where: { name: 'Isolate' } }) private _bimIsolate() {
    const s = this._bimSelected
    if (!s) return
    const view = viewOf(s.model)
    view.isolated = view.isolated ? null : new Set([s.index])
    applyView(s.model)
    this.showCard()
  }
  @eventListener('ui:Pressed', { where: { name: 'X-ray' } }) private _bimXrayPressed() {
    const s = this._bimSelected
    if (this._bimXray) { this._bimXray.model.shading = this._bimXray.was; this._bimXray = null }
    else if (s) { this._bimXray = { model: s.model, was: s.model.shading }; s.model.shading = 'xray' }
    this.showCard()
  }
  @eventListener('ui:Pressed', { where: { name: 'Show All' } }) private _bimShowAll() {
    const s = this._bimSelected
    for (const model of new Set([s?.model, this._bimXray?.model].filter(Boolean) as ElementModelNode[])) resetView(model)
    if (this._bimXray) { this._bimXray.model.shading = this._bimXray.was; this._bimXray = null }
    this.showCard()
  }
  @eventListener('ui:Pressed', { where: { name: 'Close' } }) private _bimClose() { this.select(null) }

  // --- Showing -----------------------------------------------------------------------------------------------

  private setHover(next: { model: ElementModelNode; index: number } | null): void {
    const was = this._bimHover
    if (was?.model === next?.model && was?.index === next?.index) return
    const selected = this._bimSelected
    if (was && !(selected && selected.model === was.model && selected.index === was.index)) was.model.highlight(was.index, false)
    this._bimHover = next
    if (next) { this._bimVersion.set(next.model, next.model.elementVersion); next.model.highlight(next.index, true) }
  }

  private showCard(): void {
    const s = this._bimSelected
    shown(this.card, !!s)
    if (!s) return
    const info = s.model.element(s.index)
    if (!info) return
    setText(this.cardTitle, info.name || info.globalId)
    setText(this.cardKind, [typeLabel(info.type), info.typeName].filter(Boolean).join('  ·  '))
    setText(this.cardDetails, this.details(s.model, s.index))
    const view = viewOf(s.model)
    if (this.isolateButton) this.isolateButton.label = view.isolated ? 'Show the rest' : 'Isolate'
    if (this.xrayButton) this.xrayButton.label = this._bimXray ? 'Solid' : 'X-ray'
  }

  /** The card's lines: where the element is and what it is, then its property sets. */
  details(model: ElementModelNode, index: number): string {
    const info = model.element(index)
    if (!info) return ''
    const groups = model.elementGroups(index)
    const lines = [
      `Level   ${levelOf(model, index) || 'none'}`,
      `GlobalId   ${info.globalId}`,
      `IFC class   ${info.type}`,
    ]
    if (groups.materials.length) lines.push(`Materials   ${groups.materials.join(', ')}`)
    if (groups.classifications.length) lines.push(`Classification   ${groups.classifications.join(', ')}`)
    if (groups.systems.length) lines.push(`Systems   ${groups.systems.join(', ')}`)
    const sets = model.elementProperties(index) ?? {}
    let count = 0
    for (const [set, props] of Object.entries(sets)) {
      if (!props || typeof props !== 'object') continue
      const rows: string[] = []
      for (const [name, value] of Object.entries(props as Record<string, unknown>)) {
        if (count >= this.maxProperties) break
        const unit = model.elementPropertyUnit(index, `${set}.${name}`)
        rows.push(`   ${name}   ${formatValue(value)}${unit ? ' ' + unit : ''}`)
        count++
      }
      if (rows.length) lines.push('', set, ...rows)
    }
    if (!count) lines.push('', 'No property sets')
    return lines.join('\n')
  }
}

/** A property's value as the card shows it. */
function formatValue(value: unknown): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : String(+value.toFixed(4))
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (value === null || value === undefined) return '-'
  return String(value)
}
