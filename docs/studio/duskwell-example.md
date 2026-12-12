# Duskwell (the 2D action-platformer example)

A small 2D action platformer, and the example the 2D tools are built against: one tilemap world split into rooms,
a warrior with a three-hit sword combo, bats, checkpoints, diamonds, and a dash relic that opens the way on.
Open it from the example gallery (**Duskwell**) and press Play.

It is edited in desktop Studio, as the project folder `examples/duskwell`
([examples/README.md](../../examples/README.md)); its scripts are the `Dusk*.ts` files under its `Assets/`.

## Playing

| Action | Keyboard | Gamepad | Touch screen |
|---|---|---|---|
| Move | A / D or the arrows | left stick or d-pad | the stick, bottom left |
| Jump (hold for higher) | Space or K | A | Jump |
| Attack (again during a swing, or just after it, for the next of three) | J or left mouse | X | Attack |
| Dash (once found) | Left Shift or L | RB or B | Dash |
| Pause menu | Escape | Start | Pause, top right |
| Drop through a platform | Down + Jump | Down + A | stick pulled down + Jump |

On a phone or tablet a stick and three buttons are drawn over the game (Options ▸ Project ▸ Input ▸ On-screen
controls), and only there. The stick reads Down only when it is pulled down on purpose, so a thumb that drifts low
while running still jumps. The title screen and the pickups' messages show the buttons of whatever you play with,
as key caps. The **pause menu** has Resume, the language (English or Español: every word of the game changes at
once), the text size, Reduce motion, and Jump, Attack and Dash, each rebound by pressing its key and then the new
one.

You wake in **The Approach**, outside the ruins at dusk, with the hills and woods of the backdrop in full view and a
few broken columns on the way. Walk east through the door in the ruins' wall into **The Gate**: a step to hop, stone
platforms you can jump up through and stand on, and four diamonds. The lamp by the east door is a **checkpoint**: walk past it to light it, and you come back there,
whole, when you die. Every lamp also **saves the game**: next time, a title screen offers **Continue** (back
at that lamp, with the diamonds and moves you had and the pickups you took gone) or **New game**. **The Long Hall** beyond has a Ruin Guard, two bats, a staircase of platforms up a
pillar, more diamonds, a second lamp, and a pit six cells wide that a running jump does not clear. The
glowing relic before the pit is the **dash**: jump, then dash in the air, to cross.

The **Ruin Guard** walks the hall floor, looking the way it walks. Once it sees you it chases: up the plank
and onto the pillar by jumping, down again by dropping, wherever you go. Close and level, it swings its
sword. Lose it and it searches where it last saw you, gives up after a few seconds, and walks back to its
watch. Its blade costs a heart; three sword hits kill it, and it drops two diamonds.

A bat hangs asleep until it sees you, then wakes and flies at you, round the pillar rather than through it,
and swoops when close. Its bite costs one of your five hearts and knocks you back, with a moment of
invulnerability after; three sword hits kill it, and it drops a diamond. Lose it and it flies home to roost.
Falling into the pit costs your whole health.

## How it is made

Everything in it is made with Studio's own tools, and nothing is typed into a node or a script that an editor
makes: the player, the enemies, the props and the torches are **templates** placed in the scene (open one from
Assets to change every copy); the animations are **Sprite Animation** assets and **tileset tile animations**; and
every number, word and node a script needs is a field in the inspector. Everything in the scene is an ordinary node
you can select and change:

- **Map** — one tilemap, 16 pixels a cell, cells sized one world unit. Its tileset marks the rock tiles
  **solid** and the stone slabs **one-way**; its **3D colliders** are off and its **sprite order** is
  **side view**. Three layers: **Ground** (the rock, the floors and the slabs, the entity layer the characters
  join), and behind it **Back Wall** (the brick wall inside the ruins, with window bays the sky shows through) and
  **Wall Detail** (arched window frames, and the columns and wall stub outside). All three are painted with
  Tilemap mode's Rect, Brush and Pick tools. See [Tilemaps and 2D](tilemap-2d.md).
- **Rooms** — three **Room** nodes over the map, drawn with Tilemap mode's Room tool: The Approach (zone
  Outskirts), The Gate and The Long Hall (zone Ruins). The camera keeps its view inside the room the player is in
  and slides across when the player walks through a door.
- **Camera** — a **Camera 2D** following `Player`, showing at least 480 × 270 art pixels, pixel-perfect,
  with a dead zone, look-ahead and a shake the player's script asks for on a hit.
- **Backdrop** — five **Parallax Layers**, from a sky that stays on screen to near woods that move with most
  of the camera's travel.
- **Player** — a placed copy of the **Player** template (Characters/Warrior): a **Character Body 2D** the engine
  walks and jumps, driven by its last child, a **Player Controller** reading Move and Jump, as a 3D Character is.
  Its **Sprite** plays the **Warrior** sprite animation (idle, run, jump, fall, three attacks, hurt, death), whose
  state machine picks the movement clips from the body on its own; its **Sword** is a Trigger the attack frames switch on and size. The `DuskPlayer`
  script is the game's own moves: the double jump, the dash, the wall slide and wall jump (each off until its
  pickup), the jump cut, and the combo, health, the hit, death and the respawn.
