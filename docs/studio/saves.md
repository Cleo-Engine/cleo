# Saves

The Saves panel lists the saves a project's application wrote while it played in Studio, newest first.
It is the tab after **Scene Elements** (**UI Elements** in UI mode), above the Scene tree, and shows where those
palettes do: modes without them, such as an asset's tab or a script, leave it out. Play in Studio and Play in window
save to the same place, the project's **Play saves**, and the list keeps up as the application saves.

How an application saves is in [Saving and loading](../scripting/save-game.md). Which nodes take part is set on
each node's Save card (see [Node inspector](node-inspector.md#common-sections)).

## The list

| Column | What it shows |
|---|---|
| **Slot** | The slot the application saved into (`SaveGame.save('auto')` saves into `auto`). |
| **Label** | The caption the application gave the save, or the scene's name. |
| **Scene** | The scene it was saved in, which is the one a load starts in. |
| **Saved** | When it was written. |
| **Play time** | The play time it carries, counting what the save it was loaded from had. |
| **Size** | How large the stored save is. |

Select a save to see its whole document beside the list (under it while the panel is narrow, as it is on the left
rail): the globals, and the state of every node it keeps, scene by scene.

## Actions

The strip above the list, from the left:

- **Play from this save** — start the application from the selected save: its globals and scene memory, in
  the scene it was saved in. In Studio or in a window, as the Play button's target says. Double-click
  a save does the same. Not while an application is running.
- **Export this save as a .cleosave file** — download the selected save, to keep it, attach it to a bug
  report, or try it in another project.
- **Import a .cleosave file** — add a save file to this project's Play saves. A save of the same slot is
  never overwritten: the import takes the next free name (`auto-2`).
- **Delete this save** — remove the selected save.
- **Delete all Play saves** — remove every save in this project's Play saves.

> Play saves belong to Studio on this machine. A published application keeps its own saves (see
> [Publishing](publishing.md#saves)); nothing here touches them, and they do not show here.

## See also

[Saving and loading](../scripting/save-game.md) · [Publishing](publishing.md#saves) ·
[Interface](interface.md#every-panel)
