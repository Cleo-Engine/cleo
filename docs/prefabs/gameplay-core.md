# Gameplay Core

A kit: the pieces Cleo's player prefabs share. Installing **First Person** or **Third Person** brings it, and it
installs on its own too, from the **Kits** category of the [Prefabs](../studio/prefabs.md) tab. Everything is in
`/Prefabs/Gameplay Core`.

| | |
|---|---|
| **Interactable** | A base class for anything the player can use: a door, a lever, a note to read. |
| **Interactor** | The player's side of it: finds the interactable the player is looking at or standing by, shows its prompt, and uses it on **Interact**. |
| **Health** | Hit points, on anything that can be hurt. |
| **Interact Prompt** | The HUD line that names what **Interact** would do ("E  Read"). |
| **Note** | A sample interactable: a sign that shows its text when it is used. |

## Interacting

An interactable is a node whose script extends `Interactable`, with a collider (or a mesh) for the player to point
at. Its `prompt` attribute is what the HUD says ("Open", "Read"), and `onInteract` is what using it does:

```ts
// @/Props/Door/Scripts/Door
import { Node } from 'cleo'
import { attribute } from 'cleo/decorators'
import InteractableNode from '@/Prefabs/Gameplay Core/Interaction/Scripts/Interactable'

/** A door that swings open when the player uses it. */
export default class DoorNode extends InteractableNode {
  @attribute prompt = 'Open'
  @attribute angle = 90
  private open = false

  protected onInteract(_by: Node) {
    this.open = !this.open
    this.setRotation([0, this.open ? this.angle : 0, 0])
    this.prompt = this.open ? 'Close' : 'Open'
  }
}
```

| Attribute | What it does |
|---|---|
| **Prompt** | What the HUD says the action does. Empty hides the prompt. |
| **Range** | How close, in metres, the player must be. |
| **Enabled** | Off, the player can neither see its prompt nor use it. |

`canInteract(by)` decides whether a particular player may use it now (a locked door answers false). Using it
dispatches `Interacted` at the node, so its parent, or a game manager listening with `@onEvent('Interacted')`, hears
it too.

The **Interactor** is a child of the player prefabs' Character:

| Attribute | What it does |
|---|---|
| **Mode** | `aim`: what is in the middle of the view (first person). `nearest`: the closest interactable in front of the character (third person). |
| **Range** | The farthest it looks, in metres. An interactable's own Range can be shorter. |
| **Action** | The input action that uses it: **Interact** (E, gamepad X), added to the project by the install. |
| **Prompt** | The HUD text the prompt is written to (the Interact Prompt's Text). |

## Health

`Health` keeps hit points and says when they change:

```ts
health.damage(10, attacker)   // Damaged at the Health node; Died when it reaches 0
health.heal(25)
```

Both events are dispatched at the Health node, so the character above it hears them with `@eventListener('Died')`
and the game with `@onEvent('Died')`. **Max** and **HP** are attributes; **Invulnerable** is how long, in seconds,
it ignores damage after a hit.

## See also

- [First Person](first-person.md), [Third Person](third-person.md), which use it
- [Events](../scripting/events.md), [Cookbook](../scripting/cookbook.md)
