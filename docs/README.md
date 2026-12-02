# Cleo Engine documentation

Cleo is a WebGL2 / WebGPU game engine with an integrated editor. You build a game by assembling a
**scene** out of **nodes** in Studio, attaching **scripts** written in TypeScript, and
publishing the result as a self-contained web page or desktop application.

![The knight in the Valley example's village: physical sky, terrain foliage, translucent leaves](media/valley-hero.jpg)

**Engine version:** v1.1.2.4 — see the [changelog](../CHANGELOG.md)
([release notes](https://github.com/arielriveros/cleo/releases/tag/v1.1.2.4))

> These pages describe the **current source**, which is ahead of the v1.1.2.4 tag. Features that
> landed after it are marked *unreleased* where they appear: the `Character` / `Controller` node
> pair, the `NavMesh` node with its bake-bounds volume, the **AI Brain** asset with the
> Behaviour / Goals / Fuzzy graph editors, the `Decal` node, and the animation additions —
> the **Character Animation workspace** and **Animate** wizard, shared **Animator**, **Bone Mask**
> and **Pose** assets, animator layers, action slots, clip events and bone sockets. The published-game player contract
> is at **8** on this branch; the last tagged release shipped 6.

---

## What it looks like

Every picture here is from the bundled **Valley** and **Dungeon** examples (Projects ▸ Examples),
captured from Studio and from Play on WebGPU, back when the two were one project (the Valley now
ships as scenery shown by a looping cinematic tour; the knight plays in the Dungeon). [tools/docsMedia](../tools/docsMedia/README.md) retakes them.

| | |
|---|---|
| ![Running through the Valley: foliage, wind, motion blur and the third-person camera rig](media/valley-run.gif) | ![The Dungeon in Play: torch light, shadows, a roll](media/dungeon-run.gif) |
| *The Valley in Play: a Character with a Controller, terrain foliage swaying in the Wind, motion blur.* | *The Dungeon: point lights from torches and fire, shadowed stone, the roll.* |
| ![Studio with the Valley open](media/editor-overview.jpg) | ![Landscape mode: sculpt tools and the layer stack](media/landscape-editor.jpg) |
| *The [editor](studio/interface.md): scene tree, viewport, inspector and asset explorer.* | *[Landscape mode](studio/terrain.md): sculpt, paint and foliage tools over a 2 km terrain.* |
| ![Grass parting around a walker in the Foliage Creator](media/foliage-walkthrough.gif) | ![The renderer's debug channels](media/debug-views.jpg) |
| *[Foliage materials](studio/models-and-materials.md#foliage-materials) give way to what walks through them.* | *The deferred renderer's [channels](studio/rendering.md#channels): final, albedo, normals, shadow cascades.* |

---

## Where to start

What your machine needs to run Studio, the Creator or a published game, on each platform, is in
[System requirements](../REQUIREMENTS.md).

If you have never opened Studio, read [Core concepts](concepts.md) first. It is short, and
every other page assumes its vocabulary — scene, node, asset, template, script, play mode, and the
order things happen in a frame.

After that the two halves are independent, and you can read either first:

| | |
|---|---|
| **[Editor guide](studio/README.md)** | What every mode, panel and workflow does. Read this to author scenes, import models, paint terrain, rig animation, build UI and publish. |
| **[Scripting guide](scripting/README.md)** | How to write game code. Read this to make things move, react, spawn, score and end. |
| **[Cleo Creator](creator/index.md)** | The procedural asset tool: World Creator heightmaps and FX Creator fire/smoke flipbooks, ready to import into Studio. |
| **[Reference](reference/node-types.md)** | Exhaustive tables: every node type, every export, every render setting, every input binding. Look things up here rather than reading it through. |

## The Studio guide

| Page | Covers |
|---|---|
| [Interface](studio/interface.md) | Menu bar, tabs, the dockable panel layout, keyboard shortcuts |
| [Editor modes](studio/modes.md) | All 17 modes, how each is entered and what it shows |
| [Projects](studio/projects.md) | Multiple projects, examples gallery, importing and exporting a project |
| [Assets](studio/assets.md) | The asset explorer and all 18 asset kinds |
| [Scene authoring](studio/scene-authoring.md) | The hierarchy, the Add catalog, gizmos, templates, undo, debug overlays |
| [Node inspector](studio/node-inspector.md) | Every property editor, by node type |
| [Models and materials](studio/models-and-materials.md) | Importing meshes, retargeting animation, LODs, the material editor, textures |
| [Physics](studio/physics.md) | Rigid bodies, triggers, colliders, convex hulls, ragdolls |
| [Reactions](studio/reactions.md) | Reactive ragdolls: how characters take hits, stagger, fall, protect themselves and get up; the test bench |
| [Vehicles](studio/vehicles.md) | Cars on virtual wheels: engine, gearbox, suspension, tyres, on every backend |
| [Animation](studio/animation.md) | Clips, state machines and controllers, layers and bone masks, poses, action slots, blend spaces, foot IK, sockets, events, root motion |
| [AI brains](studio/ai-brains.md) | The `.brain` asset and the Behaviour / Goals / Fuzzy canvases |
| [AI agents](studio/ai-agents.md) | The Controller node, perception, steering, navmesh baking |
| [Terrain](studio/terrain.md) | Landscapes, sculpting, painting, foliage |
| [Tilemaps and 2D](studio/tilemap-2d.md) | 2D scenes, tilesets, tile painting, sprites |
| [UI](studio/ui.md) | Screen and world canvases, anchors, widgets, touch controls |
| [Input](studio/input.md) | Action maps, bindings, processors, rebinding |
| [Audio](studio/audio.md) | Sound samples, emitters, buses, effects |
| [Rendering](studio/rendering.md) | Every render setting, debug channels, the performance HUD |
| [Scripting workflow](studio/scripting-workflow.md) | Script assets, the code editor, editing in VS Code |
| [Debugging scripts](studio/debugging.md) | Script errors that link to their line; breakpoints, stepping and variables for a game playing in a window |
| [Multiplayer](studio/multiplayer.md) | Online play: what syncs, Play › Multiplayer with a local host and a window per player |
| [Saves](studio/saves.md) | The Saves panel: a project's Play saves, to inspect, export, import and play from |
| [Publishing](studio/publishing.md) | Exporting a playable game |
| [Project features](studio/project-features.md) | Which engine features a project's games ship: presets for 2D, 3D and more |
| [Addons](studio/addons.md) | Editor addons a project turns on, such as Claude Code and Poly Haven |
| [Asset sources](studio/asset-sources.md) | Online asset libraries in a dock tab: drag a model, material or sky onto the scene to download, import and place it |
| [Poly Haven](studio/poly-haven.md) | The Poly Haven addon: free CC0 models, materials and HDRI skies |

## The scripting guide

| Page | Covers |
|---|---|
| [Getting started](scripting/getting-started.md) | What a script is and how it attaches to a node |
| [Decorators](scripting/decorators.md) | Find nodes, route input and mark fields with `@child`, `@find`, `@onAction`, `@onHold`, `@onEvent`, `@onEnter`, `@save` |
| [Events](scripting/events.md) | Channels, events at nodes, sync, async and deferred delivery, and the event decorators |
| [Lifecycle](scripting/lifecycle.md) | Every hook, its ordering, timers, spawning and despawning |
| [Node API](scripting/node-api.md) | Transforms, hierarchy, lookups, variables |
| [Motion and physics](scripting/motion-and-physics.md) | Bodies, velocity, measured motion, raycasts, collisions |
| [Reactions](scripting/reactions.md) | Hitting, shoving, tripping and bailing a character; its states and `reaction:*` events |
| [Input](scripting/input.md) | Reading actions |
| [Characters and controllers](scripting/characters-and-controllers.md) | The character/controller split, locomotion, camera rigs, the Player Spawn |
| [AI](scripting/ai.md) | Goals, behaviour machines, fuzzy logic, perception, pathfinding |
| [Animation](scripting/animation.md) | Driving the animator from code: parameters, layers, actions, sockets |
| [UI](scripting/ui.md) | Building and updating interfaces |
| [Scene and game](scripting/scene-and-game.md) | Spawning, templates, switching scenes, the event bus |
| [Saving and loading](scripting/save-game.md) | Save slots, checkpoints, Continue, and scenes that remember the player |
| [Audio](scripting/audio.md) | Playing sound |
| [Rendering](scripting/rendering.md) | Materials, lights, cameras, post-processing from code |
| [Terrain and tilemaps](scripting/terrain-tilemap.md) | Querying and editing at runtime |
| [Math and utilities](scripting/math-and-utils.md) | Vectors, easing, raycasting, logging |
| [Patterns](scripting/patterns.md) | Common recipes, and a consolidated list of gotchas |
| [Multiplayer](scripting/multiplayer.md) | `this.net`, `@synced`, `@netcall`, `Net.emit`, `Game.random` |

## Reference

| Page | Covers |
|---|---|
| [Node types](reference/node-types.md) | Every node class and its API |
| [API index](reference/api-index.md) | Every export of the `cleo` module |
| [Input bindings](reference/input-bindings.md) | Key codes, buttons, axes, gestures, the default map |
| [Animation built-ins](reference/animation-builtins.md) | Values you can bind an animation or AI parameter to |
| [Render settings](reference/render-settings.md) | Every field, type and default |
| [File formats](reference/file-formats.md) | Asset extensions, project bundles, published builds |
| [Physics threading](reference/physics-threading.md) | The physics step on the main thread or in a Web Worker, and measurements |
| [Physics backends](reference/physics-backends.md) | The layer physics runs behind (Jolt by default, Rapier, cannon-es), and how a backend is added |
| [Reactive ragdolls](reference/reactive-ragdolls.md) | How reactions work, the systems they are modelled on (Euphoria, PuppetMaster) and where the code is |
| [Hosting an online game](reference/netsync-hosting.md) | Dedicated hosts, the allocator and gateway, where to run them, every host setting |
| [Glossary](reference/glossary.md) | Terms used throughout |

## Worked examples

Two longer documents ship with the engine's example scripts and are worth reading once you have
something moving. They are written against real, working scenes:

- [Third-person strafe character](scripting/third-person-character.md) — a complete character: camera-relative
  movement, a blend-space locomotion set, turn-in-place, and the physics setup that makes it feel
  right. Includes measured numbers for friction, collider shape and grounding.
- [Dungeon](../examples/dungeon/docs/SOULS_DEMO.md) — the souls-like example game: stamina combat, rolls,
  lock-on, bonfires, levers, breakables and ragdolls on a 2 km landscape with foliage, water and a
  second scene behind a skull cave, plus a guide to swapping in final assets. Its
  [feature matrix](../examples/dungeon/docs/SOULS_FEATURE_MATRIX.md) maps which engine and souls-like
  features it uses and which are missing.

## A note on what these docs are

Every signature, default and string literal here is taken from the engine source rather than
paraphrased. Where a rule is surprising, the reason is given — most of the surprising rules exist
because the obvious alternative was tried and produced a bug that was hard to see.

## Docs feed Studio's tooltips

Studio does not carry its own explanations. Hover a section title, a panel tab, a modal's title or
a page tab, and the card that appears is read from these pages. Change a sentence here and the card
changes with it.

A title finds its text by name, on the page that documents the panel it sits in:

| Written as | Card shows |
|---|---|
| A heading (`### Shadows`) | The first plain paragraph under it |
| A table row whose first cell is bold (`\| **Model** \| … \| … \|`) | The last column; short other columns as extra lines |
| `**Term** — text`, in a paragraph, a bullet or a numbered item | The text after the dash |
| `**Label:** text` | The text after the label |

A card shows only the **first sentence** of that text (two, when the first is a fragment such as "Off by
default."), so write the first sentence to stand on its own. The rest is one key away: **F1** on a card
opens the whole entry in Studio's docs window.

So when a doc names a piece of Studio, use its on-screen title exactly. Case, punctuation, `&`
versus "and", and a count such as "(3)" do not matter. A field label inside a section finds a bold row
or `**Term** —` line within that section's heading the same way, and falls back to Studio's own
hint when there is none. Blockquote notes, code blocks and the "See also" line are never used.

The same pages are what **Help ▸ Documentation** shows, inside Studio and Cleo Creator (see
[Help and the docs](studio/interface.md#help-and-the-docs)). The window lists pages in the order this
index links them, follows relative `.md` links (anchors included) between pages, sends web links to the
browser, and shows each image as its caption: the media are not bundled with the apps, so an image's alt
text should read as a full caption. A link that leaves `docs/` (an example script, the changelog) shows
as plain text there.

Renaming a term that names a title leaves that title without a card. `applications/studio/tests/docTooltips.test.ts`
catches it, and `npx vite-node tools/docAudit.ts --misses` (run in `studio/`) lists every title with
no entry.
