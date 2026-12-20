# Motion matching

Motion matching plays long, unedited motion captures without cutting them into clips. Several times a second the
character asks what to show next. It looks at the pose on screen, how it is moving, and where it wants to be a third
of a second, two thirds and a whole second from now. It then plays the frame of the captures that fits all of that
best. Switching to that frame is eased, so nothing pops. A start, a stop, a turn on the spot or a change of pace
plays the way the actor did it, with the feet planted where they planted, because it is the capture itself playing.

Two things do it:

- a **motion database** (`.motiondb`): the captures it may play, and how it compares them;
- a **motion state** in an animator: a state that plays a database instead of a clip or a blend space.

The animator still decides everything else. A jump, an attack, a hit, a ragdoll or a crouch can each be a state of
its own, or its own motion state on another subset of the same database. Layers, foot placement, sockets and
actions work on top of a motion state as they do on any state.

## Making a database

In the skeleton's Character Animation workspace, open **Motion Matching ▾ → + New motion database**. Its tab shows
the skeleton's character on a ground, and Properties holds the database.

What it needs is motion: long takes of the actor walking and running in every direction, setting off and stopping,
turning on the spot and while moving, stepping aside. Import them like any clip; a `.bvh` motion capture imports
straight onto the skeleton (see [Animation import](models-and-materials.md#animation-import-and-retargeting)).
Short loops work too, but motion matching shines with the in-between motion that loops leave out.

## Motion database

The database's name, how many clips and tags it holds, and **Save** (the disk). Saving writes the `.motiondb`, and
every motion state playing it takes the new copy. A tag that nothing searches is named under them (see **Tags**
below).

## Clips

The clips the database plays, one row each. A long take that does several things is one row, its parts told apart by
[stretch tags](#one-take-many-actions). A clip can also be in several rows: each row is its own **entry**, with its
own stretches, tags and marks, as a vault or a jump cut from a longer take needs. Click a row to select it: its clip
plays in the viewport, and its stretches show on the [Timeline](#timeline) under it.

- **Clip** — the selected row's clip, one of the skeleton's. A clip the skeleton no longer has is marked; it is left
  out where it plays. Beside it, whether the row is a vault, a climb or a jump, how many ranges and cuts it has, and
  its number.
- **Mirror** (the figure and its reflection) — also use the clip mirrored left to right: a take that only ever turned
  left turns right as well. The mirror image carries the same tags, with a side swapped where a tag names one (see
  [Tags](#tags)). Twice the frames to search. On, it is tinted, and the Timeline plays the mirror image.
- **Tags** — what every frame of the clip is (`walk`, `crouched`, a style), as chips. A motion state can play only
  the frames with the tags it picks: a Stand state and a Crouch state on one database. A chip's **×** takes the tag
  off; the **+** chip lists the tags the database already has and the ones animators search, filtered as you type,
  and **New tag** makes the one typed. A database holds at most 32 tags (see [Tags](#tags)).
- **Unused tag** — a warning sign on a chip whose tag no motion state or [style](animation.md#styles) that plays this
  database searches, in any animator or template of the project. Frames tagged only that way never play. Its
  tooltip says which states search a tag that is used. A state that searches with no tags plays every frame, so
  while one does, no tag is unused.
- **Remove** (the ×) — takes the row out.

The selected row also shows what the clip carries besides its stretches:

- **Stretches** — its [stretch tags](#one-take-many-actions), each with how many seconds of the clip carry it. A
  chip's **×** takes every stretch of that tag off the clip. A warning sign marks one that nothing searches, one the
  clip's whole-clip chips already give every frame, and one past the tag limit.
- one field per [attribute](#attributes): the whole clip's value (empty is the attribute's default), or, once the
  Timeline gives it stretches, how many it has. A slope attribute has **Measure** (the ruler): the slope the capture
  walks on is read from its feet, stretch by stretch of what the search uses, and set on the Timeline's lane.
- **Obstacle** — a vault or climb: **at** (where the hands meet the edge, in the clip's seconds), how **high** the
  obstacle is over the floor the stretch starts on, how **deep**. The block with an arc over it marks a clip one.
- **Jump** — when it leaves the ground (**off**) and lands (**lands**), in the clip's seconds. The arc marks a clip
  one.

Both are marks on the Timeline too, dragged there. See [Vaulting and climbing](#vaulting-and-climbing) and
[Jumping and falling](#jumping-and-falling).

**Add a clip** (the + under the rows) lists the skeleton's clips not in yet, then the clips of the project's other human
skeletons, by skeleton. Picking one of another skeleton's links its animation to this one, so it is retargeted onto
the character (as linking it in the Skeleton does), and adds it. A clip whose name the skeleton already plays is not
offered: clips are found by name. **Add all** (the + beside the rows) adds every clip of the skeleton not in yet.

## Timeline

The Timeline, in the bottom strip, plays the selected row's clip on the tab's character and shows its stretches.

- **Transport** — play and pause (**Space**), back to the start or to the end, a frame back or on, and the speed.
  The clip loops.
- **The view** — while a clip plays, the viewport's camera is a turntable about the character's hips, and follows
  them wherever the capture walks:
  - a left-drag turns the view around the character and tilts it, never over the top;
  - the wheel moves the camera nearer or farther;
  - a right- or middle-drag pans, no farther from the hips than the character is tall from its middle, so it stays
    in view.

  The angle, distance and pan carry over to the next clip, and the ground moves under the feet, so a long take never
  walks off the view.
- **Frame** — the preview's three-quarter view, on the character wherever the capture has walked to, the pan undone
  (**F**).
- **Ruler** — click or drag to put the clip at that time. The zoom buttons and **Fit** (the arrows) set the zoom.
- **Searched** — what the search uses of the clip: the ranges (or the whole clip) with the exclusions cut out, and
  no stretch shorter than two frames. The heading says how many seconds of the clip that is.
- **Navigation** — the wheel zooms about the pointer, a right-drag pans (a right-click that does not move still
  opens the stretch's menu), and Shift + wheel or a sideways swipe pans too.
- **Ranges** (green) — the stretches used. Drag across the lane to mark one; drag one to move it, or its edges to
  resize it. Edges snap to the clip's frames, and overlapping ranges merge when you let go. With none, the whole
  clip is used.
- **Exclude** (red) — stretches never used, cut out of the ranges: a capture's calibration pose at its start and
  end, a stumble, a pose held between takes. Made and moved the same way.
- **Bias** (amber) — stretches made less likely or more: each carries a cost added to its frames' (+0.5 when made;
  double-click it, or **Set its cost** in its menu, to change it). A positive cost is picked less, a negative one
  more. Prefer the cleanest takes, and keep an odd stretch for when nothing else fits, without cutting it out.
- **No entry** (grey) — stretches never switched to: they play on from before them, but no switch starts in them.
  The middle of a gesture, the recovery from a stumble.
- **Play through** (blue) — stretches played to their end once in them: no search switches away inside them, so a
  plant-and-turn or a stop finishes as it was captured. A change of state still searches.
- **One lane per [attribute](#attributes)** (violet) — stretches whose frames carry another value than the clip's
  (the default elsewhere); double-click one to set its value. Stretches on the lane take the place of a whole-clip
  value.
- **One lane per stretch tag** (named by its tag) — the stretches whose frames carry that tag, besides the clip's
  chips. Made, moved and merged as ranges are; stretches of different tags may overlap, so a transition can carry
  both sides' tags. A warning sign on the lane's name says nothing searches the tag, or it is past the tag limit.
- **+ Tag** — gives the clip a lane for another tag: one the database has, one animators search, or a new one. Drag
  across the lane to tag a stretch. A lane stays while the row is selected; once its last stretch is deleted it goes
  the next time the row is picked.
- **Marks** — where a vault's or climb's hands meet the obstacle, and where a jump leaves the ground and lands, on a
  row that has them. Drag a mark to move it; it snaps to the clip's frames.

Click a stretch to select it; **Ctrl** + click adds another or takes one out. **Delete** takes every selected
stretch off, as does **Delete** in a right-click menu, where **Play from its start** puts the clip there; dragging a
selected stretch moves every selected one by as much. Every change is one step of **Undo**; a drag is one step,
however far it went.

Drive and the Timeline share the character: while Drive steers it, the Timeline waits.

## One take, many actions

A capture session's take walks, stops, crouches, creeps and stands again in one file. Keep it whole: what makes
motion matching move well is the motion between those parts, which a cut would leave at a clip's end, where every
stretch forces a search. Tag its parts instead.

1. **Add the take** once, and keep its good stretches with **Ranges** and **Exclude** as any clip.
2. **Leave its chips empty**, or give it only what is true of every frame of it (a style it was played in).
3. **Tag each part.** On the [Timeline](#timeline), **+ Tag** → `walk`, then drag across the `walk` lane over the
   walking; **+ Tag** → `crouch`, over the crouching; and so on. Let neighbouring parts overlap by a few tenths of a
   second where one turns into the other: those frames carry both tags, so the transition is searched from both sides.
4. **Search them** as any tag: a Stand state's **Tags** `walk`, a Crouch state's `crouch`.

A frame carries the clip's chips and every stretch tag that covers it. A state playing a part keeps to it: as the
take runs into frames without one of the state's tags, it searches before it gets there, as at the end of a stretch.
Nor does a search switch into a part's last moments (a fifth of a second plus the search interval), as it never does
into a stretch's, unless the take runs on into another tag the state searches.
A state that searches both `walk` and `crouch` plays on from one into the other as the actor did, without a switch.

Cut a clip out with [Extract clip](animation.md#extract-clip) only when it plays outside motion matching: a clip state,
a blend space, a layer's action. A vault, a climb and a jump stay entries of their own (their marks are per entry), on
the same clip if need be.

## Tags

A database holds at most **32** tags, the chips and stretch tags of all its clips together: a frame's tags are the bits
of a 32-bit number. Studio offers no **New tag** once a database has 32, and a database read with more (written by
hand, or by an agent) is marked: the tags past the 32nd, in the order the clips first use them, tag no frame, and a
state that searches only them plays every frame. For more kinds of motion, split the clips across databases, one per
motion state or group of states.

A tag that ends in a side, `turnLeft` and `jogBackRight` or a last word `left` or `right` (`strafe-left`), is a
different tag on a mirrored clip's mirror image: its walk to the left goes right, so its frames carry `turnRight` and
`jogBackLeft`. A state searching `walkLeft` then gets the mirror image of a walk to the right as well as walks to the
left, and never one going the wrong way. The side-swapped tags count toward the 32 and are offered with the rest.
Tags that name no side (`walk`, `upright`) are the same on both.

## Attributes

Numbers each frame carries besides its pose and path, which a motion state matches against one of its animator's
parameters: the slope a capture walks on, stairs, a load carried. The search adds, for each attribute a state
matches, **Weight** × ((the frame's value − the parameter) ÷ **Scale**)² to a frame's cost, so the frames nearest the
parameter win when their pose and path fit as well.

- **Name** — what a state matches and the Timeline's lane shows. Renaming it renames the clips' values; removing it
  takes them off.
- **Weight** — how much a difference counts against everything else compared.
- **Scale** — the difference that counts as one: 10 for a slope in degrees makes 10° as much as a weight's worth.
- **Default** — the value of the frames no clip gives one (the flat captures, for a slope).

The slope (the slope figure) adds `slope` in degrees, scale 10: give your uphill and downhill captures their slope
(**Measure** reads it from the capture) and match it against the Character's `groundSlope` (see
[The state](#the-state)). The other button adds an attribute of your own. Attributes only pay off with captures that
differ in them: on a database of flat captures a slope changes nothing.

## Matching

How frames are compared. Each weight says how much one thing counts against the others; the defaults suit most
locomotion.

- **Feet position** — where the feet are, under the hips. Higher keeps the stride's phase more strictly.
- **Feet velocity** — how the feet move. Higher keeps a planted foot planted through a switch.
- **Hips velocity** — how the body moves.
- **Path position** — where the character will be a third, two thirds and a whole second on. Higher follows the
  stick more closely; lower lets the motion finish what it is doing.
- **Path direction** — which way it will face then. Higher turns sooner and harder.
- **Path behind** — seconds back: where the character was then, and half as long ago, compared with where the frames'
  own path was. A start is then found coming from a stand and a stop coming from a run, and a loop is not picked to
  start from standing. Empty (the default) leaves it out. **Path behind weight** says how much it counts (1).
- **Frames per second** — how often the clips are measured. 30 is plenty; more frames cost more to search.
- **Search interval** — seconds between searches while the current frame still fits. Shorter switches more. A
  change in what the character is asked to do (the stick flicked another way, a stop, the camera swung round) is
  searched for at once, whatever the interval.
- **Blend half-life** — seconds for a switch's difference in pose to halve. Shorter is snappier, longer smoother.
- **Keep playing** — a cost added to carrying on with the frames playing: negative keeps a stretch playing longer
  (fewer switches), positive switches sooner. 0 by default.
- **Never go back** — seconds a search keeps away from what has just played: everything played since the last
  switch, this much of the stretch before it, and the stretches left that long ago. Without it a pose that hardly
  moves (standing) is found again a moment back in its own stretch and played again, a visible stutter. 0 by default
  (only a fifth of a second either side of the frame playing is left out); half a second suits most captures.

## Drive

**Drive** (the steering wheel) steers the tab's character with the keyboard through a motion state playing the database as it is now,
saved or not: **W**/**S** ahead and back, **A**/**D** turn, **Q**/**E** step aside, **Shift** runs. The character
stays on the spot and its feet carry it, as it would on a Character that moves by its own locomotion.

- **Play tags** — with tags in the database, only the frames with these chips; none plays all.
- **Walk speed** — units a second the walk asks for.
- **Run speed** — units a second the run asks for.
- **Turn speed** — degrees a second **A**/**D** turn.

Under them: how many frames the database has, its size, how long it took to measure, and how long a search takes.
While it drives, the clip and time playing, how many switches a second, and what the last search compared, thing
by thing. A switch every few tenths of a second is normal. Many more means the database is thin where the character
is going, or the path weights are too high.

## Adding your project's clips

A database grows from the clips already in your project, a step at a time. Here with a third person character on
motion matching (such as [Third Person Fine Motion](../prefabs/third-person-fine-motion.md)) and a few walking clips
of your own:

1. **Pick clips that travel.** Motion matching compares where the frames take the character with where the player
   steers it: a clip that walks on the spot ("in place") has no path to compare, and only fits standing still. Open
   the clip in the **Clips** part and play it: the character must walk off across the ground. Long takes with
   starts, stops and turns in them are worth more than short loops.
2. **Open the database.** In the character's Character Animation workspace, **Motion Matching**, or double-click the
   `.motiondb` in Assets.
3. **Add the clip.** **Add a clip** (the + under the rows) lists the skeleton's clips, then the clips of your other
   human skeletons, by skeleton; type to filter. A clip of another skeleton is linked to the database's own and
   retargeted onto it, as linking it in the Skeleton part does. The new row is selected and plays in the viewport.
4. **Keep the good stretches.** On the [Timeline](#timeline), drag across **Ranges** over each stretch the
   character should be able to play, and across **Exclude** over what it should never play: a pose held at the start
   or end, a stumble, a stretch in a manner you do not want (feet placed in line, arms out). With no range at all,
   the whole clip is searched. **Searched** shows the result.
5. **Tag it.** With the row's **+** chip, give it the tags of what it is: `walk`, `run` or `sprint` to join the plain
   locomotion the states search, or a tag of its own (`rifle-walk`, `hurt-walk`) for moving another way. A take that
   does several things gets its parts tagged on the Timeline instead (see [One take, many actions](#one-take-many-actions)).
   A warning on a chip means no state or style searches that tag yet.
6. **Mirror it** (the figure and its reflection) if it turns or steps one way only: its mirror image joins too.
7. **Make the animator use a new tag.** In the Animator, either add the tag to a motion state's **Tags** (it is then
   searched with the rest), or add a [style](animation.md#styles) that swaps `walk` for it while a parameter holds
   (an `injured` bool, a weapon drawn), so it plays only then.
8. **Try it.** **Save**, then **Drive** with **Play tags** set to the new tag to steer through it alone, and Play the
   application with the eye menu's **Animation cards** on to see when it is picked (see
   [Seeing what it picks](#seeing-what-it-picks)).

Each second of clip adds about 30 frames to search, twice that mirrored, and the database takes a little longer to
measure when the application starts. A clip keeps its own terms: one under another licence is credited as that licence asks.

## The state

In the Animator, select a state on the base layer and set **Plays** to **Motion**:

- the **database** it plays, and under it, **With**: other databases searched with it as one, a set (see
  [Database sets](#database-sets));
- **Tags** — only frames with one of the ticked tags; none ticked plays every frame;
- **Moves** — **Character** (the default): the Character moves by its own locomotion and the mesh stays on it.
  **Animation**: the frames' own travel moves the character, as root motion does, and the Character stops
  steering while it plays. **Both**: the Character moves by its locomotion, so control and collisions stay its own,
  while the mesh follows the frames' own travel a little way off it and is drawn back to it, so a planted foot stays
  planted while the body keeps the lead. **Adjust** is the seconds the mesh's drift takes to halve (0.2), **Reach**
  the farthest it may drift in metres (0.3). A longer Adjust or a longer Reach lets the feet slide less and the mesh
  lag more. **Turn** is the most it may turn off the Character, in degrees (30), and its **ease** the seconds that turn
  takes to halve (Adjust's when empty). **Steer** turns the mesh ahead of time toward the way the Character will face
  that many seconds on (0.3 is a good start), where its frames would face otherwise, so a capture that turns a little
  late or early still faces where the character goes; its **ease** is how fast (0.2). While its Character turns on the
  spot with no turn rate of its own (**Turn by itself** at 0), the frames turn the Character (see below). **Over**: a vault or a climb (see [Vaulting and climbing](#vaulting-and-climbing)).
  **Air**: a jump or a fall (see [Jumping and falling](#jumping-and-falling)). For both, **Done** is the trigger it
  fires when it has played through, for the way back to walking;
- **Legs** and **Stride** — warping, for **Character** and **Both**: the matched pose fitted to how the Character
  really moves, after it is matched and before the feet are placed. **Legs** turns the hips and legs toward where the
  Character goes, by up to that many degrees (40 is a good start), and the spine back by as much, so the chest keeps
  facing as the frames do: a capture walking straight ahead plays a diagonal without its feet crossing. **Stride**
  scales each foot's reach along the way it goes by the Character's speed over the frames', held between its two
  values (0.8 and 1.25), the legs re-solved to it: a capture plays a little faster or slower than it was captured
  without its feet sliding. Both ease in above a slow walk. Empty: off;
- **Search** and **Ease** — this state's search interval and blend half-life; empty uses the database's.
- one row per [attribute](#attributes) of its database — the parameter it is matched against, or none. Bind a
  parameter to the Character's `groundSlope` (a **Linked** parameter) and match `slope` against it: going uphill
  it picks the captures that went uphill.

The path it matches comes from the Character the model is under: its locomotion run forward from now, so the path
is the one the body will take. Anything else (a body moved by a script, an agent) has its measured motion carried
on. A motion state plays its frames at the speed they were captured, so match the Character's walk and run speeds
to the captures, or the feet slide (**Both** hides much of the difference). With
[foot locking](animation.md#foot-placement) on the skeleton, a planted foot holds its spot as the frames change under
it; give the clips [foot-lock windows](animation.md#foot-lock-windows) (**Detect** on each) and they say when each foot
is planted, which holds feet far better than the animator can guess on its own.

A character that faces where the camera looks (its Character's **Face** set to **Aim**) strafes: its path keeps its
facing while it moves sideways or back, and the state picks the side and back steps the captures have. People step
sideways and backpedal slower than they go forward, and so do the captures: set the Character's **Sideways** and
**Backward** shares to match them, or those steps slide. Standing, it turns toward the camera with the steps of a
turn when its Character's **Turn by itself** is above 0 (see
[Characters and controllers](../scripting/characters-and-controllers.md)): its path then turns, and the search finds
the captured turns. At 0, moving **Both**, the capture's own turn turns the Character instead; its path does not turn
then, so keep the search to the turns on the spot while `turnInPlace` is set (a style, or a state of its own).

The database is measured on the character the first time it loads, from the clips it has. A large database takes a
moment, once per skeleton and clip set, while the scene loads.

## Styles of moving

Tag stretches that move another way (injured, tired, crouched, stylised) apart in the database, and an animator
[style](animation.md#styles) searches them in place of the usual tags while its conditions hold: `walk` → `hurt-walk`
while **Injured** is on, say. The motion states stay as they are; the next search moves to the style's frames,
inertialized as any switch is, and back when the style ends.

## Rows: what each state searches

An animator's [styles](animation.md#styles) can say what its motion states search while they hold, beside the tags
and clips they swap: **Search tags** (the tags searched, in place of a state's own) and, for a state playing a set,
**Search databases** (see [Database sets](#database-sets)). Styles that do read as a table of rows. Each motion state
takes the first that holds and names any of its own tags or databases, so one row can name a ground state's tags
and an air state's together (standing: `idle` and `stop`, and `standingJump` for a jump from there), and a row naming
none of a state's is about another state and passed over. With no row, a state searches its own tags (all of its
frames, with none). When a state's row changes, it searches again at once, blended over the row's **Blend time**, so
a stop starts as the character is let go of rather than at the next search. Within what the row names, the pose and
the path pick the frame as always. A style naming a tag or a database no motion state has says so in the Console
once.

Tags or databases? The same row works either way. Tags keep a long take whole: tag its stretches on the
[Timeline](#one-take-many-actions) once, and the walks, stops and turns in it are each searched by name, a mirrored
take's sides swapped. Separate databases suit captures that are kept and shared apart (one character's jumps, another's
climbs) and a state that searches several of them.

## Database sets

A motion state can search several databases as one: an idle's, a start's, a loop's, a stop's, each a database of its
own. Add them under the state's database with **With → + database**. They are measured together (one scale for every
feature, so a frame of one costs what a frame of another does), and the first database's [Matching](#matching)
settings measure them all: give them the same settings. A row's **Search databases** picks which of the set a search
keeps to (see [Rows](#rows-what-each-state-searches)); with tags as well, the frames of those databases with those
tags. A set holds at most 32 databases.

## From one motion state to another

Going from one motion state to another that plays databases of its own (a walk into a vault, the vault back to
walking, a jump's landing), the second state picks its first frame to fit the pose on screen as well as the path, as
long as the two measure the pose alike (the same [Matching](#matching) bones and weights), and eases into it from
what is on screen as a search's switch does: the difference dies away over the transition's **Blend time** (a
half-life of half of it, or the state's **Ease** if that is longer). A longer blend time eases for longer.

## Choosing by what the character does

A Character tells its animator what it is asked to do as built-in values: `gait` (still, slow walk, usual pace,
sprint), `moveAngle` (the way it is asked to go against its facing), `turnInPlace` and `jumpCount` (see
[Gait, for animation](../scripting/characters-and-controllers.md#gait-for-animation)). Bind parameters to them on the
Character (its model's **Parent**), and styles conditioned on them pick the database's tags, with no script between:

| Style | When | Searches |
|---|---|---|
| Walk Left | `gait` = 1 and `moveAngle` between 67.5 and 112.5 | `walkLeft` |
| Jog Back | `gait` = 2 and `moveAngle` past ±157.5 | `jogBack` |
| Sprint | `gait` = 3 and the speed above 2.5 | `sprint` and the sprint's cuts and turns about |
| Hard stop | `gait` = 0 and the speed above 2.2 | `hardStop` |
| Stand | `gait` = 0 | idles, every stop, stops that turn, turns on the spot |

Each style here is a [row](#rows-what-each-state-searches) naming the tags searched. Within them the path ahead picks
the frame: a start as it sets off, a stop as it slows, a cut as it swings round. A jump state entered on a Trigger
linked to `jumpCount` takes its tags from the same rows (a standing jump from Stand, a high jump from Sprint). For
what the built-in values cannot tell (setting off, a hard change of direction, a stop from a sprint), a script on the
Character works it out and its fields are linked parameters, as in the 3D example below.

## The 3D example

The 3D example's character, **Third Person**, shows the whole system together: a script on the Character that works
out what it is doing, an animator whose rows name what to search for it, and motion matching playing long neutral
takes within that, fitted to how the Character really moves.

**The databases.** Three, in `Characters/Third Person/Animation/Motion Databases`, with the same matching settings and a
[path behind](#matching) of half a second:

| Database | What it holds | Tags |
|---|---|---|
| Locomotion | The walk, run and sprint takes and the jump takes' walking, each take whole and mirrored, tagged in stretches | `idle`, `turn`, `walkStart`, `jogStart`, `sprintStart`, `walk`, `jog`, `sprint` (the steady part: less its starts, stops and pivots), `stop`, `hardStop`, `walkPivot`, `jogPivot`, `sprintPivot` (a sprint's cuts and turns about) |
| Jumps and Falls | Each leap of the jump takes, and the drops off a box's edge from the obstacles takes | `standingJump`, `runningJump`, `highJump`, `fall` |
| Obstacles | The obstacles takes' hops, vaults and climbs, each where it meets the obstacle and how high | `hop`, `vault`, `mantle` |

Open Locomotion and select a take to see its stretches on the Timeline, a lane a tag. Direction has no tag: the path
picks a walk to the left from the walks, and **Legs** warping covers the angles between the captured ones.

**The script.** `Locomotion State`, on the Character, works out from its speed, its input and the way it goes what it
is doing, every threshold one of its settings: `movementState` (standing or asked to move), `isStarting` (setting off
from standing, until it reaches its pace), `isPivoting` (asked to go well off the way it is going, at speed: 100° at a
walk or jog, 50° at a sprint), `isStopping` and `isHardStop` (let go of, from a sprint), `airborne` (off an edge and
falling) and `traversal` (what it is going over). It picks no animation. On Jump it looks for something to go over
(`findTraversal`, see [Vaulting and climbing](#vaulting-and-climbing)) and, finding it, hops, vaults or climbs instead
of jumping.

**The animator.** `Player Locomotion` has three motion states, one database each: **Ground** plays Locomotion
(moving **Both**, with Steer, Legs and Stride), **Air** plays Jumps and Falls (moving **Air**) and **Traverse** plays
Obstacles (moving **Over**). Its parameters link the Character's built-in `gait`, `turnInPlace`, speed and jump count,
and the script's fields. Its rows, first that holds, each naming the tags searched; each state takes those its
database has:

| Row | When | Ground searches | Air or Traverse searches |
|---|---|---|---|
| Hop, Vault, Mantle | `traversal` is 1, 2, 3 | | `hop`, `vault`, `mantle` |
| Fall | `airborne`, not jumping | | `fall` |
| Hard stop | `isHardStop` | `hardStop`, `stop`, `idle` | `standingJump` |
| Stop | `isStopping` | `stop`, `idle` | `standingJump` |
| Turn in place | standing, `turn` not 0 | `turn`, `idle` | `standingJump` |
| Idle | standing | `idle`, `stop` | `standingJump` |
| Sprint, jog, walk pivot | `isPivoting` at that gait | that gait's pivots and loop | `highJump`, `runningJump` |
| Sprint, jog, walk start | `isStarting` at that gait | that gait's starts and loop | `runningJump` |
| Sprint, speeding up | `gait` 3, under 3.4 m/s | `sprint`, `sprintStart`, `jog` | `runningJump` |
| Sprint, Jog, Walk | `gait` 3, 2, 1 | that loop | `highJump`, `runningJump` |

A start runs on into its loop within one take, as it was captured, since the row searches both.

**The Character.** It speeds up at 5 m/s² and brakes at 5 (**Braking**), about as the captures do, so a start or a
stop plays out as captured instead of being over in a few frames. It strafes facing the camera, turns to run where it
sprints, and jumps higher at a sprint. **Turn Lean**, on its model, leans it into curves.

**The course.** Beside the start, a hurdle to hop (0.35 m), a wall to vault (0.6 m) and a box to climb onto (0.8 m) and
drop off, as high as the obstacles in its captures: run at one and press Jump. Its takes hop things up to 70 cm, vault
walls of 45 to 80 cm and climb onto ledges up to 85 cm, so its script vaults nothing over 0.9 m and climbs nothing
over 1.1 m.

## Vaulting and climbing

A clip that vaults or climbs an obstacle goes in the database as an entry of its own: one stretch, from a second
or so before the hands meet the obstacle to when the character stands again, with **traverse** set: when the hands
(or the leading foot) meet the edge, in the clip's seconds, how high the obstacle is over the floor the stretch starts
on, and how deep it is. Tag vaults and climbs apart (`vault`, `climb`).

A motion state that **Moves Over** plays them. A script tells the animator about the obstacle first (a Character's
`findTraversal()` measures what is in front of it and returns the target; see
[Characters and controllers](../scripting/characters-and-controllers.md#going-over-obstacles)),
`animator.setMotionTarget({ distance, height, yaw, slant, depth, land, after })` (how far ahead its near edge is along
the way to go over it, how high, that way, how far it is off square to the wall, how deep it is from its near edge to
its far one, how high the ground beyond stands over the floor the character is on, and, if it matters, how far on
past the edge to be when it is over), then fires the trigger into the state. On entering, the state picks the
stretch, among its tags, whose obstacle is nearest that height, that crossed its own obstacle at about that slant,
came at it about as fast as the character comes (a run vault at a run, a step over at a walk), lands about as low as
the ground beyond, goes on about that far and turns least once over, and the frame whose distance to the edge, speed
and facing fit; then it plays it through without searching.

The character is carried by the frames, up and over, along the way it was sent: the stretch's own way across (where
its root goes past the contact) is turned onto it, the travel toward the edge stretched so the hands meet it and on
past it to `after`, the floor (the feet's own height, measured when the database is) raised to the obstacle's height,
and set down on top of a climb, or after a vault on the ground beyond: the floor it left, or a little lower when
`land` says so. Over a bigger drop (the ground beyond more than 0.35 m lower) the vault lets go once the hips are past
the far edge (`depth` on from the near one): the state fires **Done** there, the body is the Character's again with
the frames' speed, and it falls the rest of the way, the state after it (an **Air** one) playing the fall and the
landing. The body keeps the capture's facing about that way, so a vault done side on still goes where it was sent,
and it turns into that facing over the first moments rather than at once. Coming in faster than the capture ran up,
its run-up plays faster at first (up to 1.4 times), and coming in slower, slower (down to 0.7 times), easing to its
own pace by the contact, so a sprinter does not brake the moment it starts over. Its body is out of the way of
collisions meanwhile. At the stretch's end the state fires
**Done**, and a Character's turning eases back in over half a second, so it turns back to where it is aimed instead of
spinning. With no obstacle given, or none of its stretches fitting it, the state fires **Done** at once, so its way
out is taken. Give the state no foot placement (**ikWeight** 0) and no foot locking: the feet are on the obstacle, not the
ground. The obstacle's height weighs most in the pick: a vault captured over a lower wall clears a higher one no
better.

Pick the stretches with care: one that comes at the obstacle aslant, from behind or already on it, or that turns away
once over, plays as it was captured, and the character does the same.

## Jumping and falling

A clip that jumps goes in the database as an entry of its own, from a little before its feet leave the ground to when
it stands again after landing, with **jump** set: when the last foot leaves the ground and when the first touches it
again, in the clip's seconds. Tag the jumps apart (`jump`).

A motion state that **Moves Air** plays them, entered as the Character jumps or walks off an edge (its **jumping** and
**grounded** parameters). On entering, it picks among its tags the jump whose pose, speed at take-off, speed as it
lands (going on, or stopping) and time in the air fit: jumping, from as its feet leave the ground; falling off an edge, from the top of its flight. The Character's
own jump carries it, up and along, as it always does; the capture's flight (how high its hips rose over the line from
take-off to landing) is taken off the pose, so the two do not add up. The flight plays slower or faster, down to 0.6
and up to 1.6 of its speed, so it comes down when the Character will, from how fast it is going up or down, gravity and
the ground under it; through a longer fall, its last moment in the air is held. As the Character touches down (on the
ground and no longer going up) it goes to its landing (eased there if the flight had not ended) and plays it through,
then fires **Done**.

A real jump crouches and pushes off before the feet leave the ground. Give the Character a **Wind-up** (`jumpWindup`,
see [Characters and controllers](../scripting/characters-and-controllers.md)) and it waits that long between Jump and
leaving the ground, jumping meanwhile, so the state is entered first: it then plays the capture's own wind-up, from
as long before its take-off as the Character has left to wait, or less where an earlier pose fits the one on screen
better (a tenth of a second at the least), and the Character leaves the ground when the capture does. Make the jump
entries' stretches start at least the wind-up before their take-off. Match the Character's **Speed** (`jumpSpeed`) to
the captures too: a jump much higher than the captured ones holds their last moment in the air for longer.

## Seeing what it picks

With the eye menu's **Animation cards** switched on for **Runtime**, a motion-matched character draws its trails on
the ground as the application runs (Play or Simulate), beside its card:

- **grey**: where it has been over the last two seconds, with a short tick across it where it switched to another
  stretch of the captures;
- **cyan**: the path its Character wants, a third, two thirds and a whole second on, with a tick for the way it
  will face at each point and a cross at the last, its predicted position;
- **orange**: where the frames playing would take it over the same second.

Orange following cyan is a good match. Orange bending away is the database lacking what the character is asked to
do there: more captures of it, or lower path weights. Characters playing anything else draw no trails.
