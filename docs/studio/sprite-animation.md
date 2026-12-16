# Sprite animation

A **sprite animation** is how a 2D character moves: its **clips** (idle, run, jump, attack, hurt), each a run of
frames cut from one tileset, and the **state machine** that picks the clip from what the character is doing. Each is a
`.spriteanim` asset. An [Animated Sprite](tilemap-2d.md#clips) plays one: it keeps a copy, refreshed when the asset is
saved, and shows the animation's tileset.

**+ Add ▸ Sprite Animation** in the Assets panel makes one and opens it. On an Animated Sprite, the pencil in its
**Clips** section opens the one it plays, or makes one for it. A sprite whose clips are its own (made before sprite
animations were assets, or by a script) saves them to the library with the save button beside the picker; the other
sprites in the scene playing the same clips link the new asset too.

## The sprite animation tab

The bar across the top names the animation and picks the **tileset** its frames are tiles of; a sprite that links the
animation shows that tileset. ▶ plays or pauses the preview, and the restart button plays it from the start. Then:

- **Clips** — the clips, one at a time: the clip list on the left, the preview in the middle, the tileset on the
  right to pick frames from, and the clip's frames along time underneath.
- **States** — the state machine on a graph, with the preview beside it playing the machine as a sprite would.
- **Onion skin** — the frames either side of the one on screen, faint behind it, to check the motion between them.
- **Hitboxes** — the frame's hitboxes, drawn where they sit on it.
- **Pivot pick** — click the preview where the sprite stands: the selected frames' pivot, or the clip's when no frame
  is selected.

Every change is an undo step, and **Ctrl+S** (or **Save**) saves the animation into every sprite that plays it, in the
open scenes at once, in the templates that carry such a sprite, and in other scenes when they next open.

### Clips

The list on the left holds the clips: click one to edit it, double-click to rename it, drag to reorder. The buttons above
add a clip, duplicate the selected one and delete it (a set keeps at least one; the states that played a deleted clip
play the default one). The marked clip is the **default**: what plays when nothing picks another.

Pick tiles on the right (drag for a row of them; Ctrl adds, Shift toggles) and add them as frames: after the selected
frames, or at the end. Double-clicking the tileset adds them too. The swap button puts the picked tiles on the selected
frames instead, keeping their timing and events. The clip's frames are numbered on their tiles.

The strip underneath shows the frames along time, each as wide as it stays on screen. Click one to see it in the
preview (Ctrl adds it to the selection, Shift selects the run to it); drag one to move it; drag its right edge for how
long it shows, in whole frames of the clip's rate (Ctrl: any time). The ruler scrubs. With the strip focused:
**Delete** removes the selected frames, **Ctrl+D** duplicates them, **Ctrl+A** selects all, the arrows step through the
frames and **Alt+arrow** moves the selected ones. The wheel zooms the strip about the pointer, and a right-drag (or
Shift + wheel) pans it. A frame's corner shows its own time in milliseconds when it has one; dots mark its events, its
hitboxes and its own pivot.

#### Strip keys

While the strip has focus. **Help ▸ Keyboard Shortcuts** lists them while a sprite animation tab is open.

| Key | Does |
|---|---|
| **Delete** | Remove the selected frames |
| **Ctrl+D** | Duplicate the selected frames after the last of them |
| **Ctrl+A** | Select every frame |
| **←** / **→** | The frame before / after (**Shift**: add it to the selection) |
| **Alt+←** / **Alt+→** | Move the selected frames a place |
| **Esc** | Select nothing |
| **Wheel** | Zoom about the pointer |
| **Right-drag** | Pan along the clip (so do a sideways swipe and **Shift**+wheel) |
| **Ctrl+click** | Add a frame to the selection, or take it out (**Shift**+click: the run to it) |

### States

The machine's graph. A state plays a clip; the entry state is where the machine starts. Drag from one state's handle to
another's for a transition, double-click the canvas (or **+ State**) for a state, and right-click a state to make it
the entry. **Any state** stands for every state: its transitions are tried from whichever state is playing, after that
state's own. A line between two states stands for the transitions between them, either way, and says when they are
taken.

Click a state to play it in the preview; the state the machine is in lights up. The machine moves as the parameters in
Properties say: drag **speedX** past a run transition's threshold and the preview runs.

## Properties

### Sprite Animation

| Setting | Meaning |
|---|---|
| **Default clip** | What a sprite plays when nothing picks another clip: a set with no machine, or a script that stops picking. |

### Clip

The clip being edited.

| Setting | Meaning |
|---|---|
| **Name** | What states, scripts (`play('attack')`) and follow-ons call it. Renaming it renames it everywhere in the set. |
| **FPS** | Frames per second: how long a frame without its own time stays on screen. |
| **Loop** | **Loop**: round and round. **Once**: stop on the last frame. **Back and forth**: forwards, then backwards, and again. |
| **Then play** | For a clip that plays once: the clip after it (an attack's recovery into idle), unless the machine picks another. |
| **Speed** | Multiplies the clip's rate. |
| **Pivot** | Where the sprite stands while this clip plays, from the bottom-left of a frame; none: the sprite's own. |

### Frame

The selected frames; with several, a change applies to all of them.

| Setting | Meaning |
|---|---|
| **Duration** | How long it stays on screen, in milliseconds; none: one frame of the clip's rate. |
| **Events** | Names fired as the frame comes on screen: scripts hear `onAnimationEvent(event, clip)` on the sprite and its parent (a footstep, the moment a sword connects). |
| **Hitboxes** | 2D Triggers of the character, by name, switched on for this frame, each placed and sized for it (x, y, width, height in world units from the character, mirrored when it faces left). Every hitbox the set names is off on the frames that do not list it. |
| **Pivot** | This frame's own pivot, for a frame that moves the body off its feet (a lunge); none: the clip's, else the sprite's own. A playing pivot is only drawn: the sprite's own Pivot is what the scene saves. |

### State

The selected state.

| Setting | Meaning |
|---|---|
| **Name** | What transitions and scripts call it. |
| **Clip** | The clip it plays. |
| **Speed** | Multiplies its clip's rate while in this state. |
| **Entry** | The machine starts here. |

Under them, the state's ways out in the order they are tried: the first that holds is taken, so the arrows move one
earlier or later. With **Any state** selected, its own transitions, in order.

### Transition

The transitions of the selected line, each with its condition.

| Setting | Meaning |
|---|---|
| **Exit time** | Only once the clip has played this share of itself (a finished once-clip counts as all of it): an attack plays to its end before going back to idle. |
| **At** | The share of the clip, from 0 % to 100 %. |

The condition is an AND/OR tree over the parameters, as in the [3D animator](animation.md). A transition with neither a
condition nor an exit time is taken at once.

### Parameters

What the machine reads. An Animated Sprite inside a Character Body 2D gets the body's state every frame: `grounded`,
`velocityX`, `velocityY`, `speedX`, `onWall`, `facing`, `isJumping`, and the one-frame triggers `jumped`, `landed` and
`dashed`. The others are the application's own: a script sets one (`setParam('dashing', true)`) or fires a trigger
(`fireTrigger('attack')`). Here they drive the preview: drag a number, flip a switch, or fire a trigger. **+ Parameter**
adds one of the application's own, for the conditions to read.
