# Reference — file formats

Asset extensions, the project bundle, and the published-application container. You rarely need this to
make an application; you need it to understand what an export contains, why an old bundle still opens, and
what a version number is guarding.

---

## Asset extensions

Two kinds keep the real extension of the file their bytes arrived as; every other kind carries a
**virtual** extension, because it is an authored record rather than a file.

| Kind | Extension | Notes |
|---|---|---|
| `image` | `.png` `.jpg` `.jpeg` `.bmp` `.tga` `.webp` `.tiff` `.gif` | Raw bytes. |
| `audioSource` | `.wav` `.mp3` `.ogg` `.m4a` `.flac` `.aac` `.opus` `.webm` | Raw bytes. |
| `texture` | `.tex` | An image **plus sampling settings**. |
| `soundSample` | `.sound` | An audio source plus loop points, fades, bus and effects. |
| `material` | `.mat` | |
| `material` (instance) | `.mati` | A material record whose `instance` is `{ parentMaterialId, overrides, owner? }`: `overrides` maps dotted keys of the serialized material (`roughness`, `textures.normalMap`, `config.side`) to the instance's values, `null` for a slot it cleared. Its `material` is the parent with the overrides laid over it, so every reader treats it as a material. A parent's `lockedKeys` lists the keys its instances cannot change. |
| `terrainMaterial` | `.tmat` | |
| `template` | `.tpl` | A prefab. |
| `model` | `.model` | |
| `scene` | `.scene` | |
| `script` | `.script` | |
| `animationField` | `.blendspace` | A blend space. (`.afield` still opens.) |
| `animation` | `.anim` | A shared clip, in its source rig's space. |
| `rig` | `.rig` | A shared skeleton: its clips, retarget corrections, IK, sockets. |
| `tileset` | `.tileset` | |
| `aiBrain` | `.brain` | A behaviour machine or a goal graph (both halves are stored; the unused one is empty), plus the fuzzy model both read. Copied into every Controller linked to it. |
| `particleSystem` | `.vfx` | Emitters, each a module stack plus a renderer, plus `bounds` and `lod` (`{ enabled, levels: [{ distance, spawnScale, stepScale }], cullDistance, scaleBursts }`); each emitter's `maxLod` is the coarsest level it spawns at (99 = all). A `collision` module's `bodies: true` collides with physics bodies (absent = off). Embedded by value into Particle System nodes. |
| `dialogue` | `.dialogue` | `{ id, name, dialogue }`: `mode` (`sequence` or `random`), `gap` (s), `speakers` (`{ id, name, color, node }`), `lines` (`{ id, speaker, text, sampleId, slice, segments: [{ start, end, text }], event, hold, mouth? }`). `mouth` is the line's baked lip sync, `{ shapes, times, voice?, words? }`: `shapes` a string of mouth shapes (`A`-`H`, `X` at rest), `shapes[i]` from `times[i]` to `times[i + 1]` seconds into the voice, and the voice (`sampleId`, or `sampleId#slice`) and words it was baked from. Embedded by value into Dialogue nodes, which record `dialogueId`. |
| `landscapeGeometry` | `.landscape` | `{ id, name, revision, contentHash, thumbnail?, defaultMaterialId?, provenance?, terrain }`: `terrain` holds a landscape save's shape fields (`size`, `resolution`, 16-bit `heights` over `heightMin`..`heightMax`, and a `layerStack` whose `slotChannels` name each paint-only slot's mask), no material and no foliage. A landscape that follows it saves `terrain.link` = `{ landscapeGeometryId, revision, maskRes, maskSlots, heightDelta?, maskDelta? }`: its own edits as sparse 16-bit tiles of differences. A published application drops the link. |
| `pointCloud` | `.pointcloud` | `{ id, name, thumbnail?, source?, summary, bytes }`: a point cloud's record, `summary` being `{ count, bounds, origin, crs?, attributes, classes, parts }`. Its payload is stored apart (`Scans/<id>.cgpts` in a project folder), a `CLEOPTS1` file: the magic, the header's length (u32), the header as JSON (`version`, `count`, `root` cube, `bounds`, float64 `origin`, `crs?`, `attributes`, `intensityRange`, `classes`, `spacing`, `nodes: { mask, count }` breadth first, `parts: { o, l }`), then each octree node's points, 12 bytes a point (x, y, z quantized in its node's cube and intensity as u16; r, g, b and class as u8). |
| `splats` | `.splats` | `{ id, name, thumbnail?, source?, summary, bytes }`, `summary` being `{ count, bounds, origin, shDegree, parts }`. Its payload (`Scans/<id>.cgspl`) is a `CLEOSPL1` file laid out the same way: the header (`version` 2, `count`, `shDegree`, `shRanges` per band, `shBasis`, `bounds`, `origin`, `partCounts`, `nodes`, `parts`, and `antialiased` when the capture is drawn antialiased) and a part a node of its tree of detail levels. `nodes` holds each node's `parent` (-1 for the root, a parent always before its children), `cell` (the side of a merged splat's cell, metres; 0 for a leaf, which holds the capture's own splats, at most 16384) and `bounds` (six numbers a node). A part is its node's centres and opacities (f32 x4), covariances (six halves and two zero), base colours (u8 x4) and higher harmonics (u8 a coefficient, quantized per band), one section after another. A version 1 payload (flat parts of 65536 splats) is not read: its file is imported again. |
| `volumeScan` | `.volumescan` | `{ id, name, thumbnail?, source?, summary, bytes }`, `summary` being `{ count, bounds, origin, parts, volume }` (`count` its voxels; `volume` its `dims`, `spacing`, `modality`, `unit`, `labels` and `precision`). Its payload (`Scans/<id>.cgvol`) is a `CLEOVOL1` file laid out the same way: the header (`version` 1, `dims`, `spacing` in mm, `boxToLocal` and `toPatient` (column-major 4x4), `modality`, `unit`, `valueMin`, `valueMax`, `precision`, `histogram`, `windows`, `defaultWindow`, `defaultIso`, `labels`, `hasLabels`, `bricks`, `pickDims`, `parts`), then the parts: the empty-space bricks (four bytes each: least, most, labelled), the pick grid (at most 256 voxels a side) and its labels, then slabs of 8 slices of values (binary16 halves of 0..1 over `valueMin`..`valueMax`, or bytes at precision 8), then the same slabs of labels. No patient details are ever in it. |
| `video` | `.video` | `{ id, name, thumbnail?, source?, summary, bytes, captions? }`: a video's record, `source` being `{ file, format, bytes }` (`format` its MIME type), `summary` `{ width, height, duration, fps, codec, hasAudio, audioCodec?, canDecode, rotation }` (the displayed size in pixels, seconds, the codecs as mediabunny names them: `avc`, `hevc`, `vp8`, `vp9`, `av1`; `aac`, `opus`, ...) and `captions` its captions as WebVTT text (a SubRip file is converted on import). Its file is stored apart, byte for byte as it was imported (`Scans/<id>.cgvid` in a project folder), not a container of Cleo's. Video and UI Video nodes name it by `videoId`; a texture slot shows it by naming the texture `video:<id>`. |
| `spriteEffect` | `.spritefx` | `{ id, name, effect, thumbnail?, creatorDefaults? }`: `effect` is a sprite effect (`{ version, textureId, columns, rows, frames, fps, loop, crossFade, randomStart, views, size, aspect, pivot, facing, lighting, sixWayPositiveTextureId, sixWayNegativeTextureId, albedoTextureId, normalTextureId, ormTextureId, roughness, metallic, color, opacity, brightness, emissive, blend, softness, castShadow, spray, stain }`; `views` is `{ octahedral, anchor? }` or null for one view (`octahedral`: N x N views from every angle above the horizon, view k at cell (k mod N, k div N) of a hemi-octahedral map; `anchor`: where the effect's body sits, `[x, y, z]` in tiles from the tile's middle in the effect's frame, +Y up and the front view looking along +Z, which the views are lined up on; an older bake's rings read as its first view), the atlas holding `frames` cells per view, view after view; `stain` is `{ colorTextureId, normalTextureId, ormTextureId, columns, rows, frames, fps, size, offset, albedoOpacity, roughness, lifetime, enabled }` or null). `creatorDefaults` are the look values the last Cleo Creator sync wrote, so a re-bake keeps what was changed since. Embedded by value into Sprite Effect nodes (`spriteEffect.effect`), which record `spriteEffectId`. |
| `spriteAnim` | `.spriteanim` | `{ id, name, tilesetId, set, parameters?, layout? }`: `set` is a sprite animation set (`{ id, name, clips, defaultClip, machine? }`; a clip is `{ name, frames: [{ tile, duration?, events?, hitboxes?: [{ area, rect? }], pivot? }], fps, loop, speed?, pivot?, next? }`, the machine `{ entry, states: [{ name, clip, speed? }], transitions: [{ from, to, condition?, exitTime? }] }`, `'*'` any). `tilesetId`, `parameters` (`{ name, type }`) and `layout` (state name to graph position) are Studio's. The set is embedded by value into Animated Sprites (`animationSet`), which record `animationSetId`. |
| `music` | `.music` | `{ id, name, music }`: adaptive music — `tempo`, `beatsPerBar`, `offset` (s), `start`, `stems` (`{ id, name, sampleId, volume, intensity? }`), `sections` (`{ id, name, startBar, bars, loop, next }`, and when a loop goes round only part of the section, `loopFrom` and `loopTo`: its bars, 1 its first, both inclusive), `transitions` (`{ from, to, at, fade }`, `'*'` any), `stingers` (`{ name, sampleId, slice, at, volume }`); written only when there are some: `tempoChanges` (`{ beat, bpm }`, beat from 0 at bar 1 beat 1), `meterChanges` (`{ bar, beatsPerBar }`), `eventTracks` (`{ id, name, channel, events: { beat, name, length?, value? }[] }`, `channel` `''` for the Music node's, events in time order). An older file's `markers` (`{ name, bar, beat }`) read as a `Markers` track. Embedded by value into Music nodes, which record `musicId`. |
| `surface` | `.surface` | `{ id, name, footsteps?, impacts?, impactMinSpeed, impactFullSpeed, color? }`: a sound surface; `footsteps` and `impacts` are `{ sampleId, slice, volume (dB), pitchVariation (st), volumeVariation }`. Named by id from a collider (`collider.surface`), a landscape material (`groundSoundSurface`, a slot's `soundSurface`), water (`waterVolume.soundSurface`) and Footsteps (`footsteps.fallbackSurface`); never embedded. |
| `face` | `.face` | `{ version: 2, id, name, extends?, controls, custom?, look?, life?, speech? }`: a face — how one kind of head makes the face controls. `controls` maps a control name to `{ morphs?: [[name, weight]], controls?: [[control, weight]], poses?: [{ bones, weight, ref? }], response?: curve, overrides?: { blink?, look?, mouth? }, region? }`; `custom` lists its own controls (`{ name, region, mirror? }`); `look` is `{ gaze?, follow?, bones?, limits? }`, `life` `{ blink?, every?, eyes? }`, `speech` `{ mouthBlend? }`. Named by id from a Face node (`face.asset`), a model (`faceAsset`), a skeleton (`face`) and another face (`extends`); never embedded. See [Faces](../studio/faces.md). |
| `sequence` | `.sequence` | `{ id, name, sequence }`: a cinematic timeline (`version`, `duration`, `fps`, `clock`, `loop`, `slots`, `tracks`, `markers`; a slot's `nodeId` is the node it was authored against, `path` its fallback). Embedded by value into Sequence nodes, which record `sequenceId`. |
| `animController` | `.animator` | A shared animator: parameters, states, layers, action slots. (`.controller` still opens.) |
| `boneMask` | `.mask` | Per-bone weights, by bone name, on one rig. |
| `pose` | `.pose` | Named static poses of one rig (bones), or a face's poses (face control values, `controls`; no rig, `faceId` naming the face). |

The extension is everything after the **last** dot. Renaming an asset keeps its kind — the
extension is re-applied, not re-read.

> The image/texture split is worth knowing: a texture is not its image file. One image can back
> several textures with different wrap, filter, mipmap and colour-space settings, and the image sits
> in a `Source/` subfolder underneath.

---

## Element Model file — `.cleoelements`

A BIM model as an Element Model draws it, laid out to be read from an address part by part (an Element Model a Data
Binding shows, [CAD and BIM models](../studio/elements.md#models-from-live-data)). Written by an Element Model card's
**Export element file**, or from an IFC file by `applications/studio/tools/elementConvert.ts`. Little-endian; every
section starts on a four-byte boundary.

| Bytes | What |
|---|---|
| 0..4 | `CLEL` |
| 4..8 | The format version (2), u32 |
| 8..12 | The table of contents' length, u32 |
| then | The table of contents, JSON: `version`, `elementCount`, `origin` (metres), `source` (`file`, `schema`), `table` and `properties` (`offset`, `length`), and `batches`: each `offset`, `length`, `vertices`, `indices`, `ranges`, `indexBytes` (2 or 4), `min`, `max` (its box), `color` (its material's colour and opacity), and `vertex` with, when that is `quantized`, `frame` (`origin` and `size`, metres) |
| `table` | The element table without property sets, JSON: `globalIds`, `names`, `types`, `storey`, `storeys` |
| each batch | Largest box first: its vertices, `quantized` (positions uint16 x3, each `origin + value / 65535 * size`, then normals int8 x3), `float` (positions, then normals, float32 x3: one element wider than 64 m), or, written before `vertex` was, positions int16 x3 across the batch's box and normals octahedral int8 x2; then indices (u16 or u32), ranges (u32 `[element, first index, count]` triples), and each range's colour (one r, g, b, a word) |
| `properties` | Last: the property sets, JSON: `sets`, each distinct set once as `[name, { property: value }]`, and `of`, each element's sets as numbers into `sets` (`null` for an element whose sets are not known). Version 1 wrote one copy an element instead, still read |

A reader takes the head, the table of contents and the element table, then each batch on its own (by range, from a
server that answers one), and the property sets after the geometry. A reader of version 1 refuses version 2 by its number.

An Element Model saved in a project (`elementModel` of its node, in a scene, a template or a model asset) writes its
property sets the same way, as the table's `propertySets` (`sets` and `of`). One saved before kept them as `properties`,
one copy an element; it is still read, and saved again the new way. Its bulk is not in the JSON: a project folder writes
the property sets (a `$json` marker: the value as UTF-8), each batch's ranges and range colours of 4 KB or more (`$b64`)
and its geometry to `Blobs/`, as a published application writes them into its manifest's payloads and geometry table. A
model saved before, with `properties`, is written back as it was read.

A batch's `geometry` is `quantized` (its vertices as the GPU reads them, twelve bytes each: the position as uint16 x4 over
`size` metres from `origin`, the fourth unused, and the normal as int8 x4, the fourth unused), `origin`, `size` and
`indices`. The arrays are written as `$bin` markers: `as` is `u8` for bytes and `u32` for indices (`bits: 16` when stored
in 16), and `$bin` names the blob or, under 4 KB, holds the bytes as base64 (`s`). An element wider than 64 m has
`positions`, `normals` and `indices` instead, as every batch had before; those are still read.

## Project bundle — `.zip`

What **Export** writes and **Import** reads: every scene, all asset libraries, the virtual folder
layout, project preferences and all texture and audio payloads.

`BUNDLE_FORMAT_VERSION = 2`. Format 2 moves every bulk payload into a single **`assets.bin`** —
texture bytes, mesh geometry, joint attributes, skins, animation samplers, terrain height and mask
data, foliage instances, tilemap cell grids, skybox faces and thumbnails — leaving the JSON entries
otherwise unchanged, so an inflated v2 bundle reads like a v1.

**Format 1 is still readable.** The reader branches on `manifest.formatVersion`, which is what keeps
old exports and the shipped example projects importable.

Two bundle kinds exist: `'project'` (carries `mainSceneId`, `openSceneId`, `sceneMetas`, `prefs`,
`projectName`) and `'assetpack'`.

Each asset library is one JSON file under `libraries/`. Five came after v1.1.2.4:
`animControllers.json`, `boneMasks.json`, `poseAssets.json`, `particleSystems.json`, `spriteEffects.json`, `sequences.json`, `surfaces.json`, `musicAssets.json`, `dialogueAssets.json` and `spriteAnimAssets.json`. All
five are optional on read, so a bundle written before they existed imports as a project with none.

Audio sources and sound samples are carried **explicitly** rather than re-derived, because loop
points, fades, bus assignment and effect racks cannot be recovered from a `.wav`. Images and
textures *are* re-derived on import.

Scan payloads and video files travel in `assets.bin` too, each whole, listed in its index's `scans` table (`{ id, kind,
o, l }`, `kind` being `pointCloud`, `splats`, `volumeScan` or `video`); their records are `pointClouds.json`,
`splatAssets.json`, `volumeScanAssets.json` and `videoAssets.json`, each written only when the project has some. A
video's file is read back typed as its record's `source.format` says.

Three project-wide settings travel beside the libraries, each only when it differs from the defaults:
`inputMap.json` (input bindings), `projectSettings.json` (Options) and `audioSettings.json` (the mixer and
the spatial budget, see [Project audio settings](#project-audio-settings--projectsettingsaudiojson)).

## Project audio settings — `ProjectSettings/audio.json`

The project's mixer and audio options, written only once they differ from the defaults (a project without the
file has the four built-in buses at 0 dB, a **Voice** bus, the **Environment** aux and voice ducking music).

```json
{
  "mixer": {
    "buses": [
      { "id": "master", "name": "Master", "color": "", "kind": "bus", "output": "", "volume": 0, "muted": false,
        "effects": [], "sends": [], "pausesWithApp": false },
      { "id": "ambience", "name": "Ambience", "color": "#4fa3a0", "kind": "bus", "output": "sfx", "volume": -6,
        "muted": false, "effects": [{ "id": "eq-1", "kind": "eq", "enabled": true, "low": -3, "lowFrequency": 200,
        "mid": 0, "midFrequency": 1000, "midQ": 0.7, "high": 0, "highFrequency": 5000 }],
        "sends": [{ "to": "environment", "level": -6, "pre": false }], "pausesWithApp": true }
    ],
    "ducking": [{ "id": "voice-music", "enabled": true, "trigger": "voice", "target": "music", "amount": -9,
                  "threshold": -40, "attack": 0.08, "hold": 0.25, "release": 0.6 }],
    "snapshots": [{ "id": "combat", "name": "Combat", "fade": 1, "values": { "bus.music.volume": 3 } }]
  },
  "spatial": { "maxHrtfVoices": 24, "occlusionRaysPerFrame": 8 },
  "environment": { "preset": "custom", "params": { "decay": 1.4, "preDelay": 0.02, "damping": 6000, "wet": -14 } },
  "defaultSurface": "b1f0…",
  "captions": { "enabled": true, "sfx": true, "size": "medium", "background": 0.6, "speakerNames": true, "maxLines": 3 }
}
```

- A bus `id` is lower case, starts with a letter and is at most 32 characters; it never changes (renaming a bus
  changes its `name`). `master`, `music`, `sfx` and `ui` always exist.
- `volume` and send `level` are in dB, -80 (silence) to +12. `output` names the bus it feeds; every chain ends at
  `master`, and an output that would loop or that names no bus reads as `master`.
- `kind: "aux"` is a return fed only by sends; a send can only go to an aux, and one that would close a loop is
  dropped. At most one aux has `role: "environment"` (the place's reverb).
- Every bus insert carries an `id`, which a snapshot names it by (`bus.<id>.fx.<insertId>.<param>`).
- A sample on a bus the mixer does not have plays on `sfx`, with a warning.

- `environment` is the place's reverb where no reverb zone reaches the listener: a `preset` (`none`, `room`, `hall`,
  `corridor`, `cave`, `cathedral`, `forest`, `underwater`) or `custom` with `params` (decay and pre-delay in seconds,
  damping in Hz, wet in dB).

- `defaultSurface` is the [surface](../studio/surfaces.md) (an id) wherever nothing names one.
- `captions` is how captions start for a new player (each player's own choice is kept in their save storage, slot
  `player-prefs`, which no save menu lists).

A published application gets `mixer`, `spatial` and `environment` as `config.audio.mixer`, `config.audio.spatial` and
`config.audio.environment`; and, whenever the project has surfaces, every surface as `config.audio.surfaces` with
`config.audio.defaultSurface`. Whenever the project has faces, every face as `config.faces`, each pose binding's bones taken from its pose.

Importing offers three outcomes: **New project**, **Replace**, or **Merge**. Merge re-mints
colliding ids and remaps the references that point at them.

### Animation data in node JSON

Characters hold **resolved copies** of what they link — a controller's machine, a mask's weights, a
pose's bones — so a scene, a template or a published application plays without any of the libraries above.
The link ids ride alongside for Studio, and are ignored at runtime.

| Where | Field | Holds |
|---|---|---|
| Any node | `socketAttachment` | `{ target: 'parent' \| <node id>, socket }`. Omitted when not attached. |
| A model's `skin` | `sockets` | `[{ name, bone, offset?: { t?, r?, s? } }]` — `bone` is a bone **name**; the offset is in the bone's frame. Omitted when empty. |
| A clip | `events` | `[{ time, name }]`, in clip seconds. |
| A clip | `curves` | `[{ name, input, output, interpolation }]`: morph weights by morph name, times in clip seconds. Omitted when none. |
| A model | `morphs` | `{ names, offsets, vertices, deltas, normalDeltas? }`: per morph, the vertices it moves and their position (and normal) deltas, in the bind pose. Omitted without morphs. |
| A model | `morphDefaults` | `{ name: weight }`, the weights its morphs rest at. Omitted when all are 0. |
| Any node | `faceAsset` | A face asset's id: the face a placed model's morphs follow (Studio links it from the model asset, else its skeleton's default). A Face node set to Automatic uses the first one among the models it drives. Omitted without one. |
| `face` | `face` | `{ asset?, blink?, eyeMovement?, held? }`: a Face node — the face asset it uses (absent: Automatic), its say over blinking and eye darts (absent: the face's), and the controls this placement holds (`{ control: weight }`, 0..1). |
| A model node | `morphOverrides` | `{ name: weight }`, this placement's held values. Omitted when none. |
| `stateMachine` | `layers` | `[{ name, states, transitions, weight?, weightParam?, blend?, maskId?, mask? }]`. `mask` maps bone name to weight; absent means whole body. |
| `stateMachine` | `slots` | `[{ name, afterLayer?, blend?, maskId?, mask? }]`. |
| `stateMachine` | `controllerId`, `clipOverrides` | The controller it was resolved from, and this character's clip swaps (name → name). |
| A state | `poseRef`, `pose` | The linked pose (`{ assetId, poseId }`), and its embedded copy `{ name?, bones: [{ name, rotation?, translation? }] }` — deltas from rest. |

A machine without `layers` or `slots` — anything authored before they existed — is a one-layer
machine and reads unchanged.

---

## Published application — `data.bin` and `packs/`

What **Publish** writes alongside `index.html` and `app.js`: `data.bin`, the index of the application's data, and
the `packs/` folder beside it, which holds the data.

- Magic `CLEOPAK1`, then the layout version:
  - `PACK_VERSION = 1`: uncompressed, used by tests and tools;
  - `PACK_VERSION_COMPRESSED = 2`: what a publish wrote before version 3;
  - `PACK_VERSION_PACKED = 3`: what a publish and Play in window write now (see below).
- A 4-byte-aligned chunk blob with a JSON manifest.
- Every chunk sits at a 4-byte-aligned offset, so a typed array maps straight onto the bytes read, with no parse
  step.
- A running application never holds the whole file. It reads the header and manifest, then the byte ranges it needs.
  - Versions 1 and 2 read each texture and sound once at boot, and a scene's chunks when that scene loads.
  - Version 3 reads each scene's textures, sounds and clips with the scene, and lets go of them when a scene that
    does not need them takes its place.
  - A scene's chunks are named by the refs in its own JSON (`geometryRef`, `*Chunk`, `giVolume.bakeId`).

`PACK_VERSION` governs the **container layout**. A player reads every version, so applications published with an
earlier one keep loading.

**Version 2** is version 1 compressed losslessly, so the reader ends with what version 1 carries:

- The manifest is DEFLATEd (zlib).
- The bulk payloads that rode inside it as number arrays and data URLs move into one chunk, the manifest's
  `payloads`. This covers animation samplers, skins, foliage instances and asset thumbnails of 64 bytes or more,
  each at an 8-byte boundary, and an Element Model's property sets, ranges and range colours. In the JSON, a payload
  marker stands in for each one: `$f32`, `$f64`, `$idx`, `$b64`, `$url`, `$json` (a JSON value as UTF-8) or `$bin` (a typed array as it is), the same
  markers a project bundle uses, with the payload's offset and length inside that chunk. The
  player reads the chunk with the manifest, puts every payload back and drops `payloads`.
- A chunk reference can say how its bytes were compressed: `{ o, l, c, u, s }`. Here `l` is the stored length, `u`
  the decoded length, and `s` the element size of a meshopt codec. `c` is one of:
  - `z`: DEFLATE.
  - `mi`: meshoptimizer's index-sequence codec, then DEFLATE.
  - `mv`: meshoptimizer's vertex codec, then DEFLATE.

  A reference without `c` is stored as it is. Textures, sounds and GI bakes always are, because the player reads
  them by range straight into a `Blob`.
- A texture may be `image/webp`: a PNG re-encoded losslessly, and only when it decodes to the same pixels.

**Version 3** keeps version 2's compression and changes three things: what the manifest holds, where the chunks lie,
and, in its packed form, which file they are in.

- **The manifest is an index.** It no longer carries the bodies of the scenes, the templates, the asset table, the
  animation clips or the shader library. Each of those is a **record** (`{ json, payloads? }`): its JSON is one
  DEFLATEd chunk, its bulk payloads another, an arena of its own like version 2's one `payloads`. The player reads a
  record when it needs it.
  - `scenes[id]`: `{ name, render?, body, deps }`; there is no `scene` any more.
  - `boot`: `{ body, deps }`, the record `{ templates, assets }` and what the application needs before any scene.
    The reader puts `templates` and `assets` back on the manifest as versions 1 and 2 carry them.
  - `animations[i]`: `{ id, name, body }`, the asset's `clips`, `sourceSkin` and `poses`.
  - `shadersBody`: the shader library as one DEFLATEd JSON chunk.
  - `uiTextures`: the textures a UI image shows, across every scene and template.
- **Each scene and the boot set say what they need.** `deps` lists, by asset id:
  - `textures`, `sounds` and `animations`, which the player loads before the scene starts;
  - `giBakes`, which the scene reads with its chunks as before.

  Scans and videos are not listed: they are read a part at a time while they show. The boot set is what any scene
  may need: the templates' (a script may instantiate one anywhere), the asset table's, the faces', the splash's, the
  surfaces' samples and the project's own render settings'. The publish option **Load everything at start**
  (`config.loading: 'all'`) has the player load every scene's at boot and keep them. Data packed without per-scene
  needs (an example built outside Studio, as `cleo-host --example` does) gets a boot set listing every texture, sound,
  clip and bake, as versions 1 and 2 are read, and its `uiTextures` from the scenes' UI images.
- **Chunks lie by who needs them.** Chunks are grouped, in this order:
  1. the boot set;
  2. the records' JSON (`records`);
  3. the entry scene, then the other scenes in the project's order;
  4. the chunks a set of scenes shares;
  5. each scan's or video's (`asset:<id>`);
  6. the rest.

  A record's JSON holds the offsets of the chunks it names, which move whenever anything before them grows, so the
  records come last, after everything they name has its offset.
- **Packed:** `packs` lists `{ file, start, length }`. The blob region is a virtual address space laid over pack
  files beside data.bin, `packs/<the first 20 hex digits of the SHA-256 of its bytes>.bin`. A chunk's offset is into
  that space, and `blobStart` is 0.
  - Each group starts a pack, filled until the next chunk would pass `maxPack` (24 MiB). Scene groups and shared
    groups under 1 MiB share packs.
  - A chunk larger than a pack (a long video, a large texture) is cut across consecutive packs of exactly `maxPack`
    bytes and read back joined.
  - No pack holds an offset into the address space. So a publish that leaves a scene alone leaves its packs, and
    their names, as they were, and a host or browser that has them keeps them.
- **The fingerprint.** `contentHash` of a packed data.bin is taken over the index alone, which names every pack by
  its hash. An inline one's is taken over the index and the blob, as before.
- **Inline:** without `packs`, the blob follows the index in the same file, as in versions 1 and 2. Play in window
  and the dev host use it.

A video in a packed data.bin plays from the stretches it lies in, through
`cleo-media/<length>/<name>?parts=<url>@<offset>-<length>,…`: the web build's media worker and the desktop protocol
both answer it by range.

A model made from a built-in shape saves `shape` beside its `geometry`: the `kind` (`sphere`, `stairs`, …) and every
parameter it has, by the names `ModelNode.setShape` takes. The vertices are saved as well, so a reader that ignores `shape`
draws the same mesh. A model without one is a mesh of its own, or a shape saved before contract 121, which Cleo knows by
its triangles.

A mesh's geometry may carry `lightmapUVs`, its lightmap uv set (2 floats a vertex), packed like the other
attributes. A GI Volume's `occlusion` names its baked occlusion maps by `bakeId`, a `.cgao` in the `giBakes`
chunks beside its probe bake:

- `'CGAO'`, a version, flags, and a JSON header: page size and count, the settings, an entry per receiver
  (node id, signature, page and rectangle, the unwrap it needs) and the unwraps.
- The pages follow, one byte a texel, and each unwrap's vertex map, indices and lightmap uvs, deflated together.
- A receiver whose signature no longer matches (its world matrix, its vertex and index counts, its lightmap uvs)
  is outdated and wears no map. Player contract 81.
- Version 2 adds baked LIGHTING (a volume's `occlusion.indirect`): the header's `lighting` (page size, the
  occlusion page size over 4; page count; rays; the light it was baked with: sun direction and intensity, sky L0
  and a signature of the baked lights; whether the volume was additive, for reference) and each lit entry's `light` (its page and
  position; its size is the occlusion rectangle's over 4). The lighting pages follow the occlusion pages, three
  binary16 values a texel (E/pi, linear, absolute). The light applies only while the scene's still matches what it
  was baked with. A bake without lighting is written as version 1. Player contract 82.

An Instanced Model (`instancedModel`) carries its model flattened under `instancedModel.prototype`: `models` (one
mesh per material of its first level), `lods` (`{ models, distance }`), `billboard` (its impostor), `pivot` and
`sourceHash`. Its meshes are interned like a model's, so two Instanced Models of one model share them, and a placed
copy of the same model too. Its `instancedModel.instances` are base64 float32, eight floats an instance (position,
rotation quaternion, scale, in the node's space), moved into the `payloads` chunk like foliage instances. It belongs
to the `instancing` feature, whose chunk an application loads before Landscape's. Player contract 86.

A Point Cloud (`pointCloud`) saves `pointCloudId` and its look; a Gaussian Splats node (`splats`) `splatsId` and its
look; a Volume Scan (`volumeScan`) `volumeId` and its look. The manifest's `scans` lists the scans an application's scenes show, each `{ kind, id, header, parts }`: its payload's
header (without the part table) and each part as a chunk of its own, stored as it is. The player reads none of them
before a scene: a node asks for its asset's parts one at a time while the scene runs, each a range read of data.bin.
They belong to the `pointClouds` and `splats` features, chunks of their own. Player contract 95; a Gaussian Splats
node's `splatBudget` and `detail`, and the splat payload's tree of detail levels (version 2), contract 97. Volume scans
(the `volumeScans` feature, its payload a `volumeScan` among the manifest's `scans`), contract 98. A Map Tiles node
(`mapTiles`, the `mapTiles` feature) saves its place, its look and the ids of the map sources it draws; the project's own
sources are `config.data.maps`, each `{ id, name, url, holds, heights, tileSize, minZoom, maxZoom, rows, bounds,
attribution, attributionUrl }`, and no tile is ever packed. Contract 122. A Camera 2D's `postChain` entry of one of its
own screen materials may carry `resolution: 'art'` (it runs at the art's resolution, before the frame is scaled up; left
out, at the screen's), and a camera's `screenMaterials` each carry the `name` of the material they came from. Contract
123. Contract 99
added fields for reading a node's content from a URL (`contentSource`, `contentUrl`, `contentAuth`,
`showWhileStreaming`, `contentUp`, `contentCentre`); they are retired: read and ignored, and never written. Content
from an address comes from a Data Binding under the node, at run time only, and saves nothing on the node. A Volume
Scan animating through a sequence saves `animate`, `volumeSequence` (asset ids, each packed like `volumeId`),
`scansPerSecond` and `sequenceLoop`; a Data Binding that binds an asset saves `mode: 'asset'`. Contract 100. An Element Model's look (`elementLook`: `shading`, `ghostHidden`, `ghostColor`, `ghostOpacity`, `edgeColor`, `flatColor`, each only when not its default), contract 101; `shading` is saved whenever it is not `shaded`, as a look without one reads as Shaded, so a new model saves its `edges`. An Element Model's batches made by place with each range's own colour (`elementModel.colors`: per batch, base64 of one r, g, b, a word a range), an Element Model a Data Binding shows (an element file, an IFC file or a template), and a binding writing an element's live property (`property: 'properties.Set.Name'`), contract 102. The project's Element Models a binding may name by id or name, shipped whenever a scene or template binds an Element Model's content (manifest `elementModels`: `{ id, name, node }`, or in layout version 3 `{ id, name, body }`, each a record of its own whose geometry lies in packs no scene and not the boot set reads), contract 112. An Element Model's material per element type while Shaded (`elementLook.typeMaterials`: by type, `{ material, elementMaterialId }`, the PBR material and the Material asset it is a copy of), contract 113. A Skybox's panorama (`skybox.panoramaId`: a 2:1 texture the renderer wraps onto its cube, saved instead of its six faces) and a Data Binding under a Skybox, contract 114.

### Player contract

A **second, orthogonal** version number: `PLAYER_CONTRACT`. It governs whether the player
*understands* what the packer emitted, and it exists because ignoring an unknown manifest field
degrades **silently** — flat terrain, a missing HUD, characters stuck in bind pose, no logging at
all. Bump it whenever the packer emits something an older player cannot read.

It is enforced at three points: the player build stamps it into `build.json`; publishing refuses
when the built player's number does not match; and the player refuses to boot a `data.bin` whose
manifest contract is newer than itself.

| Contract | Added |
|---|---|
| 1 | Pre-guard bundles (no `build.json`) |
| 3 | Tilemap cell chunks |
| 4 | UI nodes in the scene tree |
| 5 | Game-level shared animation clips |
| 6 | Skinned joint indices and weights moved to blob chunks |
| 7 | `NavMeshNode` *(a v6 player has no such class, so `scene.navMeshes` comes back empty and path/patrol agents walk into geometry)* |
| 8 | `DecalNode` *(a v7 player has no such class, so every decal loads as a plain node and the game draws none of them)* |
| 9 | The landscape layer stack (`masksChunk`, base + paint layers, slot rules) |
| 10 | Controller layers and action slots, pose states, clip events, skeleton sockets |
| 11 | `ParticleSystemNode` and `ForceFieldNode` *(a v10 player has no such classes, so every effect and force field loads as a plain node and the game draws and applies none of them)* |
| 12 | `WaterVolumeNode` |
| 13 | Anatomical ragdoll profiles (`skin.ragdollProfile`) |
| 14 | Per-scene render settings (`scenes[].render`) |
| 15 | `ExposureVolumeNode` |
| 16 | `ClothNode` |
| 17 | Trigger options (`trigger.enabled/group/mask/detectTriggers/continuous`) and trigger-to-trigger overlaps |
| 18 | `OcclusionVolumeNode` replaces `OccluderNode` |
| 19 | `VolumetricFogNode`, moonlight in lux (`atmosphere.moonIlluminance`), physical sky units (`atmosphere.physicalUnits`), light flicker (`light.flicker`), light-following sprites and particle systems (`followLight`, `fogGlow`) *(a v18 player has no fog class, so every fog bank is missing, and it reads a lux moon as the default share of the sun: a moon as bright as day)* |
| 20 | `WeatherNode` as a box volume (`weather.size/blendDistance/priority/enabled`), puddles, a snow material (`weather.snowMaterial`, `snowMaterialId`, `snowTiling/Slope/Breakup`) and shelter (`weather.shelter`), drawn on the landscape *(a v19 player reads a bounded volume as scene-wide weather on the foliage alone: a snowy hilltop box snows every plant in the game and leaves the ground bare)* |
| 21 | The AgX Punchy tone mapper (`render.toneMapper: 'agxPunchy'`) and a physical sky whose march converges, calibrated to measured daylight *(a v20 player falls back to plain AgX, so a clear sky turns steel-grey again, and marches a thick atmosphere in even steps, up to 17 times too dark)* |
| 22 | Cylindrical sprites facing the camera's position, sun-shadowed probe captures, a normal map's lost mip detail in the roughness, the split-sum Fresnel fix *(a v21 player lays such sprites flat to the screen and lights probes through their own hills and roofs)* |
| 23 | Light-probe lighting per pixel, as spherical harmonics, from every lighting probe in view *(a v22 player lights a room from its probe only while the camera stands inside it)* |
| 24 | Probe reflections per pixel from one octahedral atlas, box projection (`lightProbe.boxProjection`), time-sliced bakes, `light.bake` *(a v23 player reflects whatever probe box the camera stands in on every surface)* |
| 25 | `GIVolumeNode` and the GI bakes `data.bin` carries (`giBakes`) *(a v24 player loads every GI volume as a plain node, and the rooms it lights take the open sky's fill through their roofs)* |
| 26 | A `WeatherNode`'s falling rain and snow (`weather.precipitation`, `precipitationRate/Size/Speed/Wind/Sprite`), stopping under shelter, and the raindrops on wet ground while it rains *(a v25 player reads none of it: a rainy scene is wet, but nothing falls and its puddles lie still)* |
| **27** | Area lights (`lightType: 'area'`; `light.shape/width/height/twoSided`), GI volume probe insets (`giVolume.probeInset`), GI bakes of format 2 (each ray's emissive and albedo averaged over its patch; format 1 still loads) *(a v26 player throws on the unknown light type and stops loading the scene)* |
| 28–57 | Listed, one sentence each, in `applications/studio/src/features/publish/playerContract.json`'s `_comment` |
| 58 | "Possess" became "control": controllers write `controlledId`, the aim source `'controlled'`, Characters and Character Body 2Ds `driveWithoutController`, the Sequencer a `control` track; and `StartPointNode` (`startPoint.templateId`) *(a v57 player finds no `possessedId`, so every controller drives nothing, and loads a Start Point as a plain node: no player)* |
| 59 | Loading screens and intro cards (the `LoadingScreen` and `Splash` script APIs, Cleo's splash with the application's name and version), the project's splash settings (manifest `splash`, `window.CLEO_APP_INFO`, `cleo/logo.png`) and its startup script (manifest `startupScript`, a module run before anything loads) *(a v58 player has no `LoadingScreen` or `Splash`, so a script that restyles its loading screen stops with a TypeError on import, the startup script never runs, and the game starts behind the old spinner with no cards)* |
| 60 | The project's mixer (`config.audio.mixer`: buses of the project's own, nested and with sends, each with inserts and a fader; ducking rules; snapshots; master as a bus before the output volume) and the spatial budget (`config.audio.spatial`), and the 3-band `eq` insert *(a v59 player knows only the four fixed buses: every sound on a bus of the project's own plays unmixed on SFX, and an EQ is dropped from every rack)* |
| 61 | `ReverbZoneNode` (`reverbZone`), the project's environment (`config.audio.environment`) on the environment aux, a Sound node's occlusion (`occlusion`, `occlusionLayers`, `occludedCutoff`, `occludedVolume`) with the HRTF budget, and an ambient Sound node's area (`area`) *(a v60 player loads every reverb zone as a plain node, so caves and halls sound like the open air, never muffles a sound behind a wall, and plays every ambient sound over the whole scene)* |
| 62 | Sound surfaces (`config.audio.surfaces`, `config.audio.defaultSurface`), `FootstepsNode` (`footsteps`), a collider's `surface` and `impactSounds`, water's and a landscape material's sound surfaces, and impact sounds *(a v61 player has no surfaces: it loads every Footsteps node as a plain node, so characters walk in silence, and nothing knocks when it falls)* |
| 63 | `MusicNode` (`music`: adaptive music, an embedded piece of music) and the `audio` event channel *(a v62 player loads every Music node as a plain node: the game plays no music, and no `@onMusicEvent` ever fires)* |
| 64 | `DialogueNode` (`dialogue`), captions (`config.audio.captions`, a sample's `caption`, the player's choice in save slot `player-prefs`) *(a v63 player loads every Dialogue node as a plain node: nothing is said, and no caption ever shows)* |
| … | Contracts 65 to 115, other than 110, are described in `applications/studio/src/features/publish/playerContract.json`'s `_comment` |
| **110** | Layout version 3: data.bin is an index whose scenes, templates, asset table, clips and shader library are records read as needed, each scene and the boot set list what they need (`deps`), and a publish keeps the data in pack files (`packs`) *(a v109 player refuses version 3: "Unsupported application pack version 3")* |
| **116** | What a published application calls itself: `data.bin` (was `game.bin`), `app.js`, `app.scripts.js`, the manifest's `app` (was `game`), the embed messages `app.*` (embed protocol 2), the feature `ui` (was `gameUi`), a UI Root's `pausesApp` and `blocksAppInput`, a mixer bus's `pausesWithApp`, a sequence's `app` track target and clock, and the `app` event channel *(a v115 player finds no `data.bin` and starts nothing)* |

### What a build strips

- **Editor-only nodes** — the grid, gizmos, light icons, collision wireframes, the navmesh preview.
  These are structurally absent, not merely hidden.
- **The unused dimension.** A 2D build discards 3D authoring data and a 3D build discards the 2D
  data. The ordering of this step matters and is why switching a scene's dimension warns first.
- **Unreferenced textures.** Only textures something actually points at are shipped.
- **The AI brain library.** Brains are embedded on their controllers, so a published application contains
  no brain assets — see [AI brains](../studio/ai-brains.md).
- **The particle system library.** Effects are embedded on their Particle System nodes in the same
  way; only the sprite textures their emitters draw are shipped.
- **The sequence library.** Each Sequence node embeds the sequence it plays (refreshed from the library as
  the scene is published), so no `.sequence` asset ships.

Scripts are extracted and obfuscated, and terrain data is DEFLATE-compressed.

---

## Save files — `.cleosave`

What `Saves.save` writes, and what the Saves panel exports: one JSON document per slot (see
[Saving and loading](../scripting/saves.md)).

```
{ format: 'cleo-save', formatVersion: 1, appVersion, slot, label, savedAt, playTime,
  scene: { id, name },                 // where a load starts
  globals: { ... },                    // Saves.set values
  scenes: { [sceneId]: {               // every scene visited
    name,
    nodes:   { [nodeId]: { path, p?, q?, s?, sleep?, v?, w?, fields?, vars?, custom? } },
    removed: [ { id, path } ],
    spawned: [ { template, templateName, name, id, parent: { id, path } | null, state, sub? } ] } } }
```

- `formatVersion` is the engine's: a newer one is refused. `appVersion` is the application's own save version,
  which `Saves.onMigrate` upgrades from.
- A node is keyed by id, and found by `path` (its name path in the authored scene, `#k` for the k-th later
  namesake) when the id has changed.
- `p`, `q`, `s` are the local position, quaternion and scale; `sleep` is dormancy where it differs from the
  parent's; `v` and `w` are the body's velocities; `vars` are node variables as serialized.
- In `fields`, `custom` and `globals`, a typed array is `{ "$ta": "Float32Array", "v": [...] }` and a node is
  `{ "$node": id, "path": ... }`.

---

## Version numbering

The product version is `1.x.y.z`:

| Component | Counts |
|---|---|
| `1.` | Fixed product-line prefix. |
| `x` | Breaking changes. |
| `y` | Major features. |
| `z` | Fixes and refactors. |

`package.json` stores only `x.y.z`, because npm requires three-component semver; the engine's own
`VERSION` constant carries all four. A CI check keeps the two representations from drifting.

The changelog is generated from the description of the pull request whose merge cut the release, so
the release notes on GitHub and [`CHANGELOG.md`](../../CHANGELOG.md) cannot disagree.

## See also

[Assets](../studio/assets.md) · [Publishing](../studio/publishing.md) · [Projects](../studio/projects.md)
