# Faces

A character's face is driven by **controls**: named values from 0 to 1 such as `happy`, `jawOpen`, `viseme_aa`
or `blink`. Clips, scripts, the Sequencer and lip sync move controls, never a particular head's morphs. A
**face** asset says how one kind of head makes each control: which morphs it moves, which bones it poses, and
which other controls it drives. So one clip, one script or one line of dialogue works on every character,
whatever its morphs are called and however its parts were modelled.

Three pieces work together:

- **Face assets** (`.face`) hold the mapping. Heads made with the same morph names share one face. A face can
  extend another and change only a few controls.
- **Models and skeletons** say which face they follow. An imported head is linked to a face automatically.
- **The Face node** runs a character's face in the scene. It drives every model under its parent as one face:
  the head, and beside it a beard, lashes, teeth or a mask.

## Controls

The built-in controls come in four groups:

- *Expressions*: `happy`, `sad`, `angry`, `surprised`, `relaxed`.
- *Visemes*, the mouth shapes of speech: `viseme_sil`, `viseme_PP`, `viseme_FF`, `viseme_TH`, `viseme_DD`,
  `viseme_kk`, `viseme_CH`, `viseme_SS`, `viseme_nn`, `viseme_RR`, `viseme_aa`, `viseme_E`, `viseme_I`,
  `viseme_O`, `viseme_U`.
- *Blinks and looks*: `blink`, `blinkLeft`, `blinkRight`, `lookUp`, `lookDown`, `lookLeft`, `lookRight` (left
  and right are the character's own).
- *Standard channels*: 52 detailed controls such as `jawOpen`, `eyeBlinkLeft`, `mouthSmileRight` and
  `browInnerUp`.

Each control belongs to a region of the face (mouth, jaw, eyes, look, brows, cheeks, nose, tongue or other).
Speech takes over the mouth and jaw; blinks and looks have regions of their own.

A face can add controls of its own, such as `snarl` or `tongueCurl`. Once a face declares one, every clip,
script and Sequencer track can use it.

## Models and skeletons

When a model with morphs is imported, it is linked to a face. If an existing face already binds at least 90% of
the new head's face-like morphs, and the head has at least 90% of what that face binds, the model shares it:
this is what a second NPC head from the same generator gets. Otherwise a new face is made from the morph names.
A morph named after a control binds it, with any prefix, a side spelled as `_L` or `_R`, and the usual viseme
and vowel names. Expressions, visemes, blinks and looks that no morph names are made from the standard channels,
as *Controls* bindings (a smile from the mouth-smile and cheek channels, a viseme from the jaw and lips). Clip
curves named after a morph that a single control makes are renamed to that control, so the clip plays on every
face.

- **Face** — in the Model tab, the face this model's morphs follow. With none, the model follows its skeleton's
  default face, and without one, the Standard face, which is made at run time from whatever morph names the
  character has. **New face from its morphs** makes a face from the model's morph names and opens it.
- **Default face** — in the Skeleton part, the face that the models on this skeleton follow when they name none
  of their own. Each NPC head on one skeleton can still name its own.

## The Face node

The Face node runs a character's face. Put it under the character's root: it drives every model under its
parent, except models under a nearer Face node. When you place a model that has a face where no Face node
drives it yet, Studio adds one at the character's root (the template being edited, the Character node it was
dropped in, or the placed model itself). Only the first Face node under a parent drives it; a second one does
nothing and says so.

- **Face** — the face asset it uses. *Automatic* takes the face that the models it drives follow (the first one
  linked), else the Standard face. A template variant that swaps the head swaps the face with it, with no extra
  step. Set a face here to force one, for example a mask's.
- **Blink** — *Face's* follows the face asset; *On* and *Off* decide for this character alone.
- **Eye movement** — the small eye darts, decided the same way.

Below these it lists the models it drives, warns about morphs the face moves that no model here has, and holds
controls for this placement: a slider per control, saved with the scene. What scripts set and the blinks add on
top of held controls. The ✕ beside a row lets go of it, and the reset button lets go of all of them.

## The Face tab

Double-click a face in Assets to open it. The viewport shows a character that follows the face, and the panel
edits the face. Changes show at once on every character that uses the face, and are saved with **Save**.

### Try it

- **Character** — which model the face is tried on: models that follow it come first. Switching between NPC heads
  that share a face shows how one edit reaches them all.

**Blink** blinks once, and the target button makes the head and eyes follow the camera as you orbit. A slider
beside each control tries it on the preview (not saved), and the reset button lets go of all of them. When the
character has clips with control curves, the clip list plays one on the face.

