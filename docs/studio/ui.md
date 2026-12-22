# UI

UI elements are ordinary scene nodes with their own layout pass, so a HUD lives in the scene tree
and is edited with the same tools as everything else.

Switch to **UI mode** to lay them out.

## Canvases

Everything lives under a **UI root**. A root's first inspector section, **Canvas**, sets its space —
screen or world — and then a screen canvas's reference size and scaling, or a world one's follow
node, reference distance, scale limits, and whether it clamps to the screen or hides behind the
camera:

| Root | Entry | Behaviour |
|---|---|---|
| **Canvas** | Layout ▸ Canvas | Screen space. A HUD. Ignores the node transform entirely. |
| **World UI** | Layout ▸ World UI | World space. A panel over a machine or an enemy's head. Uses the node transform. |

| Field | Meaning |
|---|---|
| **Space** | **Screen**, drawn over the view, or **World**, a panel placed in the scene. |
| **Reference size** | The resolution the layout is authored at, width and height (default `1920 × 1080`). |
| **Scale mode** | How a screen canvas scales: see [Canvas scaling](#canvas-scaling). |
| **Match** | With **Scale with screen**: `0` scales by the width, `1` by the height, between blends the two. |
| **Follow** | A world canvas: the node it floats over. Empty: this node. |
| **Reference distance** | A world canvas: the camera distance at which it shows at its reference size. |
| **Min scale** / **Max scale** | A world canvas: the limits of its scale with distance. |
| **Clamp to screen** | A world canvas: keep it inside the screen's edges when what it follows is off screen. |
| **Hide behind camera** | A world canvas: hide it while what it follows is behind the camera. |
| **Billboard** | A world canvas: always face the camera. Off, it lies in its node's plane and turns with it. |
| **Hidden by the world** | A world canvas: drawn into the application's frame while it runs, so a wall or a character in front of it hides it (a nameplate behind a wall), rather than over everything. Its elements still take the pointer and the focus where they show. Needs a page that can draw its own elements: Studio's desktop app and a desktop application turn that on; in a browser that cannot, and with **Clamp to screen**, it draws over the frame as before. In the editor it is drawn over the view, to select and edit. |
| **Pivot** | A world canvas: the point of it that sits over what it follows, `0` to `1` across its width and height. `0.5, 1` stands it on the point. |
| **Reference DPR** | With **Constant physical**: the screen density (device pixels per CSS pixel) the layout is authored at. |
| **Wrap focus** | A screen canvas: the arrow keys and pad wrap round its menu, so Down from the last button comes back to the first. Off, the focus stops at the edge. Tab always wraps. |
| **Inside safe area** | A screen canvas: lay out inside the screen's safe area, clear of a phone's notch and home bar or a TV's overscan, rather than under them. The published application reads the safe area from the device; UI mode's device frame shows it for the screen chosen. |

A UI element added or dropped outside a root goes into the first screen **Canvas** of the scene or
template you are editing: never a World UI, a Canvas nested in other UI, or one inside a placed
template copy that is locked. If there is none, a new Canvas is made at the top of the document.

A Canvas can sit inside other UI. It then fills its parent and takes the outer Canvas's scaling; its
own scale mode applies only to a Canvas at the top.

### Canvas scaling

A screen canvas scales from a **reference resolution** (default `1920 × 1080`):

| Scale mode | Behaviour |
|---|---|
| **Constant pixel** | One UI unit is one pixel. Fixed-size UI. |
| **Scale with screen** | Scales from the reference resolution, blending width and height by **Match**. |
| **Constant physical** | Scales to a reference DPI, so a button stays the same physical size. |

*Scale with screen* is what you want for an application HUD. For now, test it by resizing the window: it
should scale, not drift.

### Screen stack

A screen Canvas can be opened as a **screen**, a menu over the application and over other menus, from a
script: `UI.screens.push(menu)`, closed with `UI.screens.pop()`. While it is open, the focus moves
inside the top screen by the UI map (see [Focus](#focus)), and the screen takes from the application what this
card says, giving each back when it closes. A hidden Canvas is shown while it is open. See
[UI (scripting) → Screens](../scripting/ui.md#screens).

| Field | Meaning |
|---|---|
| **Pauses application** | Pause the application while it is open, and resume when the last screen that paused it closes. An application paused already stays paused. |
| **Blocks application input** | Turn the application's input maps off while it is open, all but `UI`, and back on after. |
| **Frees cursor** | Free the mouse while it is open, and capture it again after if it was captured. |
| **Blocks below** | Take every click over it, so nothing under it (the HUD, the application) is clicked; the touch controls hide. |
| **Close on Cancel** | Close it on the UI map's **Cancel** (Escape, pad B), unless a script cancels the `ui:Cancel` event. |
| **Initial focus** | The element, by name, that takes the focus when it opens. Empty: the first one that can. |

## Anchors and rectangles

Layout is an **anchor pair plus two offsets**. The **Anchor & Rect**
section (on everything but a root) picks the anchors from a grid of presets — nine pins, the
horizontal and vertical stretches, and stretch both — then holds the offsets, the pivot, a rotation
and a scale. On a pinned axis the offsets read as position and size; on a stretched one, as insets
from each edge. The stored data is the same either way.

| Anchors | Behaviour |
|---|---|
| Both `[0, 0]` | Pinned to one corner, fixed size. |
| min `[0,0]`, max `[1,1]` | Stretches with the parent. |
| Both `[0.5, 0.5]` | Pinned to the centre, fixed size. With the pivot at `0.5, 0.5` too, **Pos X** and **Pos Y** `0` centre it. |
| min `[0,0]`, max `[1,0]` | Full width, fixed height — a top or bottom bar. |

| Field | Meaning |
|---|---|
| **Pos X** / **Pos Y** | On a pinned axis: where its pivot sits, from the anchor. With the pivot at its top left (`0, 0`, the default) that is its corner. |
| **Width** / **Height** | On a pinned axis: the size, which grows and shrinks about the pivot. |
| **Left** / **Right** | On a stretched horizontal axis: the insets from each edge. |
| **Top** / **Bottom** | On a stretched vertical axis: the insets from each edge. |
| **Anchor min** / **Anchor max** | The anchors as numbers, `0` to `1` of the parent's width and height: the grid of presets sets these. |
| **Pivot** | The point it is placed by on a pinned axis, and rotates and scales about, `0` to `1` across its width and height. |
| **Rotation** | Degrees, about the pivot. |
| **Scale** | Width and height multipliers, about the pivot. |
| **Sizing** | **Fixed**: the size set here. **Fit content**: on a pinned axis, the size of its text or label, measured as drawn. |

**Fit content** suits a label or a button whose text changes: its size follows the text as drawn, one frame
behind. A script sets it with `node.sizing = 'content'`.

> Screen-space UI **ignores `Node.position`, `rotation` and `scale`**. Dragging a screen element in
> the viewport writes offsets, not a transform. Only a world-space root uses the node transform.

## Editing in the viewport

UI mode draws the real UI over the canvas and lets you manipulate it directly. Other authoring modes
hide it by default, so a HUD does not cover the scene; **UI** in the viewport's eye menu shows it
there too. Play always draws it.

In UI mode:

- **Click selects** an element instead of activating it, so you can select a button without
  pressing it. **Ctrl**+click adds or removes one, **Shift**+click adds one. A Canvas is selected from the
  Scene panel; a click on empty space clears the selection.
- **Right-click** lists every element under the cursor, the topmost first: pick a label under a button,
  or a panel under both, by name.
- **Drag to move**, with **eight resize grips** on one element and a box round several, which moves them
  together. An element set to **Fit content** has no grips: its content gives its size. Hold **Alt** to snap an edge or a centre to the parent's edges and centre and to the
  siblings' (the guides it lands on are drawn), as Alt snaps every other handle in Studio.
- **Hold Alt** without dragging to **measure**: the gaps from the selected element to the one under the
  cursor, or to its parent, in reference pixels.
- The **arrow keys** nudge the selection one reference pixel, ten with **Shift**. **Ctrl+G** wraps the
  selection in a transparent **Panel** round it, each element staying where it is. **Ctrl+D** puts the
  copy a little down and right of the original.
- **H** hides the selection **in the editor only**, to get at what is behind it; the application still shows
  it, and the bar's **hidden** chip (or **Alt+H**) shows it again. An element whose **Lock in viewport**
  is on (or is under one) lets clicks through, as a locked node does in Scene mode.
- Everything is expressed as offset deltas, and a drag, a nudge or an align undoes in one step.
- The camera still moves over empty space, and nodes, templates and models dragged in land on the
  scene underneath.
- Inside a placed template copy the UI is read-only, as in Scene mode: edit it in the template, or
  turn on the copy's Editable Children.
- A selected element and its ancestors are **force-visible**, so you can edit something you have
  hidden.

### The UI mode bar

The bar at the bottom of the view, in UI mode:

| Control | What it does |
|---|---|
| **Screen** | The screen the UI is laid out for while you edit it: **Viewport** (the panel itself, as a window of that size), or a preset such as Full HD, a handheld, a phone or a tablet. With a screen chosen, the UI is drawn in a frame of that size, fitted in the view; **Ctrl+wheel** zooms about the cursor and the **middle button** pans. Kept with Studio's preferences. |
| **Safe area** | Draws what a phone's notch and home bar, or a TV's overscan, may cover. On screens that have one. |
| **Zoom** / **Fit** | The frame's zoom, and back to fitted. |
| **Language** | The language the UI is shown in while you edit it, and Play starts in: one of the project's (Options ▸ Project ▸ Text), or **Pseudo**, every text accented and a third longer, to see what a longer language would cut off. Kept with Studio's preferences. |
| **Preview** | The pointer as in the application: buttons light up and press under it, and a click selects nothing. No script runs. |
| **Align** / **Distribute** | With elements selected: line up their edges or centres (to the parent's, for one alone), or space three or more evenly. |

The **Element** card of a button (and of any element that can take the focus) has a **Preview state**:
show it hovered, pressed, focused or disabled in UI mode, to tune its colours. Nothing of it is saved.

### In a template

A template tab has a UI mode too: pick **UI** in its mode selector. Everything above applies to the
template's own UI, such as the HUD canvas under a Player template. A template whose root is a UI node
opens in UI mode.

A widget template, such as a panel or a button saved on its own, has no Canvas to lay out on. Its tab
shows it on a **preview Canvas** of the tab's own. That Canvas is not part of the template: it is not
in the Scene panel, a click on its empty area clears the selection, and Save Template never writes it.
Placed in a scene, the widget lays out under the Canvas it is dropped into.

## Element types

Each type has its own fields, shown first in its inspector under **Element**: a text's string and
font, an image's texture, a button's label, a widget's range and value. The types:

**Layout** — Canvas, World UI, Column, Row, Spacer, Grid, Scroll, List.

**Elements** — Panel, Text, Image, Button, Video.

**Widgets** — Progress, Slider, Toggle, Text Input, Key Capture.

Full properties: [Node types → UI](../reference/node-types.md#ui).

### Text

A line or a block of text.

| Field | Meaning |
|---|---|
| **Text** | What it says. |
| **Font size** | In UI units. |
| **Font family** | A CSS font family. Empty: the system sans-serif face, the same in Studio and in the published application. |
| **Weight** | The font weight, 100 (thin) to 900 (black); 400 is regular. |
| **Align** | **Left**, **Center** or **Right**. |
| **Vertical** | **Top**, **Middle** or **Bottom** of its rect. |
| **Wrap** | Break lines at its rect's width. A new line typed into **Text** (Enter) always starts a new line, wrapping or not; off, the text keeps its spaces as typed. |
| **Line height** | Times the font size. |
| **Letter spacing** | Extra space between letters, in ems. |
| **Text key** | A key of the project's strings (Options ▸ Project ▸ Text): the text shows that key's text in the player's language, and changes with it. **Text** is what shows when the strings have no such key. Empty: **Text** as written. |
| **Rich text** | The text takes tags: `<b>`, `<i>`, `<u>`, `<s>`, `<color=#ffcc00>` (or a theme token, `<color=$accent>`), `<size=24>` or `<size=150%>`, `<br>`, and `<action=Jump>`, the key or button bound to an input action, drawn as a key cap, which follows the device the player last used for it and any rebind. Anything else is shown as written. |
| **Overflow** | Text that does not fit its rect: **Visible** runs past it, **Clip** is cut at its edge, **Ellipsis** ends in `…`. |
| **Max lines** | The most lines it shows; with **Ellipsis**, the last ends in `…`. `0`: as many as fit. |
| **Shrink to fit** | The font gets smaller, down to **Min font size**, until the text fits its rect. |
| **Min font size** | How small **Shrink to fit** may go. |
| **Announce** | Assistive tech (a screen reader) reads it out whenever it changes: a score, a warning, a subtitle. |

The card warns when a Text is under 12 pixels on the screen it is laid out for, or too close in colour to the fill
behind it to read (under 4.5 to 1, or 3 to 1 for large text).

### Image

A texture drawn in its rectangle. A texture sampled **Nearest** (pixel art) is drawn crisp, pixel for pixel, as the
application's own sprites show it.

| Field | Meaning |
|---|---|
| **Texture** | The image it shows, from the Assets panel. A [Render Texture](assets.md#render-textures) shows what its camera sees. |
| **Fit** | How the image fills its rect: **Fill** stretches, **Contain** fits inside, **Cover** fills and crops, **Tile** repeats it at its own size. |
| **UV rect** | The part of the image it shows, `x`, `y`, `width`, `height` from `0` to `1`: one frame of a sheet. `0, 0, 1, 1` is all of it. |
| **Slice** | Nine-slice borders in the image's pixels, left, top, right, bottom: the corners keep their size and the edges and middle stretch (or repeat, with **Tile**), so one small frame image makes a panel of any size. All `0`: none. |

### Video

A video playing in its rectangle. The page shows it as a video element in the box, so the browser decodes and draws it
with the rest of the UI, and in a world panel laid flat it turns with the panel. A panel set to **Hidden by the world**
draws its elements into the frame as a picture, which a playing video cannot be part of yet: put a [Video
Screen](video.md#video-screens) in the world instead. Pick its video at the top of the card, or drop one from the
Assets panel; **Play** previews it while you build, as the application plays it on its own when it starts. It pauses
with the application unless its process mode keeps it running (a pause menu's background: **Always**). Scripts play,
pause and seek it like a Video node: see [Video](../scripting/video.md) in the scripting guide.

| Field | Meaning |
|---|---|
| **Video** | The video it plays, from the project's videos. |
| **Preview** | Plays it here, with its sound, and stops it. |
| **Fit** | How the picture fills its rect: **Contain** shows all of it, letterboxed; **Cover** fills it and crops; **Fill** stretches it. |
| **Play on start** | Start playing when the scene starts. |
| **Loop** | Start again at the end. |
| **Speed** | How fast it plays: `1` as recorded, `0.5` half speed. |
| **Captions** | Show the video's captions while it plays, when the player has captions on. |

#### Sound

How the video's sound is heard, through the mixer.

| Field | Meaning |
|---|---|
| **Muted** | Silent. |
| **Volume** | Its level in dB, before its bus. |
| **Bus** | The mixer bus its sound plays on: **UI** by default, so the UI's fader and ducking apply. |

### Button

A pressable label. Pressing it calls `onPress()` on its own script, then sends `ui:Pressed`, which a
script on any element above it can listen for.

| Field | Meaning |
|---|---|
| **Label** | Its text. |
| **Disabled** | Shown dimmed, and not pressed. |
| **Hover color** | Laid over its color while the pointer is over it. The default, white at low opacity, lightens any color. |
| **Pressed color** | Laid over its color while the pointer holds it down. The default, black at low opacity, darkens any color. |
| **Disabled color** | Its tint while disabled, in place of its color. |

### Column and Row

A stack: it lays its children out one after another, down or across.

| Field | Meaning |
|---|---|
| **Direction** | **Column** stacks its children down, **Row** across. |
| **Gap** | The space between children. |
| **Justify** | Where the children sit along the stack: **Start**, **Center**, **End**, **Space between** or **Space around**. |
| **Align** | Where each child sits across the stack: **Stretch** to fill, **Start**, **Center** or **End**. |
| **Reverse** | Lay the children out last first. |
| **Wrap** | Children that do not fit start a new line, as tall (or as wide) as its tallest child: tags, icons. |

Its children sit inside its border and padding. Each takes its own size (or its **Basis**) along the stack, then grows
into what is left by its **Grow** or gives some back by its **Shrink**, within its **Min size** and **Max size**, with
its **Margin** round it; see [Layout](#layout). With **Sizing: Fit content** the stack fits them: a menu as tall as its
buttons.

### Spacer

Empty space in a stack, taking a share of what is left over.

| Field | Meaning |
|---|---|
| **Flex** | Its share of the stack's free space. |

### Grid

A uniform grid: its children in cells of one size, row by row. An inventory, a level select.

| Field | Meaning |
|---|---|
| **Columns** | Cells across. `0`: as many as its width takes. |
| **Cell size** | Each cell's width and height. A child fills its cell. |
| **Spacing** | The space between cells, across and down. |

With **Sizing: Fit content** it is as tall as its rows.

### Scroll

A view of more than fits: its children are laid out on a content area as tall (or wide) as they reach, and it shows
the part scrolled to, clipping the rest, which takes no clicks either. The mouse wheel scrolls it in the application, and the
focus moving onto an element out of view scrolls it in. A script scrolls it with `scroll`, `scrollBy` and
`scrollIntoView`.

| Field | Meaning |
|---|---|
| **Scroll down** | It scrolls up and down (the default). |
| **Scroll across** | It scrolls left and right. |

Put a Column with **Sizing: Fit content** in it for a list.

### List

A list of entries a script fills from its data (`list.setItems(items, bind)`), each entry a copy of a template: an
inventory, a save slot list, a shop. It scrolls as a Scroll does; the entries are focusable, so the arrow keys and pad
walk them, and the one holding the focus is the list's selected item (`ui:Selected`). Entries are made only while the
application runs, and are never saved.

| Field | Meaning |
|---|---|
| **Item template** | The template each entry is a copy of, by name. |
| **Direction** | **Column** lists down, **Row** across. |
| **Gap** | The space between entries. |
| **Scroll down** / **Scroll across** | As a Scroll. |

### Progress

A bar filled from its minimum to its maximum.

| Field | Meaning |
|---|---|
| **Min** / **Max** | The range of its value. |
| **Value** | How full it is, in that range. |
| **Fill color** | The fill's tint. |
| **Direction** | Which way it fills: **Left to right**, **Right to left**, **Bottom to top** or **Top to bottom**. |
| **Smoothing** | Seconds the shown fill takes to catch up with the value. `0` snaps. |

### Slider

A handle dragged along a track. Moving it calls `onValueChanged(value)` on its own script, then sends
`ui:ValueChanged`.

| Field | Meaning |
|---|---|
| **Min** / **Max** | The range of its value. |
| **Step** | The increment it moves in. `0`: any value. |
| **Value** | Where the handle is, in that range. |
| **Vertical** | Slide up and down, not across. |
| **Fill color** | The filled part's tint. |
| **Handle color** | The handle's tint. |

### Toggle

A switch with a label: a check box at its left, then its text. The box is empty, outlined in the label's colour, while
it is off, and filled with a check mark in the on colour while it is on.

| Field | Meaning |
|---|---|
| **Label** | Its text. |
| **Checked** | Whether it is on. |
| **On color** / **Off color** | Its tint when on and when off; the on colour is also its check mark's. |

### Text Input

A field the player types into.

| Field | Meaning |
|---|---|
| **Value** | The text in it. |
| **Placeholder** | Shown while it is empty. |
| **Max length** | The most characters it takes. `0`: no limit. |
| **Font size** | In UI units. |
| **Password** | Show dots for what is typed. |
| **Read only** | Shown, not edited. |

### Key Capture

A controls menu's "press a key" row. It shows the key or button bound to an input action; clicked, or with Submit
while it holds the focus, it waits for the next key or button the player presses and binds it in its place, then
sends `ui:Rebound`. **Escape** or the focus moving on stops the wait. The new binding lasts for the play session; a
application keeps it by saving `Input.map` (see [Input](../scripting/input.md#rebinding)).

| Field | Meaning |
|---|---|
| **Action** | The input action it rebinds, as `Jump` or `Gameplay/Jump`. |
| **Part** | For an action with parts (a Move's **Up**, **Left**...), the part it rebinds. **Whole**: an action without parts. |
| **Device** | **Keyboard** (keys and mouse buttons) or **Gamepad**: the binding it shows and replaces. |
| **Slot** | Which of the action's bindings for that device: `0` the first, `1` the alternative. One that is not there yet is added. |
| **Prompt** | What it shows while waiting. A key of the project's strings shows that key's text. |
| **Font size** | In UI units. |

A **Button**'s or **Toggle**'s label, and a **Text Input**'s placeholder, that is a key of the project's strings shows
that key's text in the player's language.

### Containers

A **Column** or **Row** lays its children out with a gap, a justify and an align; a **Spacer** with
a flex weight pushes things apart. A stack decides where each child sits, so dragging a child of one
moves nothing; only its size counts. A stack lays out on one line, and only spacers grow.

## Appearance

Every UI node has a colour (its tint, with alpha), opacity, z-order, whether it is interactive,
clipping of its children, corner radius, a border width and colour, padding, a gradient and a drop shadow.

**Style** points the element at a style of the project's UI theme (Options ▸ Project ▸ UI theme): every
value the style sets shows unless the element sets it itself. Setting one here keeps it over the style,
and the row shows a dot; click the dot to take the style's again, or the number beside **Style** to take
the style's for all of them. **Extract** makes a new style of how the element looks now, and points it
there: style one button, extract, and point the others at it.

| Field | Meaning |
|---|---|
| **Color** | Its fill, with alpha: a panel's background, a text's colour. On an image only the alpha counts. Column, Row and Spacer start with none. |
| **Opacity** | How much of it, and of its children, shows. |
| **Z order** | Sorts it among its siblings: higher draws on top. |
| **Interactive** | Takes the pointer in the application: presses, drags and hovers (a button draws its hover color). Off, the pointer goes through it. |
| **Clip children** | Cut its children off at its rect. |
| **Corner radius** | Rounds its corners, in UI units. |
| **Border width** | Its outline's thickness. `0`: none. |
| **Border color** | Its outline's colour, with alpha. |
| **Corner top left** / **Corner top right** / **Corner bottom right** / **Corner bottom left** | Each corner's radius; any above `0` replaces **Corner radius** for all four. |
| **Gradient color** | A second colour its fill fades into. Transparent (the default): a flat fill. |
| **Gradient angle** | Which way it fades, in degrees: `180` top to bottom, `90` left to right. |
| **Shadow color** | A drop shadow's colour; a Text's is its letters' shadow. Transparent (the default): none. |
| **Shadow offset** | How far the shadow falls, across and down. |
| **Shadow blur** | How soft it is. |
| **Shadow spread** | How much bigger than the element it is (not on a Text). |
| **Pad left** / **Pad top** / **Pad right** / **Pad bottom** | The space kept inside each edge: a stack's children, and the element's own text or label, sit inside it. Other children are still placed from its edges. |

> **Tints are sRGB `0..1` RGBA**, not linear. `[1, 0, 0, 1]` is red at full alpha.

Z-order sorts siblings; the tree provides the rest of the ordering.

### Layout

Shown on an element a Column, Row or Grid lays out. How it sits in the flow:

| Field | Meaning |
|---|---|
| **Ignore layout** | Placed by its own anchors and offsets inside the container, out of the flow: a badge over a list. |
| **Grow** | Its share of the free space along a Column or Row. `0`: it keeps its size. |
| **Shrink** | Its share of an overflow, weighted by its size. `0` (the default): it never shrinks, and what does not fit shows past the end. |
| **Basis** | Its size along the stack before growing or shrinking. `-1`: its own width or height. |
| **Min size** / **Max size** | The smallest and largest it lays out at, width and height. `0`: no limit. |
| **Align self** | Where it sits across the stack: **Auto** follows the stack's **Align**. |
| **Margin left** / **Margin top** / **Margin right** / **Margin bottom** | Space kept round it in the stack. |

### Focus

The element the arrow keys, a pad's stick and Tab move between in a menu, which **Submit** (Enter,
pad A) acts on. Nothing holds the focus until a script gives it, with `focus()` on an element: from
then on the UI map's **Navigate**, **Submit** and **Cancel** drive that menu, paused or not. A menu
that never focuses anything works as before. See
[UI (scripting) → Focus and navigation](../scripting/ui.md#focus-and-navigation).

| Field | Meaning |
|---|---|
| **Focusable** | **Auto**: a button, slider, toggle or text input that is interactive (and a button not disabled) can take the focus. **Always**: this element can, whatever it is, like a panel standing for an inventory slot. **Never**: it is skipped. |
| **Up** / **Down** / **Left** / **Right** | The element, by name, that direction moves the focus to. Empty: the nearest element that way on screen. |
| **Next** / **Previous** | The element, by name, that Tab and Shift+Tab move to. Empty: the next or previous one in the tree. |

The focused element shows a ring; a focused button also shows its **Hover color**. Submit presses a
button, flips a toggle and puts the keyboard in a text input (Enter commits it, Escape leaves it). Left
and right move a focused slider's value (up and down for an upright one) instead of the focus.

## Widgets and scripts

A widget used by the player sends an event that bubbles up the tree: `ui:Pressed` from a button,
`ui:ValueChanged` from a slider, toggle or text input, `ui:Submitted` from a text input. A script on
the menu's root hears every widget under it, with `@eventListener('ui:Pressed', { where: { name:
'Resume' } })`; see [UI (scripting) → Widget events](../scripting/ui.md#widget-events).

A widget's own script can override its handler instead: `onPress()` on a button, `onValueChanged(value)`
on a slider, toggle and text input, `onSubmit(value)` on a text input. It runs before the event.

```ts
import { UIButtonNode, App } from 'cleo'

export default class PlayButtonNode extends UIButtonNode {
  public targetScene: string = 'Level 1'
  onPress() { App.loadScene(this.targetScene) }
}
```

> A script assigning `value` **does not** fire `onValueChanged` or send an event — only user input
> does. That is what stops a script mirroring a value into a widget from re-entering itself.

The example games give each menu or HUD root one script that finds its widgets and wires them; see
[UI (scripting)](../scripting/ui.md).

## Touch controls

The **virtual controls** editor lets you drag on-screen sticks and buttons over a 16:9 preview,
using the same layout maths the runtime uses. Two ship by default: a movement stick and a jump
button.

They are previewed in Options ▸ Project ▸ Input, live in Play, and drawn only on a phone or tablet, once
the application reads an action one of them drives. There is no separate "is touch enabled" switch to keep in sync.

Bind them like any other input source; see [Input](input.md).

## Visibility

UI is the **only** node family that persists `visible`, so hiding a panel in Studio stays hidden
at runtime. That makes "author the pause menu in place, hide it, spawn it on demand" work as you
would hope. Each element keeps its own visibility: a tooltip hidden inside a menu stays hidden when the menu is shown.
A menu saved before that, when hiding it hid everything in it, loads with what is in it visible again, so it shows
whole when it is shown, as it always did.

## Pause menus

Open a pause menu as a screen with **Pauses application** on: `UI.screens.push(menu)` pauses the application,
turns its input off, frees the cursor and runs the menu's script while paused (`processMode =
'always'`), and `UI.screens.pop()` gives all of it back. The menu's buttons are then played with the
keys and a pad as well as the mouse. Opening a menu by hand still works: give its script
`processMode = 'always'` and open it with `Input.releaseMouse()`. See
[UI (scripting)](../scripting/ui.md#menus-and-pausing).

## See also

[UI (scripting)](../scripting/ui.md) · [Input](input.md) · [Node types → UI](../reference/node-types.md#ui)
