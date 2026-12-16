# Surfaces

A **surface** is what something is made of, as far as sound goes: the footstep a character makes on it and the knock
something makes hitting it. Wood, stone, grass, metal, water. Each is a `.surface` asset; colliders, the surfaces of a
landscape material and water say which one they are, and the project names a default for everything else.

Footsteps then follow the ground on their own: a [Footsteps node](#footsteps-node) under a character plays the
footstep of whatever it stands on at each step of its animation, and a moving collider plays the impact sound of what
it strikes, as loud as it struck.

## The surface tab

**+ Add ▸ Surface** in the Assets panel makes one and opens it. The tab shows the surface's two sounds as pads: click
one to hear a step or a hit, at the **Speed** under them. The curves below are what that speed means: a step
as loud as the walker's pace (dashed, as a Footsteps node hears it by default), a hit as loud as it struck. Its settings
are in Properties; every change is an undo step, and **Ctrl+S** saves it.

| Setting | Meaning |
|---|---|
| **Speed** | m/s: how fast the walker goes, or how hard the hit is, when you click a pad. Drag the line on the curves, too. |

### Surface

| Setting | Meaning |
|---|---|
| **Name** | What it is called everywhere it is picked. |
| **Colour** | Its swatch in the tab. |
| **Default** | The project's default surface: what plays wherever nothing else says what the ground or a thing is made of. One per project (also in **Options ▸ Project ▸ Audio**). |

### Footsteps

The sound a step on it makes. The ▶ in the header plays one at the audition pace.

| Setting | Meaning |
|---|---|
| **Sample** | The sound sample it plays. None: steps on it are silent. |
| **Plays** | For a sample with [slices](audio.md#slices): the **Whole** sample, **One slice**, or a **Random** slice each time, never the one before — every step from one recording of a walk. |
| **Slice** | The slice it plays, with **Plays** on **One slice**. |
| **Volume** | dB on top of the sample's own. |
| **Pitch ±** | Each play's pitch moves by a random amount up to this many semitones, either way. |
| **Volume ±** | Each play is quieter by a random share up to this. |

### Impacts

The sound something hitting it makes, with the same rows as Footsteps, and:

| Setting | Meaning |
|---|---|
| **Min speed** | m/s: a hit slower than this makes no sound — a crate settling is silent. |
| **Full speed** | m/s: a hit this fast or faster is at its full level. Between the two the level rises steeply at first, so a gentle tap is still clearly a tap. Drag either on the curve. |

## What is made of what

| Where | Setting |
|---|---|
| A **Collider** | **Surface**, in its card: the crate, the deck, the metal door. **Impact sounds** (on by default) has a moving collider play an impact when it strikes something. Applying a **Surface** friction preset (Wood, Metal, Stone…) picks a sound surface of the same name too, when the project has one. |
| A **landscape material** | **Sound surface** on the Ground and on each slot: grass on the ground, stone on the rock slot, gravel on the road. A paint layer's material counts by its Ground. See [Landscape materials](terrain.md#landscape-materials). |
| A **Water** node | **Sound surface**, under Ripples and splashes: a step more than 3 cm deep sounds like the water, whatever its bed is made of. |
| The **project** | **Options ▸ Project ▸ Audio ▸ Default surface**: everything else. |

A step or a hit asks in that order: water deep enough, then the collider struck (the node hit, or the nearest collider
above it), then — when what was struck is the landscape — the landscape surface that dominates there, then the
default. Something struck that names no surface plays the default, not the ground beneath it.

## Footsteps node

**Audio ▸ Footsteps** adds one. Put it under a character, at its feet: it listens for the character's `footstep` clip
markers (on any clip its animator plays; see [Clip events](animation.md)) and at each one looks down for the ground,
then plays that surface's footstep where the foot is — as loud as the character moves, quiet at a crawl and full at a
run. The card draws that curve, with **Full at** to drag, and a ▶ to hear a step on the surface under it now; while
the application plays, its header names the surface the last step was on.

| Setting | Meaning |
|---|---|
| **Enabled** | Off: it hears the markers but plays nothing. |
| **Marker** | The clip marker that is a step: `footstep` by default; `channel:name` for an event on another channel. |
| **Fallback** | The surface for ground that names none, before the project's default (a character in boots on unmarked ground). |
| **Volume** | Every step's level, on top of the pace's. |
| **At rest** | How loud a step is at a standstill, against a step at **Full at**. |
| **Full at** | m/s at which steps are at their full level. |
| **Reach** | Metres below the node it looks for the ground. |

A script can step it by hand (`footsteps.step()`) or play a step under any node without one
(`Surfaces.footstep(this)`); see [Audio scripting](../scripting/audio.md#surfaces).

## Impacts

A moving collider with **Impact sounds** on plays an impact when it first touches something: the surface of whichever
of the two was moving faster (a crate dropped on the floor knocks like wood), else of what it hit (a ball thrown at a
metal door clangs), else the default. How hard is worked out from how fast the two were closing just before they
touched. So that a crate settling or a pile collapsing does not rattle like a drum roll, a body sounds at most once
every 80 ms, and no more than six impacts sound in a frame. Only once some surface has an impact sound does anything
listen for contacts: a project with none pays nothing.

## Publishing

Every surface ships with the application (`config.audio.surfaces`), with the samples its footsteps and impacts play, and the
project's default. A surface is looked up by id while the application runs, so nothing embeds a copy: an edit is heard at
the next Play.

## See also

- [Audio](audio.md) — samples, Sound nodes, the mixer.
- [Physics](physics.md) — colliders and their friction presets.
- [Landscape](terrain.md#landscape-materials) — the surfaces of a landscape material.