- **Try a face pose** — tries a kept [face pose](#face-poses) on the preview: its controls are what is tried here.
- **Save as pose** — keeps the controls tried here as a face pose, under the name typed beside it. A pose of that
  name is updated. The face's poses are kept in a pose asset of their own, `<face> Poses`.
- **New face clip** — makes a clip of face curves alone on the tried character's skeleton and opens it in the
  [Clip editor](animation.md#face-rows): each control tried here rises from 0 to its value and back over two
  seconds, or a smile when nothing is tried. Shape it on the Timeline's Face rows.

### Controls

Every control, grouped, with how many in each group the face binds. Search by name, show only the bound or the
unbound ones, and click a control to edit its binding.

### Bindings

A control's binding says what it moves at 1, each part scaled by the control's value:

- *Morphs*: morph names, each with a weight. Every model the Face node drives that has the morph moves with it.
- *Controls*: other controls, each with a weight. This is how one standard is made from another: `happy` can be
  most of `mouthSmileLeft` and `mouthSmileRight`. Bindings that would loop back on themselves are ignored.
- *Poses*: poses from your pose assets. Their bones turn and move from rest as the control rises, over the
  character's animation. A jaw bone or a face made of joints works this way.

- **Region** — for a control of the face's own: the part of the face it moves.
- **Response** — reshapes the control before it moves anything: the curve's value at the control's value. Use it
  to make a brow raise ease in, or a smile reach its full width early.
- **Blinks**, **Look**, **Speech** — what this control holds back while it is on. *Blend* eases the blinks, the
  look or speech back as the control rises; *Block* stops them while the control is past half. A shocked
  expression can block blinking; a sleepy one can blend it.

**Mirror** copies the binding onto the control's other side, each morph and control name swapped (`Left` and
`Right`, `_L` and `_R`, `.L` and `.R`). Poses are not mirrored, since a pose's other side is another pose.
**Unbind** removes the binding.

### Its own controls

Add a control by name, with the region it moves. Removing it removes its binding too.

### Look

When a script tells the face to look at something, the head bone turns part of the way and the eyes turn the
rest, over the animation. The face is taken to look along its model's +Z at rest, and a look follows the head as
the animation turns it.

- **Head bone**, **Left eye**, **Right eye** — the bones a look turns. They are found by their names (a head
  bone's name ends in `head`; an eye's has `eye` and a side, and never `lid`, `lash` or `brow`). Pick another
  where the names do not say; *(none)* goes back to the one the name gives.
- **Gaze** — what turns the eyes: *Bones* turns the eye bones, *Morphs* moves them with the `look` controls, and
  *Auto* uses the bones when the skeleton has eye bones.
- **Follow** — how much of a look the head takes, from 0 to 1 (0.35 by default). At 0 only the eyes move.
- **Eyes side**, **Eyes up** — how far the eyes turn, in degrees (30 and 22 by default).
- **Head side**, **Head up** — how far the head turns toward a look, in degrees (60 and 30 by default).

### Life

In the application, a face blinks and its eyes dart about a little. Neither runs in Studio's editing views.

- **Blink** — blinking on or off.
- **Blink every** — the seconds between blinks: each wait is picked between the two. Now and then it blinks
  twice.
- **Eye movement** — the small eye darts, wider when there is nothing to look at.

### Speech

How a talking face shares its mouth with everything else that moves it.

- **Mouth blend** — how much speech takes over the mouth and jaw from whatever else moves them, from 0 to 1 (0.8
  by default). A smile stays while the character talks; a mouth an idle clip holds open eases back.

Speech comes from dialogue: a speaker's node with a Face node says its lines with the mouth shapes baked for them,
as visemes. See [Lip sync](dialogue.md#lip-sync).

### Wrinkles

A face can fade a wrinkled normal map in over the head's own where it moves: forehead lines as the brows rise,
a crease between them as they lower, crow's feet as the eyes squint. The wrinkled map has the same layout as the
head's. Each character gets a normal map of its own, blended again whenever its wrinkles change, so characters
that share a head material each wrinkle with their own face.

- **Wrinkle map** — the normal map with the creases. *(none)* turns wrinkles off.
- **Regions** — a mask whose red, green, blue and alpha each mark a region (forehead, brows, eyes, nose and
  mouth). Without one, one region covers the whole map.
- **Over** — the normal map the wrinkles go over: the head's. *Any normal map* puts them on every part the face
  moves that has one.
- **Strength** — scales every region's weight.
- Each region lists the controls that crease it. Its weight is their values added up, times the strength, kept
  within 0..1. A new wrinkle map starts with the brows rising for the first region, lowering for the second,
  squinting for the third, and the nose and smile for the fourth.

### Extends

A face can start from another and change only what differs.

- **Extends** — a face this one starts from. Every control this face does not bind comes from there, along with
  its look, life and speech settings where this face sets none. Extending *Standard* binds the rest by morph name.

## Face poses

A **face pose** is a named expression: a set of control values (`happy` 0.8, `browInnerUp` 0.3), kept in the pose
library like any [pose](animation.md#poses). Its controls are face controls, not morph names, so it plays on every
face. Save one from the Face tab's [Try it](#try-it).

- **In an animator.** A state whose **Plays** is **Pose** holds a face pose like a body pose: its controls reach
  the face as held curves, through the state's fades. On a layer (override, or additive to add to what is
  already there) it holds an expression over whatever the body does; a blend space of face poses mixes them by a
  parameter. A pose can hold bones and controls together.
- **In a clip.** The Timeline's [Face rows](animation.md#face-rows) key a face pose at the playhead.
- **In a sequence.** A Face node's **Keys** card keys a face pose at the playhead: every control it holds.

A face pose that is a variant of another holds its base's controls under its own, and on an additive layer adds
what it changes from its base.

## Recipes

- **Outfits and accessories.** Import a beard, helmet or mask with morphs that share the head's names
  (`jawOpen`) and place it under the same character. The one Face node moves it with the head. Clip curves that
  are not controls are shared with every part too, so a clip played on the body still moves the accessory's
  morphs.
- **NPCs on one skeleton.** Give each head its own model. Heads made with the same morph names share one face
  when imported. Build the character as a template with a Face node at its root set to *Automatic*, and make a
  variant per NPC that swaps the head: each variant's face follows its head.
- **A different standard.** A head whose morphs follow another naming scheme gets a face of its own on import.
  Bind the controls it lacks in the Face tab, or extend a face that already maps that scheme.
- **Swapping a face at run time.** Set `face.asset` from a script to another face (a mask on, a creature
  transformed), and back to `null` for *Automatic*.

See [Animation scripting](../scripting/animation.md#face) for the script API.
