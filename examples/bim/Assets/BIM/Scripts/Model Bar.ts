import { App, ElementModelNode, UIRootNode, UITextNode, type Node, type NodeName } from 'cleo'
import { attribute, child, eventListener } from 'cleo/decorators'
import { elementModels } from '@/BIM/Scripts/Element Views'
import { formatNumber, markChoice, setText } from '@/BIM/Scripts/Panel Kit'

/**
 * The bar at the top left of each model's scene: the model's name, where the file came from, what it holds (elements,
 * levels, IFC classes), and a button for each model of the example, which opens that model's scene. Each button is
 * named after the scene it opens.
 */
export default class ModelBarNode extends UIRootNode {
  @attribute('Bar') title = 'Model'
  @attribute('Bar') subtitle = ''
  /** The Element Model it describes. Empty: the scene's first. */
  @attribute('Bar') modelNode: NodeName = ''

  @child('Title', UITextNode) private titleText: UITextNode | null = null
  @child('Subtitle', UITextNode) private subtitleText: UITextNode | null = null
  @child('Stats', UITextNode) private statsText: UITextNode | null = null

  onStart() {
    setText(this.titleText, this.title)
    setText(this.subtitleText, this.subtitle)
    markChoice(this.find('Models') ?? null, App.sceneName)
    const named = this.modelNode ? this.scene?.findNode(this.modelNode) : null
    const model = named instanceof ElementModelNode ? named : elementModels(this.scene?.root ?? null)[0]
    setText(this.statsText, model ? statsOf(model) : '')
  }

  @eventListener('ui:Pressed') private _barModel(button: Node) {
    if (button.parent?.name !== 'Models' || button.name === App.sceneName) return
    void App.loadScene(button.name, { loadingScreen: { title: button.name } })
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
