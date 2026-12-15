# Third Person Fine Motion

[Third Person](third-person.md) on [motion matching](../studio/motion-matching.md): instead of a state for each gait,
the mannequin plays whichever moment of over an hour of captured walking, running and sprinting best fits its pose and
the path you steer it along, chosen again several times a second. It leans into turns, plants a foot to stop or to
turn back, strafes and backpedals while it faces where you look, and steps out of a stand the way the performers did.
It jumps, falls and lands on captured jumps, steers itself round walls, posts and people, shoves people out of its
way when it runs into them, and vaults low walls and climbs onto ledges when you press Jump in front of them. Standing
still it idles, looks where the camera looks, and turns on the spot with turning steps once the camera is far round.

Drag **Third Person Fine Motion** from the [Prefabs](../studio/prefabs.md) tab onto the floor of a level that has
colliders. A Player Spawn appears where you dropped it; press **Play** and click the view to take the mouse.

It builds on [Third Person](third-person.md), which comes with it (and with it [Gameplay Core](gameplay-core.md)).
Its files are in `/Prefabs/Third Person Fine Motion`.

## License

Its own files (templates, scripts, the animator, the database, masks and the posture) are under CC0. Its clips are
not:

- the walking, running, sprinting, shoving, vaulting and climbing clips are motion capture under
  [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/): for non-commercial use only, crediting the
  people who recorded it, and no changed version of them may be shared;
- the crouched clips are motion capture under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): free for any
  use, commercial too, crediting the people who recorded it;
- the standing idle, the turns on the spot and the look poses (`Standing`) come from the Sandbox example's own
  animations, under that service's terms: for use in your games, not to be shared as animations on their own.

