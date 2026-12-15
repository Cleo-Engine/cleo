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

The database's name, how many clips it holds and the tags they use, and **Save**. Saving writes the `.motiondb`, and
every motion state playing it takes the new copy.

## Clips

The clips the database plays, one card each.

- **Clip** — one of the skeleton's clips. A clip the skeleton no longer has is marked; it is left out where it plays.
- **Tags** — what its frames are, comma separated (`walk`, `crouched`, a style). A motion state can play only the
  frames with the tags it picks: a Stand state and a Crouch state on one database.
- **Ranges** — the stretches used, in seconds (`0-12.5, 20-40`). Blank uses the whole clip.
- **Exclude** — stretches never used, in seconds: a capture's calibration pose at its start and end, a stumble.
- **Mirror** — also use the clip mirrored left to right, with the same tags: a take that only ever turned left
  turns right as well. Twice the frames to search.

**Add a clip…** adds one; **Add all** adds every clip of the skeleton not in yet. **Remove** takes one out.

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

## Drive

**Drive** steers the tab's character with the keyboard through a motion state playing the database as it is now,
saved or not: **W**/**S** ahead and back, **A**/**D** turn, **Q**/**E** step aside, **Shift** runs. The character
stays on the spot and its feet carry it, as it would on a Character that moves by its own locomotion.

- **Play tags** — with tags in the database, only the frames with these (comma separated); blank plays all.
- **Walk speed** — units a second the walk asks for.
- **Run speed** — units a second the run asks for.
- **Turn speed** — degrees a second **A**/**D** turn.

Under them: how many frames the database has, its size, how long it took to measure, and how long a search takes.
While it drives, the clip and time playing, how many switches a second, and what the last search compared, thing
by thing. A switch every few tenths of a second is normal. Many more means the database is thin where the character
is going, or the path weights are too high.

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
`animator.setMotionTarget({ distance, height, yaw, slant, after })` (how far ahead its near edge is along the way to go
over it, how high, that way, how far it is off square to the wall, and, if it matters, how far on past the edge to be
when it is over), then fires the trigger into the state. On entering, the state picks the stretch, among its tags,
whose obstacle is nearest that height, that crossed its own obstacle at about that slant, goes on about that far and
turns least once over, and the frame whose distance to the edge, speed and facing fit; then it plays it through
without searching.

The character is carried by the frames, up and over, along the way it was sent: the stretch's own way across (where
its root goes past the contact) is turned onto it, the travel toward the edge stretched so the hands meet it and on
past it to `after`, the floor (the feet's own height, measured when the database is) raised to the obstacle's height,
and set down on top of a climb, or back on the floor it left after a vault. The body keeps the capture's facing about
that way, so a vault done side on still goes where it was sent, and it turns into that facing over the first moments
rather than at once. Coming in faster than the capture ran up, its run-up plays faster at first (up to 1.4 times) and
slows to its own pace by the contact, so a sprinter does not brake the moment it starts over. Its body is out of the
way of collisions meanwhile. At the stretch's end the state fires
**Done**, and a Character's turning eases back in over half a second, so it turns back to where it is aimed instead of
spinning. Give the state no foot placement (**ikWeight** 0) and no foot locking: the feet are on the obstacle, not the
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
the ground as the game runs (Play or Simulate), beside its card:

- **grey**: where it has been over the last two seconds, with a short tick across it where it switched to another
  stretch of the captures;
- **cyan**: the path its Character wants, a third, two thirds and a whole second on, with a tick for the way it
  will face at each point and a cross at the last, its predicted position;
- **orange**: where the frames playing would take it over the same second.

Orange following cyan is a good match. Orange bending away is the database lacking what the character is asked to
do there: more captures of it, or lower path weights. Characters playing anything else draw no trails.
