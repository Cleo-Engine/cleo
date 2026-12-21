import { App, UIButtonNode, UIRootNode, type SceneName } from 'cleo'
import { attribute, eventListener } from 'cleo/decorators'

/**
 * The start screen: a card for each dataset. Each card is a button whose Scene variable names the scene it opens
 * (`scene`, a string variable on the card), shown behind a loading screen titled as the card is.
 */
export default class StartMenuNode extends UIRootNode {
  /** The scene a card opens when it has no Scene variable of its own. */
  @attribute('Menu') fallbackScene: SceneName = 'Heart'

  @eventListener('ui:Pressed') private _startCard(button: UIButtonNode) {
    const card = this.cardOf(button)
    if (!card) return
    const scene = String(card.getVariable('scene') || this.fallbackScene)
    void App.loadScene(scene, { loadingScreen: { title: card.name } })
  }

  /** Open the card named `name` (its scene), as a click on it does. */
  open(name: string): boolean {
    const card = this.find(name, UIButtonNode)
    if (!card) return false
    card.press()
    return true
  }

  /** The card a pressed button is: the button itself, or the card round it. */
  private cardOf(node: UIButtonNode): UIButtonNode | null {
    for (let n: any = node; n && n.id !== this.id; n = n.parent) if (n instanceof UIButtonNode && n.variables.has('scene')) return n
    return null
  }
}
