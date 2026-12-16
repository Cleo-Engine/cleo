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

The clips the database plays, one row each. A clip can be in several rows: each row is its own **entry**, with its
own stretches and tags (a take's plain walking tagged `walk` in one, its hunched stretches tagged `styled-hunch` in
another). Click a row to select it: its clip plays in the viewport, and its stretches show on the
[Timeline](#timeline) under it.

- **Clip** — the selected row's clip, one of the skeleton's. A clip the skeleton no longer has is marked; it is left
  out where it plays. Beside it, whether the row is a vault, a climb or a jump, how many ranges and cuts it has, and
  its number.
- **Mirror** (the figure and its reflection) — also use the clip mirrored left to right, with the same tags: a take
  that only ever turned left turns right as well. Twice the frames to search. On, it is tinted, and the Timeline
  plays the mirror image.
- **Tags** — what its frames are (`walk`, `crouched`, a style), as chips. A motion state can play only the frames
  with the tags it picks: a Stand state and a Crouch state on one database. A chip's **×** takes the tag off; the
  **+** chip lists the tags the database already has and the ones animators search, filtered as you type, and
  **New tag** makes the one typed.
- **Unused tag** — a warning sign on a chip whose tag no motion state or [style](animation.md#styles) that plays this
  database searches, in any animator or template of the project. Frames tagged only that way never play. Its
  tooltip says which states search a tag that is used. A state that searches with no tags plays every frame, so
  while one does, no tag is unused.
- **Remove** (the ×) — takes the row out.

The selected row also shows what the clip carries besides its stretches:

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
- **Marks** — where a vault's or climb's hands meet the obstacle, and where a jump leaves the ground and lands, on a
  row that has them. Drag a mark to move it; it snaps to the clip's frames.

Click a stretch to select it; **Ctrl** + click adds another or takes one out. **Delete** takes every selected
stretch off, as does **Delete** in a right-click menu, where **Play from its start** puts the clip there; dragging a
selected stretch moves every selected one by as much. Every change is one step of **Undo**; a drag is one step,
however far it went.

Drive and the Timeline share the character: while Drive steers it, the Timeline waits.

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
- **Frames per second** — how often the clips are measured. 30 is plenty; more frames cost more to search.
- **Search interval** — seconds between searches while the current frame still fits. Shorter switches more. A
  change in what the character is asked to do (the stick flicked another way, a stop, the camera swung round) is
  searched for at once, whatever the interval.
- **Blend half-life** — seconds for a switch's difference in pose to halve. Shorter is snappier, longer smoother.
- **Keep playing** — a cost added to carrying on with the frames playing: negative keeps a stretch playing longer
  (fewer switches), positive switches sooner. 0 by default.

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
   locomotion the states search, or a tag of its own (`rifle-walk`, `hurt-walk`) for moving another way. A warning on
   a chip means no state or style searches that tag yet.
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

- the **database** it plays;
- **Tags** — only frames with one of the ticked tags; none ticked plays every frame;
- **Moves** — **Character** (the default): the Character moves by its own locomotion and the mesh stays on it.
  **Animation**: the frames' own travel moves the character, as root motion does, and the Character stops
  steering while it plays. **Both**: the Character moves by its locomotion, so control and collisions stay its own,
  while the mesh follows the frames' own travel a little way off it and is drawn back to it, so a planted foot stays
  planted while the body keeps the lead. **Adjust** is the seconds the mesh's drift takes to halve (0.2), **Reach**
  the farthest it may drift in metres (0.3; it turns at most 30°). A longer Adjust or a longer Reach lets the feet
  slide less and the mesh lag more. **Over**: a vault or a climb (see [Vaulting and climbing](#vaulting-and-climbing)).
  **Air**: a jump or a fall (see [Jumping and falling](#jumping-and-falling)). For both, **Done** is the trigger it
  fires when it has played through, for the way back to walking;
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
[Characters and controllers](../scripting/characters-and-controllers.md)): a motion-matched character has no
turn-in-place clips to do it.

The database is measured on the character the first time it loads, from the clips it has. A large database takes a
moment, once per skeleton and clip set, while the scene loads.

## Styles of moving

Tag stretches that move another way (injured, tired, crouched, stylised) apart in the database, and an animator
[style](animation.md#styles) searches them in place of the usual tags while its conditions hold: `walk` → `hurt-walk`
while **Injured** is on, say. The motion states stay as they are; the next search moves to the style's frames,
inertialized as any switch is, and back when the style ends.

## Vaulting and climbing

A clip that vaults or climbs an obstacle goes in the database as an entry of its own: one stretch, from a second
or so before the hands meet the obstacle to when the character stands again, with **traverse** set: when the hands
(or the leading foot) meet the edge, in the clip's seconds, how high the obstacle is over the floor the stretch starts
on, and how deep it is. Tag vaults and climbs apart (`vault`, `climb`).

A motion state that **Moves Over** plays them. A script tells the animator about the obstacle first,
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
