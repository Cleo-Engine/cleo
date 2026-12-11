import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'

/**
 * Something the player can use: a door, a lever, a note to read. Extend it and override `onInteract`. The player's
 * Interactor finds it (by the `interactable` group it joins), names its `prompt` on the HUD, and calls `interact` when
 * the player presses Interact. Using it dispatches `Interacted` at this node.
 */
export default class InteractableNode extends Node {
  /** What the HUD says using it does ('Open', 'Read'). Empty: no prompt, and it cannot be used. */
  @attribute prompt = 'Use'
  /** How close the player must be, in metres. */
  @attribute range = 2.5
  /** Off: it shows no prompt and cannot be used. */
  @attribute enabled = true

  onStart() { this.addToGroup('interactable') }

  /** Whether `by` may use it now (a locked door answers false). */
  canInteract(_by: Node): boolean { return this.enabled && this.prompt !== '' }

  /** Use it: what the Interactor calls. */
  interact(by: Node): void {
    if (!this.canInteract(by)) return
    this.onInteract(by)
    this.dispatchEvent('Interacted', { by })
  }

  /** What using it does. */
  protected onInteract(_by: Node): void {}
}
