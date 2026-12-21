import { Data, ElementModelNode, UIRootNode, UITextNode, type Node, type NodeName } from 'cleo'
import { attribute, child, eventListener, onEvent } from 'cleo/decorators'
import { ViewerEvents } from '@/Prefabs/Common Controls/Core/Scripts/Viewer Events'
import { elementModels } from '@/BIM/Scripts/Element Views'
import { formatNumber, markChoice, setText } from '@/BIM/Scripts/Panel Kit'

/** The data source the viewer tells its Data Bindings what to show through: a record per binding, by key. */
export const VIEWER_SOURCE = 'Viewer'

/** The example's models: each the name of an Element Model of the project (a button of the bar), and how it is named. */
export const MODELS = [
  { name: 'Duplex', title: 'Duplex Apartment', subtitle: 'duplex.ifc, NIBS buildingSMART alliance, Common Building Information Model Files' },
  { name: 'Office', title: 'Office Building', subtitle: 'Office_A_20110811.ifc, NIBS buildingSMART alliance, Common Building Information Model Files' },
  { name: 'Institute', title: 'Institute', subtitle: 'C20-Institute-Var-2.ifc, Karlsruhe Institute of Technology, IFC examples' },
  { name: 'Dental Clinic', title: 'Medical-Dental Clinic', subtitle: 'dental_clinic.ifc, NIBS buildingSMART alliance, Common Building Information Model Files' },
  { name: 'Digital Hub', title: 'Digital Hub', subtitle: "FM_ARC_DigitalHub.ifc, web-ifc's public test set" },
  { name: 'Bridge', title: 'IFC Bridge Example', subtitle: 'ifcbridge-model01.ifc, IFC Tools Project, IFC Bridge example model' },
] as const

/**
 * The bar at the top left: the model's name, where its file came from, what it holds (elements, levels, IFC classes),
 * and a button for each model of the example. A button asks for its model through the Viewer data source: the Element
 * Model's Data Binding loads that model (one of the project's, read only when asked for) in place of the one showing.
 * Each button is named after the model it loads.
 */
export default class ModelBarNode extends UIRootNode {
  /** The Element Model it describes and loads into. Empty: the scene's first. */
  @attribute('Bar') modelNode: NodeName = ''
  /** The model shown first. */
  @attribute('Bar') startModel = 'Duplex'

  @child('Title', UITextNode) private titleText: UITextNode | null = null
  @child('Subtitle', UITextNode) private subtitleText: UITextNode | null = null
  @child('Stats', UITextNode) private statsText: UITextNode | null = null

  private _barModel: ElementModelNode | null = null
  private _barAsked = ''
  /** The element data the stats were read from (ElementModelNode.elementVersion), and the model last fitted. */
  private _barVersion = -1
  private _barFitted = ''

  onStart() {
    const named = this.modelNode ? this.scene?.findNode(this.modelNode) : null
    this._barModel = named instanceof ElementModelNode ? named : elementModels(this.scene?.root ?? null)[0] ?? null
    // The scene opens on its Element Model's own model: the view is fitted to it.
    this._barFitted = this.startModel
    this.show(this.startModel)
  }

  /** The model asked for last (a name of MODELS). */
  get shown(): string { return this._barAsked }

  /** Show model `name` (a name of MODELS): its Data Binding loads it, and the bar names it. */
  show(name: string): void {
    const entry = MODELS.find(m => m.name === name)
    if (!entry) return
    this._barAsked = name
    // Every Play pushes its first record: a source keeps the last one it was given, across scenes and Plays.
    Data.push(VIEWER_SOURCE, { id: 'model', asset: name })
    setText(this.titleText, entry.title)
    setText(this.subtitleText, entry.subtitle)
    markChoice(this.find('Models') ?? null, name)
    const state = this._barModel?.boundAssetState
    if (state?.asset !== name) setText(this.statsText, 'Loading…')
  }

  onUpdate() {
    const model = this._barModel
    if (!model) return
    const state = model.boundAssetState
    if (state?.phase === 'failed' && state.asset === this._barAsked) setText(this.statsText, `Could not load ${state.asset}`)
    // While a model is read the one before stays; its stats are written once the new one is in.
    if ((state && state.phase !== 'ready') || model.elementVersion === this._barVersion) return
    this._barVersion = model.elementVersion
    setText(this.statsText, model.elementCount ? statsOf(model) : '')
    // A model of its own size: the view frames it, once it is in.
    const now = state?.asset ?? this.startModel
    if (now !== this._barFitted) { this._barFitted = now; ViewerEvents.fit() }
  }

  /** A page that embeds the viewer asks for a model by name (`player.emit('Model', 'Office')`), as a button would. */
  @onEvent('page:Model') private _barAsks(name: unknown) {
    if (typeof name === 'string' && name !== this._barAsked) this.show(name)
  }

  @eventListener('ui:Pressed') private _barPressed(button: Node) {
    if (button.parent?.name !== 'Models' || button.name === this._barAsked) return
    this.show(button.name)
  }
}

/** What a model holds, in a line: its elements, levels and IFC classes, and its file's schema. */
export function statsOf(model: ElementModelNode): string {
  const t = model.elements
  const levels = new Set(t.storey.filter(s => s >= 0)).size
  const types = new Set(t.types).size
  const schema = model.elementData?.source?.schema
  return `${formatNumber(model.elementCount)} elements on ${levels} level${levels === 1 ? '' : 's'}, ${types} IFC classes${schema ? `, ${schema}` : ''}`
}
