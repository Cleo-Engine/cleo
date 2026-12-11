import { Events, Node } from 'cleo'
import { attribute } from 'cleo/decorators'
import InteractableNode from '@/Prefabs/Gameplay Core/Interaction/Scripts/Interactable'

/** A note, a sign, a plaque: using it shows its text on the HUD for a few seconds. */
export default class NoteNode extends InteractableNode {
  @attribute prompt = 'Read'
  /** What it says. */
  @attribute({ multiline: true }) text = 'Something is written here.'
  /** How long the text stays on screen, in seconds. */
  @attribute seconds = 5

  protected onInteract(_by: Node) {
    Events.emit('interact:Message', this.text, this.seconds)
  }
}
