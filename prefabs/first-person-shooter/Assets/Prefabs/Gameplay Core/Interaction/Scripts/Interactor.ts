import { CameraRigNode, Input, MathUtils, Node, type ActionName, type UITextNode } from 'cleo'
import { attribute, onEvent } from 'cleo/decorators'
import type InteractableNode from '@/Prefabs/Gameplay Core/Interaction/Scripts/Interactable'

/**
 * The player's side of interacting: finds the interactable the player looks at (`aim`: the middle of the view, for
 * first person) or the nearest one in front of the character (`nearest`, for third person), names it on the HUD,
 * and uses it when the player presses Interact. A child of the player's Character.
 */
export default class InteractorNode extends Node {
  /** aim: what the middle of the view is on. nearest: the closest interactable in front of the character. */
  @attribute mode: 'aim' | 'nearest' = 'aim'
  /** The farthest it looks, in metres. An interactable's own Range may be shorter. */
  @attribute range = 3
  /** The input action that uses what it finds. */
  @attribute action: ActionName = 'Interact'
  /** What the prompt says before what the action does: the key. */
  @attribute key = 'E'
  /** The HUD line naming what Interact would do. */
  @attribute prompt: UITextNode = null
  /** The HUD line an interactable's message shows on (a note's text). */
  @attribute message: UITextNode = null

  private target: InteractableNode | null = null
  private clearMessage: (() => void) | null = null
  private readonly dir = [0, 0, 1]

  onUpdate() {
    const target = this.mode === 'aim' ? this.aimed() : this.nearest()
    this.target = target
    const text = target ? `${this.key}  ${target.prompt}` : ''
    if (this.prompt && this.prompt.text !== text) this.prompt.text = text
    if (target && Input.started(this.action)) target.interact(this.user())
  }

  /** An interactable's message, on the HUD for `seconds`. */
  @onEvent('interact:Message')
  show(text: string, seconds = 4) {
    if (!this.message) return
    this.message.text = text
    this.clearMessage?.()
    this.clearMessage = this.after(seconds, () => { if (this.message) this.message.text = '' })
  }

  /** Who uses what it finds: the Character it belongs to. */
  private user(): Node { return this.parent ?? this }

  /** An interactable a node is, or belongs to. Scripts are told apart by what they have, not by their class. */
  private interactableOf(node: Node | null): InteractableNode | null {
    for (let n: Node | null = node; n; n = n.parent) {
      const i = n as unknown as InteractableNode
      if (typeof i.interact === 'function' && typeof i.canInteract === 'function' && typeof i.prompt === 'string') return i
    }
    return null
  }

  /** What the middle of the view is on, within range. */
  private aimed(): InteractableNode | null {
    const scene = this.scene
    const rig = this.rig()
    if (!scene || !rig) return null
    const eyeNode = rig.children[0] ?? rig
    const eye = eyeNode.worldPosition
    MathUtils.directionFromAim(this.dir, rig.yaw, rig.pitch)
    const to = [eye[0] + this.dir[0] * this.range, eye[1] + this.dir[1] * this.range, eye[2] + this.dir[2] * this.range]
    const player = this.user()
    const hit = scene.physics.raycast([eye[0], eye[1], eye[2]], to, {
      reject: owner => !!owner && this.ofPlayer(owner, player),
    })
    if (!hit) return null
    const found = this.interactableOf(hit.node)
    return found && found.canInteract(player) && hit.distance <= found.range ? found : null
  }

  /** Whether `node` is the player or part of it (its Collider above the Character, anything under it). */
  private ofPlayer(node: Node, player: Node): boolean {
    if (node === player.parent) return true
    for (let n: Node | null = node; n; n = n.parent) if (n === player) return true
    return false
  }

  /** The closest interactable in front of the character, within range. */
  private nearest(): InteractableNode | null {
    const scene = this.scene
    if (!scene) return null
    const player = this.user()
    const at = player.worldPosition
    const forward = player.worldForward
    let best: InteractableNode | null = null
    let bestDistance = Infinity
    for (const node of scene.nodesInGroup('interactable')) {
      const i = this.interactableOf(node)
      if (!i || !i.canInteract(player)) continue
      const p = node.worldPosition
      const dx = p[0] - at[0], dz = p[2] - at[2]
      const distance = Math.hypot(dx, p[1] - at[1], dz)
      if (distance > Math.min(this.range, i.range) || distance >= bestDistance) continue
      const planar = Math.hypot(dx, dz)
      if (planar > 0.3 && (dx * forward[0] + dz * forward[2]) / planar < 0.25) continue
      best = i
      bestDistance = distance
    }
    return best
  }

  /** The camera rig the player looks through: the first one under its Character. */
  private rig(): CameraRigNode | null {
    const walk = (n: Node): CameraRigNode | null => {
      if (n instanceof CameraRigNode) return n
      for (const c of n.children) { const r = walk(c); if (r) return r }
      return null
    }
    return walk(this.user())
  }
}
