# Third Person Fine Motion

[Third Person](third-person.md) on [motion matching](../studio/motion-matching.md): instead of a state for each gait,
the mannequin plays whichever moment of over an hour of captured walking, running and sprinting best fits its pose and
the path you steer it along, chosen again several times a second. It leans into turns, plants a foot to stop or to
turn back, strafes and backpedals while it faces where you look, and steps out of a stand the way the performers did.
It jumps, falls and lands on captured jumps, and steers itself early round walls, posts and people, leaning and
sidestepping past them as the captures did. It goes over anything under half a metre it walks into, and on Jump vaults
walls (dropping down beyond them when the ground is lower) and climbs onto ledges. Standing still it idles, looks
where the camera looks, and turns on the spot with turning steps once the camera is far round.

Drag **Third Person Fine Motion** from the [Prefabs](../studio/prefabs.md) tab onto the floor of a level that has
colliders. A Player Spawn appears where you dropped it; press **Play** and click the view to take the mouse.

It builds on [Third Person](third-person.md), which comes with it (and with it [Gameplay Core](gameplay-core.md)).
Its files are in `/Prefabs/Third Person Fine Motion`.

## License

Its own files (templates, scripts, the animator, the database, masks and the posture) are under CC0. Its clips are
not:

- the walking, running, sprinting, jumping, vaulting and climbing clips are motion capture under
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
| **Jump** | Space | A | Jump; in front of a wall, vault it; in front of a ledge, climb onto it. Anything under half a metre is gone over by walking into it. |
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
- the **Fine Motion Player** script on the Character, for vaulting and climbing, and for the look.

An update of Third Person reaches it, since it is a variant.

The speeds are the captures' own: a motion-matched character looks best moving the way some of its captures do.
Faster than they went, or snappier than a person can start and turn, and the feet slide while the clips try to keep up.

## Round walls, posts and people

The Character's **Avoid obstacles** looks ahead along the way you steer it, at hip height, for walls and posts that
do not move (static colliders: a crate that can be pushed is left out) and for other characters. With one in the way,
the way it goes bends round it: past a post on the clearer side, along a wall it meets at a slant, and slowly along one
it meets square, stopping short of it. You still choose where it goes; it only bends that way.

How far ahead it looks grows with its speed (**Look ahead** 0.8 s): walking, about a metre and a half; sprinting,
3.6 m. So at every pace it starts round early, a curve to run rather than a swerve at the last step. People are met
where they will be when it gets to them, their own walk carried on, so it passes behind someone crossing in front of
it rather than into them. It steers round people at any speed (**Avoid people below** 10 m/s).

The path it predicts bends the same way, so motion matching picks what the performers did on such a path: a
sidestep, a lean into a curve, a shoulder turned past someone. Nothing is played on top of the captures for it.

## Vaulting and climbing

The script looks ahead along the way you steer, 1.4 m and half a second further at the speed it is going, for a
static wall, and measures it: how high it is, how deep its top is (how far its top goes on before the ground drops
away), and where the ground beyond it is. What it does follows from that:

| What is there | What it does |
|---|---|
| Lower than 0.35 m | Nothing: it steps or jumps over it |
| A top at least 0.6 m deep, up to 1.15 m high, with room above | **Climbs** onto it, and on 0.6 m (or to 0.25 m short of its far edge) |
| A thinner wall up to 1.25 m high, the ground beyond level or up to 1.5 m lower | **Vaults** it, landing on that ground: a small drop eased into the landing, a bigger one let go over the far edge to fall the rest |
| A wall over a drop deeper than 1.5 m, its top at least 0.3 m deep | **Climbs** onto it and stops 0.25 m short of the far edge |
| Higher, too thin over a big drop, or anything else | Nothing: Jump jumps |

Anything under half a metre (**Auto Traverse Below**) is gone over by walking or running into it, the stick held,
with no Jump. Taller things need Jump. Pressed a little early, with such a wall up to 0.6 seconds further on at the
speed it is going, Jump waits for it to come within reach and goes over then (or does nothing, if you turn away
meanwhile). Stairs and slopes are never taken for a wall: the floor in front of the face rises with them.

