import { Data, ElementModelNode, UIListNode, UIRootNode, UITextNode, UIToggleNode, assetRefOf, type ElementShading, type Node, type NodeName, type Texture } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { applyView, elementModels, levelOf, resetView, typeLabel, viewOf } from '@/BIM/Scripts/Element Views'
import { VIEWER_SOURCE } from '@/BIM/Scripts/Model Bar'
import { markChoice, setText, setToggle } from '@/BIM/Scripts/Panel Kit'

/** The shading buttons, by name. */
const SHADINGS: Record<string, ElementShading> = { 'Shaded': 'shaded', 'Edges': 'edges', 'Flat': 'flat', 'X-ray': 'xray' }

/** A row of the levels or types list. */
interface Row { name: string; count: number }

/**
 * The model's browser, down the left of the view: its levels and its element types, each with a switch that shows or
 * hides everything in it (and **Only** beside a level, to show that level alone: a floor plan seen from above); a search
 * over names, IFC classes and GlobalIds, whose results select an element and fly to it; how the model is drawn
 * (shaded, with edges, flat or X-ray, and whether hidden elements stay as ghosts); and the sky it stands under, one of
 * the example's Poly Haven HDRIs, which the Skybox's Data Binding shows (each a 2:1 panorama of the project).
 */
export default class ModelBrowserNode extends UIRootNode {
  /** The Element Model it browses. Empty: the scene's first. */
  @attribute('Browser') modelNode: NodeName = ''
  /** The most search results listed. */
  @attribute('Browser', { min: 1, max: 50 }) maxResults = 12
  /** The Element Inspector a search result selects in. */
  @attribute('Browser') inspectorNode: NodeName = 'Element Inspector'
  /** The skies offered, each a panorama texture, and their buttons' names (under Skies), in the same order. */
  @attribute('Sky') skies: Texture[] = []
  @attribute('Sky') skyNames: string[] = []
  /** The sky shown first: its place in the list. */
  @attribute('Sky', { min: 0, max: 16 }) startSky = 0

  @child('Level List', UIListNode) private levelList: UIListNode | null = null
  @child('Type List', UIListNode) private typeList: UIListNode | null = null
  @child('Result List', UIListNode) private resultList: UIListNode | null = null
  @child('Results Text', UITextNode) private resultsText: UITextNode | null = null
  @child('Ghost Hidden', UIToggleNode) private ghostToggle: UIToggleNode | null = null

  private _browserModel: ElementModelNode | null = null
  private _browserLevels: Row[] = []
  private _browserTypes: Row[] = []
  private _browserResults: number[] = []
  private _browserQuery = ''
  /** The element data the lists were read from (ElementModelNode.elementVersion). */
  private _browserVersion = -1
  private _browserSky = ''

  onStart() {
    const named = this.modelNode ? this.scene?.findNode(this.modelNode) : null
    this._browserModel = named instanceof ElementModelNode ? named : elementModels(this.scene?.root ?? null)[0] ?? null
    this.readModel()
    this.search('')
    const first = this.skyNames[this.startSky] ?? this.skyNames[0]
    if (first) this.showSky(first)
  }

  onUpdate() {
    // Another model shown (the bar's Data Binding loaded one): its levels and types, and the search again.
    const m = this._browserModel
    if (m && m.elementVersion !== this._browserVersion) {
      this.readModel()
      this.search(this._browserQuery)
    }
  }

  /** The sky shown now (a name of skyNames), or ''. */
  get sky(): string { return this._browserSky }

  /** Show sky `name` (one of skyNames): the Skybox's Data Binding shows its panorama. */
  showSky(name: string): void {
    const at = this.skyNames.indexOf(name)
    const id = at >= 0 ? assetRefOf(this.skies[at])?.id : undefined
    // A texture the application does not have (a run with no renderer) leaves the field empty: nothing to show.
    if (!id) return
    this._browserSky = name
    Data.push(VIEWER_SOURCE, { id: 'sky', asset: id })
    markChoice(this.find('Skies') ?? null, name)
  }

  /** The model it browses. */
  get model(): ElementModelNode | null { return this._browserModel }
  /** The levels and types it lists, with how many elements each holds. */
  get levels(): readonly Row[] { return this._browserLevels }
  get types(): readonly Row[] { return this._browserTypes }
  /** The elements the last search found. */
  get results(): readonly number[] { return this._browserResults }

  /** Show or hide every element on `level`. */
  setLevelShown(level: string, on: boolean): void {
    const m = this._browserModel
    if (!m) return
    const hidden = viewOf(m).hiddenLevels
    on ? hidden.delete(level) : hidden.add(level)
    applyView(m)
    this.refresh()
  }

  /** Show `level` alone (again: every level). */
  showLevelOnly(level: string): void {
    const m = this._browserModel
    if (!m) return
    const hidden = viewOf(m).hiddenLevels
    const alone = this._browserLevels.every(l => l.name === level ? !hidden.has(l.name) : hidden.has(l.name))
    hidden.clear()
    if (!alone) for (const l of this._browserLevels) if (l.name !== level) hidden.add(l.name)
    applyView(m)
    this.refresh()
  }

  /** Show or hide every element of IFC class `type`. */
  setTypeShown(type: string, on: boolean): void {
    const m = this._browserModel
    if (!m) return
    const hidden = viewOf(m).hiddenTypes
    on ? hidden.delete(type) : hidden.add(type)
    applyView(m)
    this.refresh()
  }

