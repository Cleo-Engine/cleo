# Motion Creator

Animate a character the way you would pose an action figure. Pick the character, lay a reference video over
the view if you have one, move the playhead to a frame and pull the figure's joints until it stands as it
should. Every bone keeps its length, elbows and knees only bend the way they bend, and the pose stays exactly
where you leave it: a **key** at that frame. Do the same a few frames on, and the Creator works out
everything in between, with overlapping action and a little life. The result is an ordinary clip, so the
Editor plays and retargets it like any imported animation.

The approach: a handful of poses per motion, with code doing the in-betweening.

The figure is the Editor's **mannequin** until you give it a [character](#characters) of your own: any
rigged model, dropped on the viewport, or a static one, which [Rig mode](#rig) gives a skeleton. Every humanoid
in a project that retargets from the mannequin, such as the Valley's knights, can play what you make on it.

Clip events (a `hit`, a `footstep`) are not made here: they belong to the clip, and the Editor's clip
player sets them. They survive every change you make to the motion afterwards.

Every change is one step of **Edit ▸ Undo** (**Ctrl+Z**; **Ctrl+Shift+Z** or **Ctrl+Y** redoes it). A whole
drag is one step.

## Getting started

A new motion opens with a card of three steps:

1. **Your character** — drop a `.glb`, `.gltf` (with its `.bin` and textures), `.fbx` or `.obj` (with its `.mtl`)
   anywhere on the viewport, or choose **Import a model…** in the toolbar's character list. Or keep the mannequin. A model with
   no skeleton opens in [Rig mode](#rig) to be given one.
2. **A reference video**, if you have one — drop an `.mp4`, `.mov` or `.webm` on the viewport, or choose
   **Import a video…** in the toolbar's video list. It is drawn over the viewport, see-through.
3. **Pose it** — drag a hand, a foot, the head or the hips. Move the playhead and pose again: each pose is a
   key.

**Got it** puts the card away for good. Anything dropped that is neither a model nor a video is refused with
a word on what to drop instead.

## Posing

The figure's **handles** are drawn over the character, over the reference video too: the hips (a square),
the chest, the head, the shoulders, the elbows, the hands, the knees, the feet and the toes. The figure's
left side is blue and its right side red. Hover one to see its name.

| Do | What happens |
|---|---|
| **Drag a handle** | The figure follows, every bone keeping its length. The frame under the playhead is posed: its key, or a new key made there. |
| **Drag a hand or a foot** | The arm or leg bends to put it there, the elbow or knee folding the way it folds. A limb already bent keeps its bend; a straight one folds as a body does. A foot keeps its angle, so its sole stays level. |
| **Pull a hand out of reach** | The collarbone and then the spine lean toward it, each only so far. Past that, a dashed line runs from the hand to the pointer: the figure is at its limit. |
| **Drag an elbow or a knee** | The upper arm or thigh swings about its joint, the forearm or shin riding along. With the hand or foot [pinned](#pins), the limb turns about the line to the pin instead. |
| **Drag the head** | The neck and the head tilt toward the pointer, each only so far; past that the chest follows. |
| **Drag the chest** | The spine bends, each bone only so far. Arms ride along; pinned hands stay. |
| **Drag a shoulder** | The collarbone turns. |
| **Drag the hips** | The body moves. See [The hips](#the-hips). |
| **Alt + drag** | Only the bone above the joint turns: the limb pivots there, rigid below, as an action figure's arm turns at the shoulder. A forearm or shin stops at straight. With **Rotate** on, Alt + drag pulls instead. |
| **Click a handle** | Picks it: the Pose tab shows it, and the gizmo of the viewport's switch appears on it (see below). |
| **Double-click a handle** | Puts what it moves back as the key before has it, or at rest. |
| **P** | Pins the picked hand or foot, or lets it go. |
| **Esc** while dragging | The pose goes back as it was. |
| **Drag empty space** | Orbits the view; right-drag pans; the wheel zooms. |

While the motion plays the handles fade; pressing one stops the playback on that frame and poses it.

### Move and Rotate

The switch top-right of the viewport, after **Stage**, says what the picked handle's gizmo
is and what a drag on a handle does. **W** and **E** switch it too; the choice is kept.

| Switch | The gizmo on the picked handle | A drag on a handle |
|---|---|---|
| **Move** (**W**) | Arrows on the world's axes, and a square for each plane: drag one to pull the joint along that axis or across that plane, the figure following as a handle drag has it. On the hips it moves the body, and the bar about the feet follows. | Pulls the joint, as in the table above. **Alt** turns the bone above it. |
| **Rotate** (**E**) | Rings on the joint's bone, in its own axes: a twist the handles cannot give (a palm turned up, a head tilted). | Turns the bone above the joint, as **Alt** does in Move: the limb pivots there, rigid below. **Alt** pulls it instead. |

Either way the frame under the playhead is posed (its key, or a new key made there), as one undo step.

### The view

Drag empty space to orbit, right-drag (or middle-drag) to pan, and the wheel zooms.

- **Reset the camera** (the house, beside the switch) puts the view back where it starts: in front of the
  figure, a little above it, the whole figure in view.
- **Frame** (**F**) frames the whole figure again from the side you are looking from.
- **Split the viewport** (the layout menu beside the house) shows the figure in two or four views at once, as
  Studio's scene editor does. The view you click is the one you work in: posing, the gizmos and the rig tools
  work in any view. The first view is the **main view**, the stage camera: the video over or behind the scene,
  [Look through](#camera), the calibration and the [face picture](#show) belong to it and show nowhere else.
  The others each have a camera of their own, picked in their corner: **Perspective** orbits the figure like the
  main view, **Front**, **Back**, **Left**, **Right**, **Top** and **Bottom** look straight along an axis
  (drag to pan, the wheel zooms). **Frame** frames the figure in the view you work in. [Map mode](#map) and Look
  through show one view while they last, and the split comes back after.

Either one ends [Look through](#camera): the view no longer looks through the video's camera, though the
camera itself is kept.

### Pins

A pinned hand or foot stays where it is while the rest of the body moves: plant a foot and crouch over it,
put a hand on a ledge and lean. The pin is part of the pose and holds between keys too, so a foot pinned in
two keys does not slide between them. Pin with **P** or the Pose tab's **Pin**; drag a pinned hand or foot to
move its pin. A pin on a dead-straight limb also notes which way its knee or elbow folds, so a crouch over it
bends the knees forward.

### The hips

Dragging the hips moves the body over the feet: a crouch, a lean, a shift of weight. The feet stay planted
while you drag (a pinned foot always does), and the hips stop where a leg runs out of reach rather than lift a
foot off the floor. When you let go, a small bar asks what the feet were meant to do:

- **Stay planted** — the hips moved over the feet. This is how the drag left them.
- **Move with the body** — the whole figure moved, feet and all.

Switching re-poses the same drag; **Ctrl+Z** still takes back the whole drag. **Always** stops the question
and keeps your answer (**Pose ▸ Advanced ▸ Hips drag** asks again).

### Show me the figure

The figure's bones are found by their names (Mixamo, Unreal, Rigify, 3ds Max Biped, VRM, Character Creator
and Daz names are all known), and what the names do not give away by the skeleton's shape: the hips are where
the legs and the spine meet, the feet the lowest ends, the head the highest. When a character's hands, feet
or hips still cannot be found, a bar over the viewport offers **Show me the figure**: click the hips, the
head, a hand, the other hand, a foot and the other foot, and the Creator works out the rest. Until then such
a character is posed joint by joint, without pins or mirroring. **Pose ▸ Advanced ▸ Forget what I showed**
undoes it.

## Timeline

The **Timeline** tab, under the viewport beside Assets and the Console, lays the motion out in time. The
playhead is the frame the figure shows, and the frame a drag poses.

| Do | How |
|---|---|
| **Play** | The [transport](#transport)'s play button, or **Space**. |
| **Go to a frame** | Click or drag on the ruler, or click the keys' track. |
| **Pose a frame** | Go to it and drag the figure. On a key the key changes; between keys a key is made there, holding the figure as the motion had it. |
| **Go to a key** | Click it. The figure shows its pose, ready to change. |
| **Retime** | Drag a key. Keys snap to frames (a reference video's own frames, when it has them); the first key stays at 0. |
| **Pick several keys** | **Ctrl** + click (**Cmd** on a Mac) adds a key to the picked ones, or takes it out. Dragging one of them retimes them all by the same time; **Delete** deletes them all. |
| **Key this frame** | Makes a key at the playhead, holding the figure as it is there. Double-click the track does the same where you click. |
| **Use a library pose** | Drag it from the [Library](#library) onto the track. |
| **Delete a key** | **Delete**, or **Delete** beside it. The last key cannot go. |
| **Zoom** | The wheel, about the pointer; **−** / **+**, or **Fit**. |
| **Pan** | A right-drag along the timeline, a sideways swipe or **Shift** + wheel. |

The timeline always runs a second past the last key (two seconds at least), so there is room to go on, and
to the end of the reference video when that is later. Between keys the figure shows the plain blend of the
keys around it; the playing motion adds the overlap and the life on top.

With a [reference video](#video), the **Video** lane under the ruler lays the clip along the motion: a strip of
its frames and, under them, its sound. Footsteps and impacts show as spikes, often the quickest way to time a
contact. Drag the strip to slide the video along the motion; drag either end to trim it. A [face video](#face)
has a **Face video** lane of its own under it, slid and trimmed the same way.

Once the clip is [analysed](#analysis), the **Motion energy** lane draws how much the subject changes from
frame to frame: the curve dips where the action holds or turns. A yellow mark at a dip is a key-pose
candidate (click it to go there), a shaded stretch is held frames, and a red line is a cut. With
[tracks](#tracking), a tracked foot's contacts show along its bottom, and a dot marks where a tracked hand or
head turns.

**Easing** — shows how the motion eases into each key: under the keys, the blend from the pose before, drawn
across the gap (a step is a hold, a bump over the top line an overshoot, a wobble a spring), and one lane
per [part](#parts). The picked key's **Key**, **Blend** and **Parts** sections then show beside the track.

### Transport

The row at the top of the Timeline plays the motion. Left to right:

| Button | Does | Key |
|---|---|---|
| **To the start** | The first frame (of the loop range, when one is set). | **Home** |
| **Back one frame** | One frame back: the reference video's own frame, else one at the bake rate. **Shift** goes ten. | **,** or **←** |
| **Play / Pause** | Plays the motion, the video with it. Pressing a joint while it plays stops it on that frame. | **Space** |
| **Forward one frame** | One frame on. **Shift** goes ten. | **.** or **→** |
| **To the end** | The last frame. | **End** |
| **Loop** | Playback wraps at the end; off, it stops there. | |
| **Speed** | 0.1× to 2×: slow it down to read a fast action. | |

**J**, **K** and **L** shuttle: **L** plays forwards and doubles the speed with each press, **J** does the same
backwards, and **K** stops. **I** and **O** set a loop range at the playhead (its start and end); the range
shows under the ruler, and its button beside the transport plays the whole timeline again.

The timecode is minutes, seconds and the frame within the second. With a reference, the video's own frame
number follows it.

### Key

The picked key's **Pose** and its **Time** in seconds, and **Delete**. Without Easing, only its time.

### Blend

How the motion arrives at the picked key from the one before (with **Easing** on). Click a blend on the Easing lane, or pick
its key. Pick a **Preset**, then shape it:

| Preset | Feels like |
|---|---|
| **Linear** | Mechanical, constant speed. |
| **Ease in-out** | The default: starts and stops softly. |
| **Ease in** | Accelerates into the pose, as in a strike landing. |
| **Ease out** | Leaves fast and settles. |
| **Cubic** | A stronger ease in-out: a slow start, a fast middle and a soft stop. |
| **Anticipate** | Winds up away from the pose before moving into it. |
| **Overshoot** | Goes a little past the pose and comes back. |
| **Spring** | Swings past the pose and settles in a few wobbles. |
| **Bouncy spring** | More swings, less damping. |
| **Hold (snap)** | Stays on the previous pose and snaps at the key. |

Each kind edits its own way:
- **Curves (bezier)** — drag the two handles. A handle above the top line makes the motion overshoot, and
  one below the bottom line makes it wind up first.
- **Springs** — **Swings** is how many times it swings across the blend; **Damping** is how fast it settles.
- **Free-form** — turns any curve into keys to draw by hand: drag a key, double-click to add or remove one.

An edited curve shows as **Custom**. **Save as preset…** keeps it, by name, for every motion; it then
appears under **Saved** in the preset list. **Apply to all** gives every blend of the motion this curve.
**Delete preset** removes a saved preset; blends that use it keep their curve.

### Parts in a key

The key's **Parts** section: how one part (**Part**) arrives at this key. **Override** gives the part a
blend of its own for this key only — its **Curve**, **Offset**, **Overlap** and **Life**, the same fields
as the part's [defaults](#parts) — and off, the part inherits again. The first key has no blend into it,
so it overrides only the timing. **Apply to all** gives every key this override of the part.

## Pose

The **Pose** tab is the figure at the playhead: the key there, or (between keys) the figure as the motion
has it, which a change turns into a key. When the frame uses a [library pose](#saved-poses) the tab says
so: changing it here gives the frame its own copy.

### Joint

The handle picked in the viewport:
- **Pin** — the hand or foot stays where it is while the body moves; **Pinned** lets it go. (**P**)
- **Reset** — what the handle moves, back as the key before has it, or at rest. (Double-click the handle.)
- **Copy to other side** — the other side's limb posed the same, mirrored.

### Frame

The whole figure at the playhead:
- **Mirror pose** — left and right swapped: a left-foot-forward step becomes the right-foot one. Arms and
  legs swap, the spine, neck and head turn the other way; the hips' travel and the pins reflect with it.
- **Copy previous key** — the pose of the key before.
- **Reset to rest** — every joint back at rest, every pin let go.
- **Save to library…** — keeps the figure as a [library pose](#saved-poses), for every motion on this
  character.

### Advanced

The numbers behind the handles, and how a drag behaves:
- **Rotation** — the picked handle's bone as its turn from rest, in degrees about its own X, Y and Z axes.
  For the hips, **Move X/Y/Z** is the body's travel in metres.
- **Pinned hands and feet** — each pin's place (**Pin**), **Hold rotation** (the hand or foot keeps the turn
  you give it, whatever the arm or leg does: a blade at one angle, a foot flat; its **Turn** sliders), **Point
  the elbow** / **Point the knee** (the joint bends toward a point: elbows out, a knee over the toes), and for
  a hand **Grip with the other hand** (a two-handed hold: it rides the other hand on every frame, between keys
  too; **Grip** shifts the hold).

**Natural limits** — on, drags keep elbows and knees bending one way only (straight to about 150°) and turn
the spine, neck, head and collarbones only so far. Off, a drag goes wherever it is pulled. The rotate rings
and the sliders are never limited.

**Stretch bones** — on, a dragged joint goes exactly where it is pulled and the bone above it stretches:
squash and stretch, baked as translation keys and reaching the Editor with the clip.

**Chain** — **The figure's own** pulls each handle as above; a number bends exactly that many bones above
the dragged joint instead, the way the old drag did.

**Hips drag** — what dragging the hips does with feet that are not pinned: **Ask each time**, **Feet stay
planted** or **Feet move with it**.

**Finger handles** — handles on the fingers and every other small joint too.

**Show me the figure…** — name the hips, the head, the hands and the feet by clicking them (see
[Show me the figure](#show-me-the-figure)). **Forget what I showed** goes back to what the names and the shape
give.

## Video

The **Video** tab links a video to the motion, to pose over filmed action: a person or an animal doing the
move, a phone clip, a slow-motion take. It is drawn on top of the viewport, see-through, with the figure's
handles over it, and plays with the motion frame for frame. Go to the frame where the action turns and pull
the figure onto the actor. The camera orbits freely: line the view up with the filmed subject by eye, or
match it exactly under [Advanced](#camera). [Map mode](#map) puts the video beside the figure instead, to link
the figure's joints to it and fit the figure to the actor.

The clip is kept in the library, under **/Video**; it stays in the Creator and is never sent to the Editor.
A motion keeps only which clip it uses and how its time lines up.

### Video

**Load video…** adds a file: an `.mp4`, `.mov`, `.mkv` or `.webm` whose video the browser can decode (H.264,
HEVC where the graphics card has it, VP8, VP9 or AV1; not ProRes or DNxHD). A file dropped on the viewport,
and the toolbar's video list, do the same. Its size, frame rate, length and codec show under its name.
**From the library…** uses a clip already there; opening a clip in the Assets tab links it to the open
motion. **Replace…** links another file and **Unlink** stops using one (the clip stays in the library).
**Film…** films a clip with a camera on this computer, with its microphone's sound when there is one: the
camera's picture shows in the tab (as a mirror; the clip is filmed as the camera sees it), **Record** starts,
**Stop** keeps the clip in the library and links it, and **Discard** drops it.

The first time a clip is opened its frames are read (where each one falls in time), and the Timeline's
thumbnails and sound are made and kept with it. A phone often records at a **variable frame rate**: its frames
are unevenly spaced. The tab says so, and every frame is then placed at its own time, so stepping and
snapping still land on real frames.

### Display

How the video is drawn in the viewport:
- **On top** draws it over the 3D view, see-through, at its **Opacity**; the figure's handles stay over it.
  **Behind** draws it behind the character, wherever nothing else is (the floor is hidden). **Hidden** hides
  it.
- **Opacity** — how much of the video shows over the figure.
- **Mirror** flips it left to right, for footage of the other side.
- **Difference** draws the difference of the two pictures instead: where the character covers the filmed
  body exactly it goes dark, so a pose can be matched by making the silhouette disappear.
- **Sound** plays the video's sound while the motion plays forwards at up to twice real speed.

### Tracking

**Links** tie the figure's joints to the video: a joint, and where it is on the frame. Make them in
[Map mode](#map), which puts the figure and the video side by side, then let the tracker follow each one
through the clip, and fit the figure to them.

The tracker uses no AI. Each point's small window is matched from frame to frame by the Lucas–Kanade
method, coarse to fine, and every step is checked by tracking back to where it came from. A point that
does not come back (hidden behind a leg, blurred) is lost there rather than guessed on.

- **Map** turns on [Map mode](#map) (**M**).
- **Track** follows the links through the clip in the background, from every frame each one was set on. A
  link moved since it was followed says *changed: track again*, and the next **Track** follows only the
  links that changed. The clip's frames are kept after the first run, so that is quick. **Stop** ends a run.
- Each link's row names its joint, which you can change, says how much of the clip it was followed through
  (and a foot's **contacts**), and **Remove** deletes it.
- **Fit this frame** and **Fit every key** pose the figure onto its links: see [Fit](#fit). **Place the body
  first** — on, a fit first moves and turns the whole figure to where its trunk's links put it; off, the figure
  stays where it stands and only its joints move.
- **Plant feet** sets the foot's IK goal in every key inside one of its contacts, where the linked ankle's
  ray through the video's [camera](#camera) comes down to the foot's standing height. A pose another key
  shares is copied for the key first.
- **Show the tracks** draws the links over the video on top of the 3D view, each with a short trail of where
  it was and will be. Pick a joint, **Add point**, and click it on the frame to link it there. **Suggest**
  offers the subject's furthest points on the frame (head, hands, feet, a tail: the ends of its silhouette,
  for animals too); click one to link it.

A foot's contacts are where it stays still, planted, and show on the Timeline. A hand's or the head's turns
are where it reverses: extremes worth a key.

The links belong to the clip and are kept with it, whichever motion uses it, by the joint's humanoid name, so
another character posed against the same clip finds them on its own joints. Tracks made before links were
joints keep their meaning: a Left foot track is the left ankle's link, a Head track the top of the head's.
Linking, moving or removing a link is a step of **Ctrl+Z** like any other edit.

### Advanced

Lining the video's time up with the motion's, how its picture is decoded, matching the stage camera to the
one that filmed it, and reading the clip.

#### Timing

How the video's time lines up with the motion's. The motion's timeline is real time.

- **Filmed at** — the rate the camera filmed at. It is the file's rate for ordinary footage; for slow motion
  it is higher (a phone's 240 fps clip is stored at 30). The motion then runs at real speed, and a slow-motion
  clip lies stretched out on the Timeline. **Real speed** sets it back to the file's rate.
- **Offset** — the video's time at the motion's start. **Start here** makes the frame at the playhead start
  the motion. Dragging the Video lane does the same thing by hand.
- **In · out** — the stretch of the video used, in its own seconds. **Trim here** moves the nearer end to the
  playhead. Dragging the lane's ends does it by hand.
- **Motion** — the motion's bake rate. **Match video** bakes the motion at the video's real-time rate (the
  rate it was filmed at), so every frame of the footage has a frame of the clip.
- **Keys snap to the video's frames** — keys dragged on the Timeline, and the transport's frame steps, land on
  the video's own frames; off, on the bake rate's.

#### Picture

How the video's frame is shown and decoded.

- **Film gate** — darkens the viewport outside the video's frame.
- **Decode at** — the width the video is decoded at for the viewport. A smaller size plays a 4K clip smoothly.

The video is always shown whole, as large as fits the viewport.

#### Analysis

**Analyze** reads the whole clip in the background, frame by frame at a small size, and keeps what it
finds with the clip. It uses no AI: every step is ordinary image arithmetic, so what it finds can be
checked by eye.

- **Key poses** — the subject's motion energy (how much its pixels change from the frame before) falls
  where the action holds or turns: a contact, an extreme, the top of a jump. Its dips, ranked by how deep
  they are against the curve around them and kept a little apart, are the **key candidates**. **Key
  sensitivity** offers fewer, surer ones or more. **Add keys at candidates** makes a key at each, holding the
  figure as the motion has it there, ready to pose against its frame.
- **Held frames** — a frame no different from the one before. When most of the clip holds every other
  frame the tab says **animated on twos** (or threes): the drawings change at half the frame rate.
- **Cuts** — a jump in the frame's brightness histogram far beyond the clip's usual change: a shot
  change, where the clip probably wants trimming.
- **Subject** — with a still camera, the empty scene is each pixel's median over many frames (anything
  that moves covers a pixel in fewer than half of them), worked out per shot. What differs from it, in
  brightness or colour, cleaned of specks and holes, is the moving subject, and its largest region its box.
  **Show its box** outlines it over the video. **Crop** zooms the Over display onto it: **Subject** onto
  everywhere it goes (a still crop), **Follow** onto it frame by frame (the same size throughout, so it never
  pumps). Looking through the camera and Behind always show the whole frame.

A clip filmed with a moving camera has no still background: the tab warns that the subject's box is then
unreliable. The key candidates still come from the whole frame's energy.

#### Camera

The camera the video was filmed with, as the stage's camera.

- **Look through** frames the viewport as the video: the reference camera's place, roll and lens, with the
  video's frame filling the film gate. Orbiting still works and moves the view, not the camera.
- **Set from view** makes the view as it is now the reference camera: orbit until the grid lies on the filmed
  floor and the character stands where the subject does, then set it. Without a camera yet, Look through
  starts from the view.
- **Lens** — the focal length, on the chosen **sensor** (a phone's is usually quoted as a 35 mm equivalent:
  use Full frame). A frame filmed upright takes the sensor's long side.
- **Turn** turns the camera about the subject, so it faces another way in the shot.

The line under the lens reads the camera back: its field of view, tilt, roll and height over the ground.

#### Calibrate

Solves the camera from lines drawn on the frame, with no guessing by eye. **Show the lines** draws them over
the video:
- the **red** lines go along one direction of the filmed floor (tile edges, a road, the foot of a wall), the
  **blue** along the direction square to it. Each pair is dashed on to where it meets: its vanishing point.
  The yellow dashed line is the horizon they give.
- the **white cross** goes under the subject's feet: the world's origin, where the character stands.
- the **green mark** goes on top of the subject's head, straight above the cross: with its **Height** it sets
  how far away the camera is. **Ruler** instead takes two points on the floor a known **Length** apart.

**Two axes** solves the lens too, from where the two pairs meet. When one direction of the floor runs
straight across the frame (a shot square to a wall), its lines never meet: use **One axis + lens**, give the
lens, and draw the blue lines along the floor going away and one red line across it (for the roll).

The camera follows every drag, and is set when the drag ends. The line under the switches says what was
solved, or what is wrong (lines that never meet, a cross above the horizon).

#### Match pose

Solves the camera from the character itself. Pose the figure as the subject is in the frame, pick a
joint, **Pin**, and click where that joint is in the video; do the same for four joints or more, spread over
the body. **Match the camera** finds the camera that puts each joint on its pin. **Solve the lens too**
frees the lens as well (five pins or more). **Show the pins** draws them, each with a line to where the
camera puts its joint; the error in pixels follows the button. [Map mode](#map)'s **Match camera** does the same
from the links on the frame at the playhead.

## Map

**Map mode** (**M**, or the link button beside the toolbar's video list) splits the viewport in two: the
figure on the left, posed at the playhead as always, and the video's frame on the right, whole and opaque. You
tell the Creator where each of the figure's joints is on the video: pick a joint on the figure, then click
where it is on the frame. Drag the divider to share the width; **M** or **Esc** (with no joint picked) ends
it.

- **Pick a joint, click its place.** The joint's link appears on the frame as a dot in the joint's colour,
  its handle on the figure wears a ring of the same colour, and a line runs from one to the other across the
  divider. The next joint that has no place on this frame is then picked, in the order the figure is
  mapped: hips, chest, head, shoulders, elbows, hands, knees, feet, toes. The head's link is the **top** of the
  head, where its handle sits.
- **Correct it on any frame.** Step to a frame where a dot has slipped and drag it into place: that frame is
  set by hand, and the link is followed again from it on its own, a moment later. **Alt-click** a dot to take
  back what was set on that frame. Clicking a dot picks its joint on the figure.
- **The frame** zooms about the pointer with the wheel; a right or middle drag moves it about, and the last
  button shows the whole frame again. It is decoded as sharp as it is shown. It is never mirrored here: what
  you click is where the camera saw it.
- Posing goes on as usual on the left: drag a handle, the Move and Rotate switch, pins.

The buttons over the frame:

| Button | Does |
|---|---|
| **Track** | Follows the links through the clip (in Map mode a changed link is followed on its own). While it runs it shows its progress; click it to stop. |
| **Suggest** | Offers the subject's furthest points on the frame; click one to link the picked joint there. |
| **Match camera** | Finds the video's camera from the links on this frame: pose the figure as the video shows it first, with four links or more spread over the body (six or more also solve the lens). It then looks through it. |
| **Look through** | The figure seen from the video's camera, as the frame beside it. |
| **Fit this frame** | Poses the figure at the playhead onto its links; see below. |
| **Fit every key** | The same in every key inside the video, as one undo step. |
| **Unlink** | The picked joint's link goes, on every frame. |

### Fit

Fitting poses the figure so each linked joint lands on its point, as the video's camera sees it, the way a
drag poses it: every bone keeps its length, elbows and knees bend only the way they bend, and the frame is
keyed if it was not. It needs the camera: **Match camera**, or [Calibrate](#calibrate) or
[Set from view](#camera) in the Video tab.

- First the whole figure is placed: where it stands, how far from the camera and which way it faces, so its
  trunk lands on its links (**Video ▸ Tracking ▸ Place the body first**). How far away it stands comes from
  its size in the picture, so a character built unlike the actor stands a little nearer or further.
- Then each joint goes onto its point: the chest bends the spine, the head the neck, an arm or a leg with
  its elbow or knee and its hand or foot both linked is solved at once. A pinned foot linked to the video
  moves its pin along the floor.
- What a camera cannot see is depth: how far in front or behind a joint lies stays as the pose had it. Orbit
  to the side and drag a hand forward if it should reach toward the camera.

**Fit every key** copies a pose other keys share (or one from the library) for each key first, and leaves a
key with fewer than two points on its frame as it was.

## Face

The **Face** tab gives the motion a face: what a filmed face does, read into face curves that the motion's clip
carries, so a character's face plays them with the body. The face has a video of its own, apart from the body's
[Video](#video): a close-up of the face, filmed or recorded live, while the body follows a wide shot. The face
tracker scores the 52 standard face channels (`jawOpen`, `eyeBlinkLeft`, `mouthSmileRight` ...) on every frame,
and each channel that moves becomes a curve. Every face that maps the standard channels plays them on its own
morphs and bones (see [Faces](../studio/faces.md)). A face lit from the front, filling much of the frame, reads
best.

The face video is never drawn behind the character: its frame shows **beside the head** in the main view, a
short line to the face, so the face and the picture it copies are seen side by side (see [Show](#show)). On the
Timeline it has a lane of its own, **Face video**, under the body's: drag it to slide the face along the motion,
drag either end to trim it.

### Video

The clip the face is read from. **Load video…** adds a file, **From the library…** uses a clip already there,
**Film…** films one with this computer's camera from the playhead (it is placed so its first frame is there),
**Replace…** links another file and **Unlink** stops using one: the clip stays in the library, and the face read
off it stays on the motion. Its size, frame rate and length show under its name.

### Live

The face from the camera, as it happens: the character on the stage takes the camera's face every frame, to try
an expression or rehearse a line.

- **Start camera** turns the camera on (the browser asks first, the first time); **Stop camera** turns it off.
  The picture beside the head shows the camera while it is on, as a mirror. **Face found** says the tracker sees
  a face; with none, the face eases back to rest.
- **Record** makes a take: the motion plays from the playhead, so you can act against the body, and the camera
  films with its microphone's sound. **Stop** keeps the clip in the library as the face video, placed where the
  take started, with what was read during it, so it is not read again; the face goes on the motion with the
  settings of [Read](#read), and a motion of one key gets a second at the take's end.
- **Rest now** takes the face as it is now as its rest, taken off every channel; **Auto** finds the rest by itself
  (each channel's quietest value so far).
- **Strength** scales every channel after its rest is taken off; **Smoothing** steadies the face, quick moves
  such as blinks staying quick; **Swap sides** swaps left for right.

### Read

- **Read the face** — reads every frame from the clip's in point to its out point, then puts the curves on the
  motion. The reading is kept with the clip, so the settings below reshape it at once, without reading the
  video again. **Read again** reads it anew (after the clip's stretch grows, say); **Stop** ends a reading.
  A motion of one key gets a second at the clip's end, so it lasts as long as the face.
- **Use on this motion** — on, the motion's clip carries the face's curves; off, they are taken off.
- **Strength** — scales every channel, after its rest is taken off: above 1 exaggerates the face.
- **Smoothing** — steadies the curves. Holds calm down while quick moves such as blinks stay quick, and the
  curves do not lag behind the video.
- **Detail** — how closely the curves follow the reading: lower keeps fewer keys.
- **Swap sides** — left for right: for a mirrored recording, or when the sides come out swapped.
- **Rest** — the face at rest, taken off every channel: **Auto** takes each channel's quietest values in the
  clip, **This frame** the face on the frame at the playhead, **None** nothing.

When the face video moves on the timeline after the face was placed, the section says so; **Place again** puts
the face where the clip is now. On the stage, a character with morphs shows the face with the motion: its face
blinks and looks only as the clip does.

### Show

- **Beside the head** — the face video's frame next to the character's head, in the main view, on the frame of
  the playhead. It follows the head as the figure moves and the view turns.
- **Size** — how tall the picture is, in heads on screen.
- **Side** — **Auto** puts it on the side of the head with more room in the view; **Left** and **Right** keep it
  on one side.
- **Sound** — the face video's sound while the motion plays.

### Wrinkles

A character's skin can crease as its face moves: a second normal map, with forehead lines, frown lines and crow's
feet, faded in over the head's own where the face moves, region by region (see [Faces](../studio/faces.md)). The
wrinkles belong to the character, not the motion: every motion played on it wrinkles, and Studio gets them with it,
as a face that is the standard one plus these maps, the default face of its skeleton.

| Field | Meaning |
|---|---|
| **Wrinkle map** | The wrinkled normal map, in the same layout as the head's own. One found among the files the character was added with (named like a wrinkle normal map) is used at once. |
| **Upload map…** | Use an image file as the wrinkle map; **Upload regions…** does the same for the region mask. They are kept with the character. |
| **Generate** | Make a wrinkle map from the character's face shapes: soft folds wherever a shape squeezes the skin, across the squeeze, over the head's own normal map. It also bakes the region mask, if there is none. Simpler than a painted map, but it needs nothing else. **Generate again** makes it anew. |
| **Bake regions** | Make the region mask from the face shapes: each region where its controls move the skin. |
| **Regions** | The region mask: red, green, blue and alpha each mark a region. None: one region everywhere. |
| **Over** | The material whose normal map the wrinkles go over: the head's. **Any normal map** puts them on every part the face moves. A head without a normal map gets a flat one, so it can wrinkle. |
| **Strength** | Scales how much each region creases, 0 to 2. |

Under them, each region lists the face controls that crease it (`browInnerUp` lifts the forehead lines); **Add a
control…** adds one, and its cross takes it away. A character without face shapes (the mannequin) cannot wrinkle.

### Where the face goes

The face goes to Cleo Studio with the motion: **File ▸ Save as Asset…**, and its clip carries the curves (see
[In the Editor](#in-the-editor)). The face also arrives as a clip of its own, named after the motion with
` face` added, for a face to play alone.

**File ▸ Download animated character (.glb)** writes the character with this motion as one `.glb`:
its meshes, materials and skeleton as its files have them, its morphs, and one animation that moves the bones
and the face, the face as morph weights sampled at the motion's frame rate. It opens in a 3D package, a viewer
or another engine, and Studio imports it as a model with its clip.

## Library

The **Library** tab holds what the motion can borrow.

### Clips

With a [character](#characters), the clips its file carries. Click one to play it on the figure.

| Control | Does |
|---|---|
| **Click** | Play the clip. **Frame (s)** scrubs it. |
| **Use this frame** | A key at the playhead with the clip as it is at that frame. |
| **Back to the motion** | Stop playing the clip. |
| **Hide** / **Show** | Keep the clip out of the Editor, or send it again. |
| **Rename** | The name the clip has in the Editor. |
| **Delete** | Remove the clip from the character. The uploaded file keeps it. |

### Saved poses

Poses kept for this character (the mannequin's, or yours). They are **Pose assets** in the shared library,
under `/Poses` in **Assets**, and they reach the Editor as Pose assets. A pose marked with a chain link is used
by this motion.

- **Apply to this frame** — the pose on the frame at the playhead (a key is made there if there is none). The
  key follows the library pose until it is changed here, which gives it a copy of its own. Dragging a pose
  onto the Timeline puts it at that time.
- **Save this frame…** — keeps the figure at the playhead as a new library pose.
- **Update from this frame** — sets the picked pose to the figure at the playhead: every motion on this
  character that uses it follows.
- **Rename** and **Delete** act on the library; a motion that used a deleted pose keeps its copy.

Opening a Pose asset from **Assets** switches to its character and picks it here.

## Feel

The **Feel** tab shapes how the motion moves between its keys.

### Feel

How the joints move between the keys.

- **Overlap** — each joint further from the hips trails by this many seconds, so the body leads and the head
  and hands follow. A one-shot clip runs a little past its last key so every joint arrives.
- **Life** — a seeded drift on the spine, neck, head and arms, so a held pose looks alive.
- **Life rate** — how fast the drift moves.

### Clip

**Loop** bakes the clip to loop. A loop should end on the pose it starts on: when it does not, the tab says
so, and **Close the loop** gives the last key the first key's pose. **Frames per second** is the rate it is
baked at: a common rate, the NTSC ones included (23.976, 29.97, 59.94), or any rate from 10 to 240.

**File ▸ Download .anim** writes `<name>.anim.json`, which holds the clip and the skeleton it was made on, and
a `.motion.json` sidecar that regenerates it, both named after the project.
**File ▸ Download animated character (.glb)** writes the character with the motion as one file (see
[Where the face goes](#where-the-face-goes)).
**Assets ▸ Import** reads a `.motion.json` back as a new motion, to edit it again.

### Advanced

**Seed** picks another take of the life. **Parts…** opens the [Parts](#parts) tab.

## Parts

The **Parts** tab (open it from **Feel ▸ Advanced ▸ Parts…**, or its tab) groups the bones into body parts that each arrive at a pose their own way. A new motion
starts with **Body**, **Left arm**, **Right arm**, **Left leg** and **Right leg**: every joint goes with its
nearest humanoid bone, so the fingers follow their hand and the toes their foot. Until a part is given a
blend of its own it follows the keys' blends exactly, and the clip is the same as with no parts at all.

**Parts** — the list. Click one to select it; the swatch sets its lane colour on the Timeline (with
**Easing** on); **Rename** and **Delete** act on it (a deleted part's bones follow the keys' blends again).
**+ Part** adds an empty part; **Reset to defaults** brings back the five default parts and drops every key's
overrides of parts.

### Membership

The selected part's bones, grouped by body part (**Every bone** for the rest). Switch a bone on to move it
into the part: a bone belongs to one part at most.

### Defaults

How the part arrives at every key, unless a key overrides it:


| Field | Meaning |
|---|---|
| **Curve** | The blend curve the part follows into each key, instead of the key's own: the legs **Linear** while the arms **Spring**. |
| **Offset** | Seconds the part arrives late (positive) or early (negative) against every key: the arms a beat behind the body. A one-shot clip plays on until a late part has arrived. |
| **Overlap** | The part's own overlapping action, in seconds per joint, instead of the motion's (**Feel ▸ Overlap**). |
| **Life** | How much of the motion's **Life** the part takes: 0 holds it exactly still, 2 doubles it. |

A field shown dim is inherited; the reset button beside one that is set inherits again.

## Characters

Any model can be posed: an `.fbx`, `.glb` or `.gltf` (with its `.bin` and textures when it has separate
ones), or an `.obj` with its `.mtl` and textures, which is always static and so always rigged here. Drop it on the viewport, choose **Import a model…** in the toolbar's character list, or use
**Assets ▸ + Add ▸ Character…**; a [review](#adding-a-character) shows what it holds first. It is stored in the shared library under `/Characters`. A rigged model is posed
at once; a static one (no mesh bound to a skeleton) opens in [Rig mode](#rig), which gives it one. Every part of the model shows: the skinned meshes with their material maps (an FBX's
embedded textures included), and the parts that are not skinned, such as eyes, hair, armour or a held prop,
which move with the bone they hang from. A model authored in centimetres is shown at a hundredth, so it stands
at a human height; poses and the clip stay in the model's own units.

The toolbar's character list picks what the motion animates: the **Mannequin**, or any character in the
library. The motion remembers its choice, and its poses and baked clip use that character's skeleton. Its
humanoid bones are found by name or by shape ([Show me the figure](#show-me-the-figure) when neither works); a
skeleton that is not a humanoid at all (a tail, a crane) is still posed, joint by joint. A motion whose
character has left the library plays on the mannequin.

A character's poses are [library poses](#saved-poses) for it. (A character saved by an older Creator kept a
pose list of its own: the first time it opens, each of those poses becomes a library pose.)

### Adding a character

A model is read first and shown in a review, as Studio reviews a model it imports; nothing is stored until **Add**.
Its progress shows in the progress popup, as a Studio import's does: reading the model, waiting for you, making
materials, saving to the library and loading it on the stage. The Creator stays in use meanwhile.

| Field | Meaning |
|---|---|
| **Name** | What the character is called here and in Studio. The file's name to start with. |
| **Folder** | Where it goes under `/Characters`. A folder that does not exist yet is made. |
| **Model** | What the file is: a rigged model (its bones, posed at once) or a static one (rigged here, in [Rig mode](#rig)), with its meshes, materials and face shapes. |
| **Clips** | The clips the file carries. An unticked clip stays with the character but is not sent to Studio. |
| **Materials** | The model's materials and the maps each one draws. A map the file names but the upload lacks is marked missing: **Select images…** adds it. |
| **Make materials** | Make a [Material asset](#materials) of each of the model's materials, under `/Materials/<character>`: the character wears them, they can be edited here, and they go to Studio with it. On by default. |
| **Wrinkles** | Wrinkle maps found among the files by their names (a wrinkle normal map, a wrinkle mask): the face creases with them. |

### From a Studio project

**Assets ▸ + Add ▸ From a Studio project…** makes a character of a model already in a linked Studio project, one
downloaded from an asset source or imported there, without importing its files again. The linked projects (see
[Studio projects](index.md#studio-projects)) are listed on the left, the picked one's models on the right, each with
its picture, whether it is rigged, its face shapes, the clips Studio holds on its skeleton and where it came from.
**Use** goes on to the same [review](#adding-a-character) as a file; a static model opens in [Rig mode](#rig).

The model is written as one `.glb`, the character's own file from then on: its meshes, its skeleton (bone for bone,
so its clips stay on the same skeleton in Studio), its face shapes and the clips Studio holds on that skeleton. Its
materials become [Material assets](#materials) exactly as Studio has them.

The character stays linked to the model. When the model changes in Studio, the viewport says so: **Update** writes
it anew, keeping the character's clips (by name), the materials it wears and its face; **Not now** keeps it as it
is until the model changes again. Its clips go back to the project it came from, but never its model or its
materials, which that project already has.

## Materials

The **Material** tab dresses the character in Material assets (`/Materials` in the Assets explorer) and edits them
with Studio's material editor. An edit shows at once on every part that wears the material, and is saved to its
asset a moment after it stops; it reaches Studio with the character.

| Section | What it does |
|---|---|
| **Character** | Each material the model's file names, and what its parts wear: *The file's own*, or a Material asset. **Make** turns the file's own into an asset and dresses the parts in it; **Edit** opens the one they wear below. |
| **Material** | The Material asset being edited, picked here or opened from the Assets explorer. **New** makes one (PBR). A material no part of the character wears is edited on a sphere beside the figure. |

**Assets ▸ + Add ▸ Material** makes a new material too; double-click one in the explorer to edit it here.

## Rig

**Rig mode** gives a model that came in without a skeleton its bones and its weights (how much each bone moves
each part of the mesh), so it poses and animates like any rigged character. A static model opens in it; the
toolbar's bone button, or **B**, switches it on and off for a character rigged here. While it is on, the figure
holds its rest pose, the Rig tab is in front, and **Ctrl+Z** takes back rig edits rather than the motion's.

The rig is the character's: it is saved with it in the library, and every motion on the character uses it.

### Model

First the model is stood the way a character stands: upright, facing you in the front view (toward +Z), in
metres, on the floor. Each change is made to the model itself, so everything after it (the skeleton, the
weights, Studio's copy) sees it that way.

| Field | Meaning |
|---|---|
| **Facing** | **Turn left** / **Turn right** turn it a quarter turn about the vertical, until its front faces you. |
| **Stand up** | How it lay as it came: **Lying, head toward the front** stands up a model made with Z up (many `.fbx` and `.obj` exports), the others any other way it lay. |
| **Units** | What one unit of the model is. **Found** reads it from the size: hundreds of units tall is centimetres, thousands millimetres. Say it when that guess is wrong. |
| **Stand on the floor** | Puts its lowest point on the floor and its middle over the origin, where Studio places it. |

The line under them gives its height and how many vertices it has. Vertices that were exact copies (an `.fbx`
arrives with three per triangle) are merged, and a model without normals is given smooth ones.

### Skeleton

Pick what kind of skeleton the model needs:

- **Humanoid** — two arms, two legs and a head, fitted from a few clicks. Its bones have Mixamo's names
  (`mixamorig:Hips`, `mixamorig:LeftForeArm`…), so every humanoid clip, retarget, ragdoll and foot IK in Studio
  knows them, and the mannequin's motions play on it.
- **Custom** — anything else (a tail, a creature, a lamp): it starts from one bone in the middle of the model, and
  you grow the rest.

A humanoid is fitted to **markers**. The view turns to face the model, and you click each point on it in turn:
the **Chin**, the **Groin**, then the left **wrist**, **elbow** and **knee**. The model's left is on your right.
Each marker goes inside the limb under the pointer, not on its skin. With **Mirror** on, each left marker is
copied onto the right side, and the chin and groin are kept on the model's middle line; switch it off to place
the right side too. Click a marker's name in the list to place it again, or drag a placed marker in the view.
**Fingers** chooses the hands: **None** (one bone each), **3** (thumb, index and middle) or **5**. **Make the
skeleton** fits the template: the trunk between the groin and the chin, the legs and arms through their markers,
the hands and toes out to where the mesh ends, each joint in the middle of its limb.

Then every joint can be moved:

| Action | Result |
|---|---|
| **Drag** a joint | Moves it. Shift-drag moves everything that hangs from it too. |
| **Ctrl-drag** from a joint | Grows a new bone from it, to where you let go. |
| **Delete** | Removes the picked bone: what hangs from it hangs from its parent. The root goes only when one bone hangs from it. |
| **Mirror** | Copies the picked bone and everything below it onto the other side of the body, with Left/Right (or .L/.R) names swapped; a copy already there is moved instead. |
| **Name**, **Parent** | Rename the picked bone, or hang it from another (never from one of its own). |
| **Centre in the limb** | A joint you let go goes to the middle of the limb, front to back along the view. |
| **Edit the markers** | Back to the markers, to move them and **Fit again**. |
| **Start over** | Removes every bone. |

The list shows the bones as a tree; click one to pick it, as in the view. A skeleton holds up to 100 bones.

As soon as there is a skeleton, the character can be posed: switch Rig mode off (**B**) and drag it like any
character. Until its weights are made (next), each part of the mesh simply follows the bones nearest it, which
creases badly where limbs are close.

### Weights

The weights say how much each bone moves each part of the mesh. **Make the weights** works them out: the model is
made solid, and each bone's reach is measured through it, so a bone only claims what it can reach along the body.
A thigh never takes the other thigh, an arm hanging by the side never takes the ribs, however close they are
through the air. Among the bones that can reach a vertex, the nearest gets the most, and the result is smoothed over
the mesh so joints bend in a curve rather than a crease. It runs in the background; **Cancel** stops it, and the
whole of it is one step of **Ctrl+Z**.

| Field | Meaning |
|---|---|
| **Quality** | **Draft**, **Normal** or **Fine**: how finely the model is measured. Fine keeps thin parts that nearly touch (fingers held together, a skirt over the legs) apart, and gives the fingers a finer measure of their own, more slowly. |
| **Make the weights** / **Make them again** | Works the weights out for the skeleton as it is. Moving or adding bones afterwards leaves the weights binding the mesh, and says they are worth making again. |
| Parts | A model of several parts lists them: each can follow its weights or one bone wholly (eyes, a helmet, a held sword). Takes effect when the weights are next made. |

The weights are saved with the character. Deleting a bone hands its weights to its parent.

### Brush

Where the weights bend badly, paint them. Switch the Rig tab from **Skeleton** to **Weights** (or press **V**):
the model shows the picked bone's weight as heat, red where it moves the mesh wholly, through yellow and green,
to blue where it does not move it at all. Pick the bone in the list under the brush, or **Alt-click** the model to
pick the bone that holds the most there. Then drag over the model:

| Field | Meaning |
|---|---|
| **Brush** | **Add** gives the bone more of what is under the brush (the other bones give it up, in proportion); **Remove** takes it away (to the other bones there, or to its parent where it was alone); **Smooth** evens the weights out with their neighbours. **Ctrl**-drag removes and **Shift**-drag smooths whatever the brush is set to. |
| **Radius (m)** | How big the brush is, in metres on the model; **[** and **]** shrink and grow it. |
| **Strength** | How far one dab goes, at the brush's centre (it falls off to nothing at its rim). |
| **Mirror** | Paints the other side of the body too, for the bone of the other side (Left for Right). |
| **Front faces only** | Leaves what faces away from you alone: painting a chest does not paint the back. |

A stroke is one step of **Ctrl+Z**. Paint at a held moment of the [test motion](#test-motion) to fix a bend where it
shows: the brush lands on the figure as it is posed. A stroke on the quick weights (before any are made) makes them
the character's own. Each vertex keeps at most four bones.

### The rigged model

Once its weights are made (or painted), the character is a rigged model in its own right. **Download .glb** saves
it as a skinned `.glb` (`<name>.rigged.glb`): the model as it stands here (upright, in metres, on the floor), its
skeleton with Mixamo's bone names, its weights and its own materials and textures, for a 3D tool or another engine.
The same file goes to Studio with the character (see [In the Editor](#in-the-editor)).

### Test motion

**Play** puts the figure through its range: arms up and bent, a reach forward, a kick with each leg, a bend and a
twist of the spine, a turn of the head, fists. Drag the slider to hold it at any moment; **Rest** stands it at
rest again. A figure that is not a humanoid bends each of its joints one way and then the other.

## In the Editor

**File ▸ Save as Asset…** keeps the motion in the shared library. Every change then reaches each [linked](index.md#studio-projects) project's
`/Creator/Motion` folder as an animation asset on the mannequin's rig. The rig is reused when the project
already has it, and added when it does not. The clip is linked to the rig, so every model on that rig, or
retargeted from it, lists the clip. Use it from an animator state, an action slot or a blend space like any
other. Its events are set there, in the clip player, and kept when the motion changes.
A motion with a [face](#face) carries its curves in the clip: the character's [Face](../studio/faces.md) plays them
with the body. The face also comes as a clip of its own, `<name> face`, for a face to play alone: from a script
with `face.play('<name> face')`, or held on a face layer while the body does something else.

Library poses reach every linked project's `/Creator/Poses` folder as Pose assets on their subject's rig, the IK
goals solved into the bones' rotations. Updating one here (**Library ▸ Update from this frame**) re-bakes every
motion on this character that uses it, and both reach the Editor.

### Additive clips

A clip played on an animator's **additive** layer (a recoil, a hit flinch, a breath) adds what it does relative to
its own **first frame**. Make the first key the neutral pose (no bone turned), shape the motion in the keys after
it, and end on the neutral pose again, so the layer adds nothing at either end. Keep **Life** at `0`: a drift
would be added too. A hit flinch from the front: neutral at `0`, the chest thrown back and the head lagging at
`0.08` s eased out, a small overshoot forward at `0.25` s, neutral again with a spring by `0.6` s; its left and
right versions are one **Mirror** apart. The Sandbox's hit reactions are made this way (see
[Sandbox: hit reactions](../studio/sandbox-example.md#hit-reactions)).

A character reaches every linked project's `/Creator/Characters/<name>` folder by itself, with no save step. Its
visible clips become one animation asset each, on the rig of its skeleton. Hiding or deleting a clip
removes its asset, unless something in the project uses it. The model of a character rigged elsewhere is not
imported: add it to a project with the Editor's **+ Add**, and it plays the clips. A character [rigged
here](#rig) brings its model with it, once its weights are made: the skinned model, on the same rig as its clips and
poses, wearing its own instance of each of its materials (edit the instance; the next sync keeps your changes). It
follows every change to the rig. A skeleton edited here makes a new rig in the project, and the old one goes when
nothing uses it.