- **Enemies** — placed copies of the **Ruin Guard** and **Bat** templates: Character Bodies 2D, each driven by
  its last child, an **AI Controller** that runs an AI Brain asset (open them in the AI tab) and sees only the
  player's layer (its **perception layers**), and each with its own sprite animation asset:
  - The **Ruin Guard** walks, on its **Guard Brain**: Patrol (the route **Hall Watch**), Chase (`path` to the
    player), Attack, Hurt, Search (`investigate`), Return (`path` home) and Dead. `DuskGuard` swings — the
    attack clip's frames switch its **Blade** Trigger on — staggers, dies, and publishes the facts the
    brain reads: `attackReady`, `isAttacking`, `isHurt`, `isDead`, `targetDead`, `distanceFromHome`.
  - Each **bat** flies and passes through one-way platforms (the template's **Movement**, **One-way platforms**
    and **Flip sprites**), on its **Bat Brain**: Sleep, Wake, Chase, Swoop, Hurt, Roost and Dead. Its **Bat**
    animation's fly clip bobs it on the wingbeat (each frame's pivot). `DuskBat` wakes it, owns the swoop's motion (`onMove2D`), and publishes
    `isAwake`, `swoopReady`, `isSwooping`, `isHurt`, `isDead`, `distanceFromHome`. Its **Bite** is a
    Trigger the player's script reads `contactDamage` from. The bat's frames are drawn facing left, so the template's
    DuskBat field **Art faces left** is on: it is mirrored when it flies right, and it keeps facing the player while it
    backs off for a swoop or reels from a hit.
- **Navigation** — two **Nav Meshes** in **2D** space over the whole map, baked from it: **Walker Nav**, a
  platform graph for the guard's body (its walks, the jumps up the plank and pillar, the drops and the
  drop-throughs), which also holds the guard's route; and **Flier Nav**, an air grid for a bat's. Each
  controller plans on the one that matches its body's movement, with no wiring. Change the map and bake
  again. See [Navigation in 2D](../scripting/ai.md#navigation-in-2d).
- **Pickups** and **Checkpoints** — copies of the **Diamond** template (the **Dash Relic** is its variant: bigger,
  pink, `kind` dash) and the **Checkpoint** template, Triggers with `DuskPickup` (its `kind`: `diamond`, `heart`,
  `dash`, `doubleJump` or `wallJump`) and `DuskCheckpoint`. A diamond's **Diamond** animation turns it and bobs it;
  a lamp plays its tile's animation from the **Lamp** tileset. The pickups are **Saved** nodes, so one taken before a save
  stays gone; a checkpoint saves to the `auto` slot, and its `_lit` is a `@save` field. The player's diamonds,
  moves and respawn point are `@save` fields of `DuskPlayer`. See [Saving and loading](../scripting/save-game.md).
- **HUD** — a UI root inside the safe area: a **Status** Column at the top left, with **Health** (a
  [List](ui.md#list) of **Health Pip** template copies, lit or spent) and **Diamonds** (a Row of the diamond's first
  frame, an Image with a **UV rect**, and a count), then a **Notice** line and, on a touch screen only, a **Pause**
  button. `DuskHud` is the only script that writes them, and it reads no other node: it hears the game's events.
  `DuskPlayer` sends `dusk:PlayerReady` as it starts, `dusk:HealthChanged` and `dusk:DiamondsChanged` from its
  `@observable` fields, and `dusk:Collected` from `collect` (an `@eventDispatch` method); `DuskCheckpoint` sends
  `dusk:CheckpointLit`. The count is the key `hud.diamonds` with the count as its `textParams`, so "1 diamond" and "3
  diamantes" follow the language; a message is a key whose text names its button with `<action=Dash>`, drawn as the
  key, the pad's button or the on-screen button the player plays with. It fades messages in and out with `animate`.
- **Title** — a UI root, hidden, that `DuskTitle` opens as a [screen](../scripting/ui.md#screens) pausing the game
  when there is a save to continue: a Card holding a Column of the heading, **Continue**, **New Game** and a hint of
  key caps. Its buttons are heard with `@eventListener('ui:Pressed')`, and Jump and Dash pick them too (`@onAction`,
  heard while paused because a screen's script runs then).
- **Pause Menu** — made from Studio's **Menu Screen** preset: a screen that pauses the game, frees the cursor and
  closes on Cancel. `DuskPause` opens it on the UI map's Pause and fills its **Languages** List with a **Language
  Option** template copy per language; the text size slider is `UI.textScale`, the toggle `UI.reducedMotion`, and
  each control row is a [Key Capture](ui.md#key-capture).

The scripts find their own children with `@child`; the nodes they meet elsewhere (the player, the camera, the
player's weapon) are `NodeName` fields picked in the inspector ([Field types](../scripting/attribute-types.md)).
They hear touches with `@onEnter` and read Dash and Attack with `@onAction`: see
[Decorators](../scripting/decorators.md). Their timings and shakes are inspector fields too. Every word on screen is the
project's strings (Options ▸ Project ▸ Text, in English and Spanish), and every colour and size of its UI a style of the
project's UI theme (Options ▸ Project ▸ UI theme): **Card**, **Heading**, **Button** (with its hover, pressed and
focused looks), **HUD Text**, **Pip** and the rest.

The 2D scene draws through the flat 2D frame: no 3D passes, a fixed exposure, bloom only from the torches and
diamonds the tilesets' **overdrive** pushes past white.

The rooms are lit by [2D lighting](tilemap-2d.md#2d-lighting). The map's layers are **Lit**, under a dusky violet
**Ambient** (Renderer ▸ 2D Scenes), so stone away from a flame sinks into the dusk, and the brick back wall shows
each torch's pool of light behind the characters. Each torch carries
its own Point Light as a child, named **Light** (1000 lm, range 10, Height 2), which warms the floors and ledges
around it and moves with its torch. The seven torches are copies of the **Torch** template (Props/Torch): change
the light or the flame there and every torch follows. The flame is the Torch tileset's tile animation. The sky and woods behind (the Backdrop's parallax layers), the characters
and the pickups are not lit: they draw as painted.
