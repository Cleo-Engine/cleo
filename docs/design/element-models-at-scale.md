# Element Models at scale

How an Element Model (a BIM or CAD model of many parts: [CAD and BIM models](../studio/elements.md)) stays fast with
several models of tens of thousands of elements each, coloured by live data, and how its model itself can stream in
from an address. What was measured, what changed, and what is left.

## What other viewers do

Web BIM viewers that handle large models agree on a few techniques. The sources below are the ones this design used.

- **Element id per vertex, element state on the GPU.** Cesium 3D Tiles gives each vertex a feature id that looks up
  an RGBA byte texture: hidden is alpha 0, and the vertex shader collapses it
  ([BatchTexture.js](https://github.com/CesiumGS/cesium/blob/main/packages/engine/Source/Scene/BatchTexture.js),
  [CPUStylingStageVS.glsl](https://github.com/CesiumGS/cesium/blob/main/packages/engine/Source/Shaders/Model/CPUStylingStageVS.glsl)).
  xeokit keeps each object's colour and pass flags on its vertices
  ([VBOBatchingTrianglesLayer](https://app.unpkg.com/@xeokit/xeokit-sdk@2.6.78/files/src/viewer/scene/model/vbo/batching/triangles/VBOBatchingTrianglesLayer.js)),
  or in data textures in its compact form ([blog](https://xeokit.io/blog/compact-model-representation-using-data-textures)).
  Either way a look change writes a few bytes, and a batch is one draw however many looks it holds.
- **States as passes over the same buffers.** Transparent, x-rayed and highlighted objects are separate passes that
  keep only their own objects, skipped when a batch has none (xeokit, Cesium).
- **Per-range materials do not scale.** Speckle draws one call per material group, and its docs warn that hidden
  objects must form contiguous ranges ([batch API](https://docs.speckle.systems/developers/viewer/batch-api)). This
  is how Element Models worked before this change.
- **Batches by place, with a size cap.** Autodesk's viewer moved to grouping "based on size and spatial regions"
  ([2024](https://aps.autodesk.com/blog/viewer-performance-update-part-3-3-smooth-navigation)), and Speckle caps a batch at
  500k vertices ([rendering](https://docs.speckle.systems/developers/viewer/viewer-rendering)). Grouping by colour or
  material leaves every batch spread across the whole building, so frustum culling saves nothing.
- **Quantization.** Positions as 16 bits relative to a cell, normals octahedral in two bytes
  ([xeokit compression](https://xeokit.github.io/sdk/docs/api/modules/compression.html),
  [Cesium](https://cesium.com/blog/2016/08/08/cesium-web3d-quantized-attributes/)).
- **Properties apart from geometry**, read later or on demand (3D Tiles metadata tables, That Open's Fragments).
- **Not done here:** instancing repeated items (SVF2, Fragments), a GPU pick buffer (Autodesk, xeokit), and dropping
  small items while the camera moves (HOOPS, Autodesk).

## What changed

| | Before | Now |
|---|---|---|
| A look | A draw range per run of one look, a material per colour | Four bytes a vertex (colour and flags) in a buffer of their own, read by the element programs (`CLEO_ELEMENT`) |
| A look change | Every range of every batch walked again, a string key per element | That element's vertices written; their spans uploaded |
| Hidden, ghost | Left out of the ranges; ghosts a second range list | Collapsed by the vertex stage of the passes that do not draw them: the G-buffer and shadows draw the solid elements, the ghost pass the ghosts |
| Batches | By colour, up to 1M vertices | By place (median splits along the longest side), up to 256k vertices and 64k elements; glass apart. Each range carries its element's own colour |
| A Data Binding matching elements | Every element written on every new record, every element matched again every second | Only the elements whose keys changed (the hub's change log); matched again only when the model's elements change |
| The model | Imported into the project | Also an element file or an IFC file at an address, or a template, named by live data |
| Property sets | A copy an element, saved and held | Each distinct set saved once (`propertySets`, elementProperties.ts), held as one object the elements share |
| Sets that arrive late | A new `elementVersion`: a selection let go of | `propertiesVersion`: the same elements; a binding by a property matches again |
| What a project keeps in JSON | Every element's property sets, each batch's ranges and colours | The property sets (`$json`), long ranges and colours (`$b64`) in `Blobs/`, as the geometry is (utils/payloads.ts) |
| A batch on the CPU, and saved | Positions, normals, zero uvs, and (held) tangents and bitangents worked out from them | The GPU's twelve bytes a vertex (batchGeometry.ts); floats in a batch wider than 64 m |
| A batch on the GPU | The PBR programs' vertex: position, normal, uv, tangent, bitangent, 56 bytes | Its own, position and normal, 12 bytes quantized (quantizedVertices.ts), 24 as floats in a batch wider than 64 m (`Model.vertexProgram`: every pass that draws a model names it as the buffer's) |
| An element's vertices | Each triangle's corners as the reader gave them | Exact duplicates in one element made one vertex at import (batchElements.ts weldVertices) |
| The edge pass | Every marked batch drawn into the edge buffer | Only the batches in view (outside the frustum or occluded: none) |

## Measured

`tools/elementBench.ts` (CPU, no device) and `tools/elementSmoke.mjs` (a published application in Electron, WebGPU,
one GPU, 1280 x 720) on synthetic buildings (`tests/helpers/syntheticBuilding.ts`: boxes, 24 vertices an element).

**CPU** — median times; `binding` is one Data Binding a building, 10k records a second at 60 frames a second, matched
by GlobalId and coloured off a gradient, including writing the looks.

| Buildings x elements | | Heat map over 10% | over 100% | Binding, a frame | Draws a pass (heat map) |
|---|---|---|---|---|---|
| 1 x 25k | before | 5.1 ms | 30 ms | 17.8 ms | 21 652 |
| | now | 0.28 ms | 2.6 ms | 0.40 ms | 5 |
| 8 x 25k | before | 46.6 ms | 293 ms | 202 ms | 172 910 |
| | now | 3.5 ms | 19 ms | 1.26 ms | 40 |
| 4 x 100k | before | 110 ms | 709 ms | 483 ms | 345 756 |
| | now | 8.4 ms | 54 ms | 1.0 ms | 68 |

"Before" was measured on the draw-range path, with batches by colour, before this change; "now" batches by place
(`--by-colour` batches the new path by colour instead, to compare batching alone). The draw count is now the batch
count: more batches by place than by colour, each a compact part of a building the camera can leave out.

A binding's frame now uploads about 16 KB of element states (167 elements' vertices), whatever the model's size.

**GPU** — frame time (median) and draws in a published application, 4 buildings x 25k elements (2.4M vertices),
5000 records a second streaming in:

| View | Before | Now |
|---|---|---|
| Shaded, nothing changing | 8.3 ms, 49 draws | 8.4 ms, 45 draws |
| Heat map | 858 ms, 75 054 draws | 16.6 ms, 45 draws |
| Heat map, near (culling) | 700 ms, 46 402 draws | 8.4 ms, 33 draws, 12 culled |
| Shaded with edges | 1750 ms, 194 892 draws | 16.7 ms, 66 draws |
| Flat | 1875 ms, 98 864 draws | 8.4 ms, 45 draws |
| X-ray | 1759 ms, 103 176 draws | 16.7 ms, 86 draws |

On WebGL2 the same scene runs at 8.4 ms shaded, heat-mapped or with edges, and 16.5 ms in X-ray or half ghosted.

At 8 buildings x 50k elements (9.6M vertices, WebGPU): 25 ms shaded or heat-mapped (vertex-bound), 50 ms with edges or
half the building ghosted, 75 ms in X-ray; up close 8.4 ms with 58 of 72 batches culled.

**Streaming** — a 50k-element building as an element file (25 MB), served locally, shown progressively by a Data
Binding: the first batch after 0.32 s, the whole after 0.44 s, in 12 range reads (a 25k one: 0.19 s and 0.25 s). An IFC
file through the player's IFC reader part (downloaded only then) loads too, on WebGPU and WebGL2.

**A trap found on the way** — while a variant compiles in the background its base program stands in, and the pipeline
built then is laid out for the base. For a variant that only compiles code out that is harmless; the element variants
read an input their base does not, so on WebGL2 the input was never bound, read its constant default (all flags set),
and every element counted as a ghost. Variants that read their own vertex input now have no stand-in and are compiled
at once (programVariants.ts `readsOwnVertexInput`).

## Measured on real models

The numbers above are boxes of 24 vertices. The BIM example's elements have 124 to 1,600 vertices each (281 in the
Duplex, 163 in the Dental Clinic, 1,300 in the Digital Hub, 1,600 in the Bridge), so a count of elements that is light
as boxes is heavy as a building. Both tools now measure real models, and their synthetic boxes have 150 vertices (each
face cut into 4 x 4 quads; `--segments 1`, `SMOKE_SEGMENTS=1` for the old box):

```
NODE_OPTIONS=--expose-gc npx vite-node --config applications/studio/vitest.config.ts tools/elementBench.ts --model examples/bim/Assets/Models
SMOKE_MODEL=examples/bim/Assets/Models SMOKE_BACKEND=webgpu node tools/elementSmoke.mjs
```

`--model` and `SMOKE_MODEL` take `.cleoelements`, `.model` (a project folder's model asset, its blobs read from the
project's `Blobs/`) and `.ifc` files, or folders of them (tools/elementSmoke/models.ts). Besides the times, both report
what a model takes: its batches' GPU buffers (`ElementModelNode.gpuBytes`: vertices as the program packs them, indices,
element states; the renderer's own estimate leaves vertex buffers out), the heap (the JavaScript heap and the typed
arrays outside it, after a collection), what a project folder saves for it, and, from the smoke, what the published
application ships (data.bin and its packs, compressed as Publish writes them).

**The six example models** (bench, CPU; the heap includes the model's own data as read):

| Model | Elements | Vertices | Triangles | GPU, v1.4 | GPU now | Heap, v1.4 | Heap, float vertices | Saved by v1.4 (JSON) | Saved now (JSON) |
|---|---|---|---|---|---|---|---|---|---|
| Bridge | 165 | 0.26M | 0.11M | 16.9 MB | 5.2 MB | 45 MB | 30 MB | 9.8 MB (0.33) | 4.3 MB (0.07) |
| Dental Clinic | 2,586 | 0.42M | 0.17M | 27.0 MB | 7.6 MB | 78 MB | 56 MB | 23.7 MB (8.59) | 6.9 MB (0.41) |
| Digital Hub | 705 | 0.92M | 0.31M | 58.5 MB | 12.6 MB | 110 MB | 99 MB | 33.3 MB (0.44) | 10.4 MB (0.18) |
| Duplex | 215 | 0.06M | 0.03M | 3.8 MB | 1.0 MB | 14 MB | 5 MB | 2.9 MB (0.83) | 0.9 MB (0.08) |
| Institute | 702 | 0.09M | 0.04M | 5.5 MB | 1.4 MB | 37 MB | 36 MB | 6.6 MB (3.51) | 2.1 MB (0.10) |
| Office | 803 | 0.12M | 0.05M | 7.5 MB | 1.9 MB | 47 MB | 41 MB | 7.0 MB (2.87) | 1.7 MB (0.14) |

"Saved now" is the property sets written once each (elementProperties.ts: the Dental Clinic's 24,395 sets are 2,438
distinct ones), and those and the long ranges and colours in `Blobs/`. What JSON is left is the element table's names,
GlobalIds and types, and the small batches' vertices and indices, inline as base64. These models were saved by v1.4 and
are turned into the present form as they load (batchGeometry.ts `upgradeBatches`): batches wider than 64 m split, and
vertices welded (2% fewer in the Bridge, 13 to 22% in four of them, 37% in the Digital Hub). Reading the largest, that
included, takes about 0.3 s. The two heap columns were measured after one collection, which leaves garbage in: they
compare with each other, not with a figure the bench gives now (it collects until arrays are gone).

A batch's vertex cost about 64 bytes on the GPU at v1.4: position, normal, uv, tangent and bitangent as float32 (the
PBR programs' layout), 4 of element state, and its share of the indices. An Element Model has no texture coordinates and
draws its type materials by box projection, so 32 of them held nothing. Now neither the CPU nor the GPU holds them: a
batch's buffer is written for the element programs' vertex, its position and normal (24 bytes, `Model.vertexProgram`),
which the element variants read (modelVertex.wgsl `CLEO_ELEMENT`) and every pass that draws a model names as the
buffer's: the G-buffer, forward, ghost, shadow, translucent-shadow, velocity and edge passes, the decal exclusions, the
selection outline and the debug views. The pictures of every view are the same before and after on WebGPU and WebGL 2,
within what two runs of one build differ by.

**Quantized vertices** (quantizedVertices.ts). That vertex is then 12 bytes: the position as `unorm16x4` across the
batch's box, the normal as `snorm8x4`. The step is a power of two, 1/1024 m at most, and a box starts on a whole step,
so the batches of one step share a grid and an edge two of them share stays shut. Decoding is an offset and one scale,
which `ModelNode.vertexTransform` folds into the model matrix: no pass decodes anything, and only the box projection,
which reads the model's own space, is handed the box's corner (objectData.wgsl `objectVertexOrigin`). The batcher keeps a
batch within 64 m, and an element wider than that is batched apart, as floats. About 20 bytes a vertex, indices and
element state included.

**One form for the file, memory and the GPU** (batchGeometry.ts). A batch's saved `geometry` is those same bytes
(`quantized`, `origin`, `size`, and its `indices`): a project's blob, a published chunk, the array `Geometry` holds and
the buffer it uploads are one another's copies, and nothing converts. `Geometry.fromQuantized` keeps the bytes;
`positions` and `normals` are read back out of them when something asks (a WeakRef, so they go when it is done), and a
pick and an element's bounds read one vertex at a time. A pick is within half a millimetre on each axis. An element file
writes the same words, so exporting a model and reading it back moves no vertex.

**A large mechanical model** (a hospital's ducts, pipes and equipment, a 79 MB IFC file kept out of the repository):
19,670 elements, 4.82M vertices, 2.56M triangles in 33 batches. 108 MB of GPU buffers, 166 MB as floats. Drawn
quantized and as floats in one run, its shaded, edges and X-ray pictures differ by about what two draws of one kind do.

**The six and the hospital in one published application** (smoke, WebGPU), with float vertices in memory and in the file,
then in the one form: 370 MB of JavaScript heap, then 250 to 260 MB; a renderer process of 518 MB, then 385 MB; the
application ships 32.1 MB, then 18.4 MB. Every view's picture is the same on WebGPU and WebGL 2, within what two runs of
one build differ by.

**All six in one published application** (smoke, WebGPU, one GPU, 1280 x 720), measured before quantized vertices: 1.9M
vertices, 59 MB of GPU buffers (119 MB at v1.4), a 160 MB JavaScript heap (236 MB) and a renderer process of about 250 MB
(330 to 530 MB); the application ships 9.5 MB with the shaders its program list names (16.5 MB with every shader). Every view draws at the
display's 8.3 ms. The first model streamed from an element file (3.3 MB) shows its first batch after 0.10 s and is whole
after 0.13 s.

**Synthetic buildings as large as real ones** (smoke, WebGPU, before quantized vertices), 4 x 25k elements at 150 vertices each: 15M vertices,
19M triangles, 650 MB of GPU buffers (1.13 GB at v1.4), a 1.0 GB JavaScript heap (1.5 GB), 1.16 GB for the renderer
process (1.7 GB).

| View | Frame (median), v1.4 | Now | Draws |
|---|---|---|---|
| Shaded | 25 ms | 16.7 ms | 157 |
| Heat map | 25 ms | 16.8 ms | 157 |
| Heat map, near | 16.6 ms | 8.4 ms | 49, 44 culled |
| Shaded with edges | 41.8 ms | 33.3 ms | 226 |
| Flat | 25.2 ms | 16.7 ms | 157 |
| X-ray | 66.7 ms | 50 ms | 294 |
| Half ghosted | 66.7 ms | 50 ms | 294 |

Shaded with edges was the edges look before Flat with edges took its place; the new look draws the same batches and
edges with the clay material in place of the batches' own, so the row stands for it.

The same element count as boxes (2.4M vertices) drew in 8.4 ms: a hundred thousand real elements are vertex-bound, and
their buffers, not their draw calls, are what limits a model.

On WebGL 2 (the player's backend when an application names none, as the smoke's does) the smoke application took about
80 s to start on Windows, synthetic or real, where WebGPU took 1.5 to 7 s. None of it was the models. The smoke shipped
the whole shader library with no program list, so the player built every variant there is, and ANGLE compiles the PBR
programs' Extras variants (137 to 148 KB of GLSL each, skinned or not, with parallax or not) in 53 to 60 s the first time
and the largest in about 35 s on later launches; the shader sweep held the scene until they were in. The smoke now names
its programs as a publish does (collectPrograms: 47 of them), and starts on WebGL 2 in 15 s. An application whose
materials use Extras still pays those compiles on WebGL 2. Its "WebGL: too many errors" was no error at all: auto
exposure's readback logged a Chromium performance warning on every read ("READ-usage buffer was written, then fenced,
but written again before being read back"), and after 256 of them Chromium reports nothing more for the context. A
pack buffer now gets fresh storage for each read (webgl2Device.ts `_takePackBuffer`), and the warnings are gone.

## Limits and later work

- **Selection outline.** Studio's selection outline draws a batch whole, hidden elements included.
- **Memory.** Element states add 4 bytes a vertex. The CPU holds a batch's indices twice, as saved and as drawn (wound
  and grouped by type), and a BVH once something is picked, whose nodes are objects.
- **A large real model** (a hundred thousand elements or more) is not among the measured ones yet: the examples have
  165 to 2,586, the hospital above 19,670.
- **Repeated items** (windows, bolts) are each their own triangles: instancing them, with a cut-off below which they
  merge, is the next memory saving.
- **Picking** stays on the CPU (a BVH a batch); a GPU id buffer would serve hover at no cost.
- **Small items while moving**, and occlusion culling inside a batch, are not done.
- **IFC at runtime** is read whole and parsed in one go; an element file is what streams.
- **Reading a large IFC file.** The reader's pieces go straight into an `ElementBatcher`, which lets each go once its
  batch holds a copy, rather than a list held until every batch is built: `tools/elementBatchMemory.ts` measures 170 MB
  held against 252 MB for 200k elements (a third less). The IFC reader's own memory (the whole file, parsed) is still
  needed, and a file over 300 MB is read with curves of 8 segments a circle instead of 12. Studio warns before reading
  one; over 1 GB, `tools/elementConvert.ts` on a server is the way.