  /** The elements whose name, IFC class or GlobalId holds `text` (case aside), at most maxResults. */
  search(text: string): number[] {
    const m = this._browserModel
    const q = text.trim().toLowerCase()
    const found: number[] = []
    let total = 0
    if (m && q) {
      const t = m.elements
      for (let i = 0; i < m.elementCount; i++) {
        if (!(t.names[i]?.toLowerCase().includes(q) || t.types[i]?.toLowerCase().includes(q) || t.globalIds[i]?.toLowerCase().includes(q))) continue
        total++
        if (found.length < this.maxResults) found.push(i)
      }
    }
    this._browserResults = found
    this._browserQuery = text
    this.resultList?.setItems(found, (entry, index: number) => {
      const info = m!.element(index)
      setText(entry.find('Result Name', UITextNode) ?? null, info?.name || info?.globalId || '')
      setText(entry.find('Result Kind', UITextNode) ?? null, info ? `${typeLabel(info.type)}${levelOf(m!, index) ? '  ·  ' + levelOf(m!, index) : ''}` : '')
    })
    setText(this.resultsText, !q ? 'Search by name, IFC class or GlobalId' : total ? `${total} found${total > found.length ? `, the first ${found.length} listed` : ''}` : 'Nothing found')
    return found
  }

  // --- Controls ----------------------------------------------------------------------------------------------

  @eventListener('ui:ValueChanged') private _browserChanged(widget: Node, value: unknown) {
    if (widget.name === 'Search Field') { this.search(String(value ?? '')); return }
    if (widget.name === 'Ghost Hidden') { if (this._browserModel) this._browserModel.ghostHidden = !!value; return }
    if (widget.name !== 'Shown') return
    const row = this.rowOf(widget)
    if (row?.list === 'level') this.setLevelShown(row.row.name, !!value)
    else if (row?.list === 'type') this.setTypeShown(row.row.name, !!value)
  }

  @eventListener('ui:Submitted', { where: { name: 'Search Field' } }) private _browserSubmitted() {
    if (this._browserResults.length) this.open(this._browserResults[0])
  }

  /** A page that embeds the viewer asks how the model is drawn (`player.emit('Shading', 'X-ray')`), as a button would. */
  @onEvent('page:Shading') private _browserShading(name: unknown) {
    const m = this._browserModel
    if (!m || typeof name !== 'string' || !SHADINGS[name]) return
    m.shading = SHADINGS[name]
    this.refresh()
  }

  @eventListener('ui:Pressed') private _browserPressed(button: Node) {
    const m = this._browserModel
    if (!m) return
    if (button.parent?.name === 'Shading' && SHADINGS[button.name]) { m.shading = SHADINGS[button.name]; this.refresh(); return }
    if (button.parent?.name === 'Skies') { this.showSky(button.name); return }
    if (button.name === 'Show Everything') { resetView(m); this.refresh(); return }
    const row = this.rowOf(button)
    if (button.name === 'Only' && row?.list === 'level') this.showLevelOnly(row.row.name)
    else if (row?.list === 'result') this.open(this._browserResults[row.index])
  }

  /** Select element `index` in the inspector and fly to it. */
  open(index: number): void {
    const m = this._browserModel
    const inspector = this.scene?.findNode(this.inspectorNode) as (Node & { select?: (m: ElementModelNode, i: number) => void; focusSelected?: () => void }) | undefined
    if (!m || index === undefined || !inspector?.select) return
    inspector.select(m, index)
    inspector.focusSelected?.()
  }

  /** Which list and row a widget is in. */
  private rowOf(node: Node): { list: 'level' | 'type' | 'result'; row: Row; index: number } | null {
    for (const [list, kind] of [[this.levelList, 'level'], [this.typeList, 'type'], [this.resultList, 'result']] as const) {
      if (!list) continue
      for (let n: Node | null = node; n && n.parent; n = n.parent) {
        if (n.parent.id !== list.id) continue
        const index = list.entries.findIndex(e => e.id === n!.id)
        if (index < 0) return null
        const rows = kind === 'level' ? this._browserLevels : kind === 'type' ? this._browserTypes : []
        return { list: kind, row: rows[index] ?? { name: '', count: 0 }, index }
      }
    }
    return null
  }

  // --- Showing -----------------------------------------------------------------------------------------------

  /** The model's levels and types, most elements first for types, as the file orders them for levels. */
  private readModel(): void {
    const m = this._browserModel
    if (!m) return
    this._browserVersion = m.elementVersion
    const t = m.elements
    const levels = new Map<string, number>(), types = new Map<string, number>()
    for (const name of t.storeys) levels.set(name, 0)
    for (let i = 0; i < m.elementCount; i++) {
      const level = levelOf(m, i)
      if (level) levels.set(level, (levels.get(level) ?? 0) + 1)
      types.set(t.types[i], (types.get(t.types[i]) ?? 0) + 1)
    }
    this._browserLevels = [...levels].filter(([, n]) => n > 0).map(([name, count]) => ({ name, count }))
    this._browserTypes = [...types].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }))
    this.refresh()
  }

  private refresh(): void {
    const m = this._browserModel
    if (!m) return
    const view = viewOf(m)
    this.levelList?.setItems(this._browserLevels, (entry, row: Row) => {
      const toggle = entry.find('Shown', UIToggleNode) ?? null
      if (toggle) toggle.label = `${row.name}  (${row.count})`
      setToggle(toggle, !view.hiddenLevels.has(row.name))
    })
    this.typeList?.setItems(this._browserTypes, (entry, row: Row) => {
      const toggle = entry.find('Shown', UIToggleNode) ?? null
      if (toggle) toggle.label = `${typeLabel(row.name)}  (${row.count})`
      setToggle(toggle, !view.hiddenTypes.has(row.name))
    })
    markChoice(this.find('Shading') ?? null, Object.keys(SHADINGS).find(k => SHADINGS[k] === m.shading) ?? '')
    setToggle(this.ghostToggle, m.ghostHidden)
  }
}