It goes over the way you run, square to the wall or up to 55° off it (**Traverse Max Slant**); more oblique, it
jumps. The **Vault** or **Climb** state then picks, among the captured vaults and climbs, the one that best fits the
obstacle's height, how fast the character comes (a run vault when running, a careful one walking), how low the ground
beyond is, how far it is and the angle it meets the wall at, and plays it through: the character turns into the
capture's own facing over the first moments, the run-up plays a little faster or slower to meet its pace, the hands
meet the edge, it goes up and over the way it was running (its body out of the way of collisions meanwhile) and ends
standing past the wall or on the ledge. Then it moves on as you steer, turning back to where the camera looks over
half a second. See [Vaulting and climbing](../studio/motion-matching.md#vaulting-and-climbing).

The captures climb onto ledges up to about 1.1 m and vault walls from half a metre to 1.2 m: lower and higher ones play
a capture lifted to fit, which looks it. Most of the captured vaults come in at a walk or a jog; a sprinting character
plays the quickest of them, its run-up hurried to its pace.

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

Three layers play over them:

- **Crouch** (override, mask **Crouch Legs**: the hips, spine and legs) plays the blend space **Crouch Move** while
  crouched: a crouched stand, a crouched walk forward, the same walk played backward, and it sideways. The arms and
  head stay motion-matched.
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
| **Traverse Reach** | 1.4 | Metres ahead it looks for something to vault or climb. |
| **Traverse Lead** | 0.5 | Seconds ahead, at the speed it is going, it looks further: running, it goes over from further back. |
| **Traverse Lowest** | 0.35 | The lowest thing worth going over; lower, it steps or jumps over it. |
| **Auto Traverse Below** | 0.5 | Lower than this, it goes over what it moves into by itself, with no Jump. |
| **Auto Traverse Speed** | 0.5 | Metres a second it must be going, the stick held, to go over a low obstacle by itself. |
| **Auto Traverse Check** | 0.1 | Seconds between its looks ahead for a low obstacle. |
| **Vault Height** | 1.25 | The highest wall it vaults. |
| **Climb Height** | 1.15 | The highest ledge it climbs onto. |
| **Stand Depth** | 0.6 | Metres deep a top must be to climb onto and stand on; thinner, it is vaulted. |
| **Drop Limit** | 1.5 | Metres lower the ground beyond a wall may be for a vault to drop down to it. |
| **Contact Offset** | 0.4 | Metres between its middle and the wall as the hands meet the top. |
| **Climb On** | 0.6 | Metres onto a ledge it climbs before it stands up. |
| **Edge Margin** | 0.25 | Metres it stops short of the far edge of a top it climbs onto. |
| **Traverse Max Slant** | 55 | Degrees off square to a wall it still goes over, the way it runs. More oblique, it jumps. |
| **Traverse Buffer** | 0.6 | Seconds a Jump pressed a little early waits for the wall ahead to come within reach, instead of jumping. |
| **Look Speed** | 5 | How fast the look comes and goes: the share of the way it closes in a second. |
| **Look Reach** | 110 | Degrees the camera may look off the body while it looks round; further, the body turns and the look fades. |
| **Look Pitch Rest** | 12 | Degrees the head looks up with the camera level: where it rests. |

## Making it your own

- **Your own character**: as for [Third Person](third-person.md#your-own-character). The clips are retargeted to
  your skeleton; set the character's **Animator** to **Fine Motion Animator**.
- **Fewer moves**: take a tag off a state's **Tags**, or remove clips from the database, and it searches less.
- **No avoiding**: turn off the Character's **Avoid obstacles**. **No vaulting**: take the **Fine Motion Player**
  script off it, or raise **Traverse Lowest** above the walls of your level (and **Auto Traverse Below** to 0 for
  only Jump to go over).
- **More clips**: see [Adding your project's clips](../studio/motion-matching.md#adding-your-projects-clips).

### Your own captures

Import them (BVH or FBX), add them to the database with the tags of the moves they hold, and take the clips you
replace out of it. A vault or climb gets an entry of its own, from a second before the hands meet the edge to when it
stands again, with where its hands meet the edge and how high it is; one that comes at the wall aslant, or turns away
once over, plays that way.

## See also

- [Third Person](third-person.md), [Third Person Shooter](third-person-shooter.md)
- [Motion matching](../studio/motion-matching.md), [Characters and controllers](../scripting/characters-and-controllers.md)
