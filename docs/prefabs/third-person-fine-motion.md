# Third Person Fine Motion

[Third Person](third-person.md) on [motion matching](../studio/motion-matching.md): instead of a state for each gait,
the mannequin plays whichever moment of about forty minutes of captured walking, jogging, starting, stopping, turning
and crouching best fits its pose and the path you steer it along, chosen again several times a second. It leans into
turns, plants a foot to stop, and steps out of a stand the way the performer did. Drag **Third Person Fine Motion**
from the [Prefabs](../studio/prefabs.md) tab onto the floor of a level that has colliders. A Player Spawn appears
where you dropped it; press **Play** and click the view to take the mouse.

It builds on [Third Person](third-person.md), which comes with it (and with it [Gameplay Core](gameplay-core.md)).
Its files are in `/Prefabs/Third Person Fine Motion`.

Its own files are under CC0. Its clips are motion capture under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): free for any use, commercial too, as long as the people who
recorded it are credited. A published game does that for you: it lists them in its credits (see
[Credits](../studio/publishing.md#credits)), and the prefab's details name them before you install it.

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Move** | W A S D | Left stick | Walk, relative to the camera. A light push on the stick walks slower. |
| **Look** | Mouse (click the view first) | Right stick | Orbit the camera |
| **Sprint** | Shift | Left stick press | Jog while held |
| **Jump** | Space | A | Jump |
| **Crouch** | C | B | Crouch while held |
| **Interact** | E | X | Use what the HUD names |

## The player

**TPFM Player** is a variant of Third Person's TP Player: the same Collider, Camera Rig, Interactor, HUD and
Controller, with

- **Mannequin** running the **Fine Motion Animator**, and
- the **Character** tuned to the captures: it walks at 0.8 m/s, jogs at 1.7 (Sprint), crouches at 0.6, reaches its
  speed at 5 m/s² and turns at up to 360° a second.

An update of Third Person reaches it, since it is a variant.

The speeds are the captures' own: a motion-matched character looks best moving the way some of its captures do.
Faster than the fastest of them (about 1.8 m/s), or snappier than a person can start and turn, and the feet slide
while the clips try to keep up.

## The animator

**Fine Motion Animator** has two motion-matching states, **Stand** and **Crouch**, and Third Person's **Jump**,
**Fall** and **Land** clips:

| State | Plays |
|---|---|
| **Stand** | The **Fine Motion** database's frames tagged `neutral` or `startstop` |
| **Crouch** | Its frames tagged `crouched` |
| **Jump**, **Fall**, **Land** | Third Person's jump clips, as in Third Person |

Crouching moves between Stand and Crouch; leaving the ground, to Jump or Fall. Each motion state moves the
Character by its controls (**Moves Character**) and asks the Character where its controls are taking it
over the next second, which is what the search matches.

## The motion database

**Fine Motion** (`Fine Motion.motiondb`) holds 24 captures in `Motion Capture`: three ways of moving (`neutral`, a
steady walk and jog; `startstop`, the same broken by starts and stops; `crouched`) times eight takes each (walking
and jogging forward, backward and sideways, standing, and turning on the spot). Each is mirrored, so a turn
captured to the left is also one to the right: about 157,000 frames to search. Open it with a double-click to see
the clips, the tags and the matching settings, and to **Drive** the mannequin with the keys and watch what it picks
(see [Motion matching](../studio/motion-matching.md)).

The game reads the database as the character starts: about two seconds when the game starts, once. A search then
takes under a millisecond.

## Making it your own

- **Your own character**: as for [Third Person](third-person.md#your-own-character). The clips are retargeted to
  your skeleton; set the character's **Animator** to **Fine Motion Animator**.
- **Fewer styles**: take a tag off a state's **Tags**, or remove clips from the database, and it searches less.
- **Your own captures**: import them (BVH or FBX), add them to the database with a tag of their own, and give a
  state that tag.

## See also

- [Third Person](third-person.md), [Third Person Shooter](third-person-shooter.md)
- [Motion matching](../studio/motion-matching.md), [Characters and controllers](../scripting/characters-and-controllers.md)