The prefab's details name them before you install it, and a published game lists them in its credits (see
[Credits](../studio/publishing.md#credits)). They are here to show what motion matching does with a large capture
set: before you sell a game, or share one built on these clips, replace them with captures of your own (see
[Your own captures](#your-own-captures)).

## Controls

| Action | Keyboard and mouse | Gamepad | What it does |
|---|---|---|---|
| **Move** | W A S D | Left stick | Walk or strafe, relative to the camera. A light push on the stick walks slower. |
| **Look** | Mouse (click the view first) | Right stick | Turn and orbit the camera: the mannequin faces where you look |
| **Sprint** | Shift | Left stick press | Run while held |
| **Jump** | Space | A | Jump; in front of a low wall, vault it; in front of a ledge, climb onto it |
| **Crouch** | C | B | Crouch while held |
| **Interact** | E | X | Use what the HUD names |

## The player

**TPFM Player** is a variant of Third Person's TP Player: the same Collider, Camera Rig, Interactor, HUD and
Controller, with

- **Mannequin** running the **Fine Motion Animator**;
- the **Character** tuned to the captures: it faces where the camera looks (**Facing** Aim), walks at 1.35 m/s and
  sprints at 4.5 (Sprint), strafes at 0.67 of that and backpedals at 0.6, crouches at 0.66, reaches its speed at
  8 m/s², turns at up to 540° a second, and standing turns on the spot by its turn clips (**Turn by itself** 0) when you
  look more than 70° away for a second (at once past 135°), and jumps as
  the captured people did: 2.6 m/s up (about a third of a metre, half a second in the air), after a wind-up of up to
  0.3 seconds (**Wind-up**) for the crouch and push-off;
- **Avoid obstacles** on (see below);
- the **Fine Motion Player** script on the Character, for shoving, for vaulting and climbing, and for the look.

An update of Third Person reaches it, since it is a variant.

The speeds are the captures' own: a motion-matched character looks best moving the way some of its captures do.
Faster than they went, or snappier than a person can start and turn, and the feet slide while the clips try to keep up.

## Round walls, posts and people

The Character's **Avoid obstacles** looks ahead along the way you steer it, at hip height, for walls and posts that
do not move (static colliders: a crate that can be pushed is left out) and for other characters. With one in the way,
the way it goes bends round it: past a post on the clearer side, along a wall it meets at a slant, and slowly along one it
meets square, stopping short of it. You still choose where it goes; it only bends that way. The path it predicts bends the same way,
so motion matching picks the sidestep or the turn before it is there.

It steers round people at any speed (**Avoid people below** 10 m/s). Running, it also shoves them aside as it goes
by.

## Shoving

Running faster than 1.8 m/s at someone (a Character within 50° of the way it goes), the Character starts a shove early
enough that the hands meet them as it gets to them: with the left hand if they are on its left, the right if they
are on its right, both if they are straight ahead. The **Shove** layer plays a captured push over the arms and chest
while the legs run on and the path bends past them. As the hands land, the person is sent off sideways and on,
harder the faster the runner was going: a person with [reactions](../scripting/reactions.md) staggers and catches
themself. The runner loses a little of its speed. It shoves at most once every 0.9 seconds, and no one who got out of
the way meanwhile.

## Vaulting and climbing

Pressing Jump, the script looks up to 1.4 m ahead, and half a second further at the speed it is going, along
the way you steer (or the way it faces, standing still), for a static wall:

- lower than 0.35 m: it jumps over it;
- a wall up to 1.25 m high with ground on the other side: it **vaults** it;
- a ledge up to 1.15 m high, deep enough to stand on and with room above: it **climbs** onto it;
- higher, or anything else: it jumps.

Pressed a little early, with such a wall up to 0.6 seconds further on at the speed it is going, Jump waits for it to
come within reach and goes over then (or does nothing, if you turn away meanwhile).

It goes over the way you run, square to the wall or up to 55° off it (**Traverse Max Slant**); more oblique, it
jumps. The **Vault** or **Climb** state then picks, among the captured vaults and climbs, the one that best fits the
obstacle's height, how far it is, how fast the character is going and the angle it meets the wall at, and plays it
through: the character turns into the capture's own facing over the first moments, the hands meet the edge, it goes up
and over the way it was running (its body out of the way of collisions meanwhile) and ends standing past the wall or
on the ledge. Then it moves on as you steer, turning back to where the camera looks over half a second. See
[Vaulting and climbing](../studio/motion-matching.md#vaulting-and-climbing).

The captures climb onto ledges up to about 1.1 m: higher ones play a capture lifted to fit, which looks it.

## The animator

**Fine Motion Animator** has five motion-matching states, and the idle with its turns:

| State | Plays |
|---|---|
| **Idle** | **Standing Idle**, standing still: entered once the controls let go and it has stopped |
| **Turn90L**, **Turn90R**, **Turn180L**, **Turn180R** | Turning on the spot, picked by the Character's turn request (its **Turn** parameter), each turning the body by its own steps |
| **Crouch Turn L**, **Crouch Turn R** | A quarter turn on the spot, crouched |
| **Stand** | The **Fine Motion** database's frames tagged `walk`, `run` or `sprint` |
| **Crouch** | The same frames: the **Crouch** layer bends the legs |
| **Vault**, **Climb** | A capture tagged `vault` or `climb`, picked for the obstacle (**Moves Over**) |
| **Air** | A captured jump tagged `jump`, as it jumps or walks off an edge (**Moves Air**) |

Stand and Crouch move the Character by its controls, the mesh following the captures' own steps within a short reach
(**Moves Both**), and ask the Character where its controls are taking it over the next second, which is what the
search matches. Jumping or leaving the ground moves to Air, which picks a captured jump by the pose, the speed at
take-off and as it lands and the time in the air. On Jump it plays the capture's own crouch and push-off while the
Character winds up, and the Character leaves the ground when the capture does; then the flight is paced to the
Character's own jump, its last moment held through a long fall, and its landing played as it touches down (see
[Jumping and falling](../studio/motion-matching.md#jumping-and-falling)). The
script's triggers move to Vault or Climb. Each goes back to Stand when it is done.

Four layers play over them:

- **Crouch** (override, mask **Crouch Legs**: the hips, spine and legs) plays the blend space **Crouch Move** while
  crouched: a crouched stand, a crouched walk forward, the same walk played backward, and it sideways. The arms and
  head stay motion-matched.
- **Shove** (override, mask **Shove Arms**: the chest, arms, neck and head) has a state for each captured push: four
  with the left hand (**Shove Left 1** to **4**), four with the right and three with both, each entered on its own
  trigger (`ShoveLeft1`...). The script picks one of the side's at random, never the one it played last, and it fades
  back out. Each carries a **Shove** event where the hands land.
- **Look** (additive, mask **Look Trunk**: the spine, neck and head) and **Look Head** (additive, mask **Look Head**)
  turn the trunk and head toward where the camera looks, from blend spaces of nine look poses each, by the script's
  `lookYaw` and `lookPitch`: at full weight standing still, faded out as it moves, the head alone while crouched.

## The motion database

**Fine Motion** (`Fine Motion.motiondb`) holds, in `Motion Capture`:

- plain walking, running and sprinting every way, with stops, starts and sharp turns, from the walking, running and
  sprinting takes of five performers, tagged `walk`, `run` and `sprint`;
- the walking and running between the obstacles of 17 obstacle courses and 3 takes of mixed actions
  (`Motion Capture/Courses`), stretch by stretch;
- the other walking takes, walked in a manner of their own, tagged `walk-varied`, which the states do not search;
- 33 vaults and climbs in the same courses, tagged `vault` and `climb`, each cut from where its approach runs
  straight at the obstacle to before it turns away, with where its hands meet the edge and how high it is;
- 12 jumps, running and standing, tagged `jump`, with when the feet leave the ground and touch it again, some from the
  run-ups of `Jumps 1-1`.

Only neutral stretches are searched as `walk`, `run` and `sprint`: arms by the sides, feet under the hips (not placed
in line, not spread wide), the trunk and head upright, on the floor and not hopping, measured half a second at a time
against the plainest walking and running of the set.

The takes also hold stretches of walking in a style: crouched, hunched over, arms held up or out. Those are tagged by
what sets them apart (`styled-crouch`, `styled-hunch`, `styled-arms`), so the search never wanders into them, and an
animator [style](../studio/animation.md#styles) can play them in place of `walk` while its conditions hold.

Each stretch is mirrored, so a turn captured to the left is also one to the right: about 280,000 frames to search.
Open it with a double-click to see the clips, the tags and the matching settings, and to **Drive** the mannequin with
the keys and watch what it picks (see [Motion matching](../studio/motion-matching.md)).

Each take has its own skeleton in `Motion Capture/Skeletons` (the performers differ in size), and the
**Performer Posture** pose stands the mannequin as the performers stood, shoulders back, whichever skeleton a clip
comes from.

The game reads the database as the character starts: about six seconds when the game starts, once. A search then
takes about a millisecond.

With the eye menu's **Animation cards** switched on for **Runtime**, the mannequin draws the path it wants and the path
its frames take on the ground as the game runs (see
[Seeing what it picks](../studio/motion-matching.md#seeing-what-it-picks)).

## The Fine Motion Player script

Its fields, in the Character's inspector:

| Field | Default | What it does |
|---|---|---|
| **Shove Speed** | 1.8 | Metres a second it must be going to shove someone. Slower, it walks round them. |
| **Shove Lead** | 0.5 | Seconds from starting a shove until the hands meet them: the shove clips up to their Shove event. |
| **Shove Contact** | 0.8 | Metres between the two when the hands meet them. |
| **Shove Angle** | 50 | Degrees either side of the way it goes a person must be in. |
| **Shove Cooldown** | 0.9 | Seconds before it shoves again. |
| **Shove Push** | 1.2 | Metres a second a shove sends a person off at, from a runner going 3 m/s: enough to stagger them. Much more and they fall. |
| **Shove Slowdown** | 0.15 | The share of its speed the runner loses to a shove. |
| **Shove Left Variants**, **Shove Right Variants**, **Shove Both Variants** | 4, 4, 3 | How many pushes the Shove layer has for each side (triggers `ShoveLeft1`...): one is picked at random each time. |
| **Traverse Reach** | 1.4 | Metres ahead it looks for something to vault or climb. |
| **Traverse Lead** | 0.5 | Seconds ahead, at the speed it is going, it looks further: running, Jump can come sooner. |
| **Traverse Lowest** | 0.35 | The lowest wall worth vaulting; lower, it jumps. |
| **Vault Height** | 1.25 | The highest wall it vaults. |
| **Climb Height** | 1.15 | The highest ledge it climbs onto. |
| **Contact Offset** | 0.4 | Metres between its middle and the wall as the hands meet the top. |
| **Climb On** | 0.6 | Metres onto a ledge it climbs before it stands up. |
| **Traverse Max Slant** | 55 | Degrees off square to a wall it still goes over, the way it runs. More oblique, it jumps. |
| **Traverse Buffer** | 0.6 | Seconds a Jump pressed a little early waits for the wall ahead to come within reach, instead of jumping. |

## Making it your own

- **Your own character**: as for [Third Person](third-person.md#your-own-character). The clips are retargeted to
  your skeleton; set the character's **Animator** to **Fine Motion Animator**.
- **Fewer moves**: take a tag off a state's **Tags**, or remove clips from the database, and it searches less.
- **No avoiding, shoving or vaulting**: turn off the Character's **Avoid obstacles**, or take the **Fine Motion
  Player** script off it.

### Your own captures

Import them (BVH or FBX), add them to the database with the tags of the moves they hold, and take the clips you
replace out of it. A vault or climb gets an entry of its own, from a second before the hands meet the edge to when it
stands again, with where its hands meet the edge and how high it is; one that comes at the wall aslant, or turns away
once over, plays that way. A shove clip needs a **Shove** event where its hands land.

## See also

- [Third Person](third-person.md), [Third Person Shooter](third-person-shooter.md)
- [Motion matching](../studio/motion-matching.md), [Characters and controllers](../scripting/characters-and-controllers.md)
