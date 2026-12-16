# Editor guide

The Cleo Studio is where an application is assembled: scenes, models, materials, terrain, animation, AI, UI,
audio and the published build. This guide covers what every mode, panel and workflow does.

If you are new, read [Core concepts](../concepts.md) first, then
[Interface](interface.md) and [Editor modes](modes.md).

## Pages

### Getting around

| Page | Covers |
|---|---|
| [Interface](interface.md) | Menu bar, document tabs, the dockable panel layout, keyboard shortcuts, the console |
| [Editor modes](modes.md) | All 17 modes, how each is entered, which panels it shows |
| [Options](options.md) | Engine, editor and project settings: renderer, runtime, script opener, viewport, publish window, input |
| [Projects](projects.md) | Multiple projects, the examples gallery, importing and exporting |
| [Project folders](project-folders.md) | Desktop projects as folders on disk: the layout, .meta files, git and LFS, npm scripts |
| [Assets](assets.md) | The asset explorer and all 19 asset kinds |

### Building a scene

| Page | Covers |
|---|---|
| [Scene authoring](scene-authoring.md) | The hierarchy, the Add catalog, gizmos, templates, undo, debug overlays |
| [Node inspector](node-inspector.md) | Every property editor, by node type |
| [Models and materials](models-and-materials.md) | Importing meshes, retargeting animation, LODs, materials, textures |
| [Physics](physics.md) | Rigid bodies, triggers, colliders, convex hulls, ragdolls |
| [Reactions](reactions.md) | Reactive ragdolls: how characters take hits, stagger, fall, protect themselves and get up; the test bench |
| [Terrain](terrain.md) | Landscapes, sculpting, painting, foliage |
| [Tilemaps and 2D](tilemap-2d.md) | 2D scenes, tilesets, tile painting, sprites |
| [Sprite animation](sprite-animation.md) | Clips on a frame strip with onion skin, pivots, events and hitboxes; the state machine that picks them |
| [UI](ui.md) | Screen and world canvases, anchors, widgets, touch controls |
| [Audio](audio.md) | Sound samples, emitters, buses, effects |
| [Dialogue and captions](dialogue.md) | Conversations and barks, captions timed over their voices, sound captions |
| [Music](music.md) | Adaptive music: stems, sections that move on the beat or the bar, stingers, markers |
| [Surfaces](surfaces.md) | What things are made of: footsteps that follow the ground, impacts as hard as the hit |
| [Particles](particles.md) | `.vfx` effects, the module stack, collision, force fields, sub-emitters, custom code |
| [Sprite Effects](sprite-effects.md) | `.spritefx`: baked flipbooks played in place, lit from their bake, with a liquid's stain |

### Behaviour

| Page | Covers |
|---|---|
| [Animation](animation.md) | Clips, state machines and controllers, layers and bone masks, poses, action slots, blend spaces, foot IK, sockets, events, root motion |
| [Motion matching](motion-matching.md) | Motion databases of long captures, and the motion state that plays whichever frame fits where the character goes |
| [Faces](faces.md) | Face controls, face assets shared by heads, the Face node that drives a composed character, the Face tab, look and life |
| [Sequencer](sequencer.md) | Cinematics: sequence assets, Sequencer mode and its auto-key, slots, tracks, the timeline, previewing, export |
| [AI brains](ai-brains.md) | The `.brain` asset and the Behaviour / Goals / Fuzzy canvases |
| [AI agents](ai-agents.md) | The Controller node, perception, steering, navmesh baking |
| [Input](input.md) | Action maps, bindings, processors, rebinding |
| [Scripting workflow](scripting-workflow.md) | Script assets, the code editor, editing in VS Code |
| [Debugging scripts](debugging.md) | Script errors that link to their line; breakpoints, stepping and variables for an application playing in a window |
| [AI agent link](ai-agent-link.md) | Letting an AI agent (Claude, over MCP) build, script and play-test in Studio |
| [Multiplayer](multiplayer.md) | Online play: what syncs, Play › Multiplayer with a local host and a window per player, the NetSync readings |

### Look and ship

| Page | Covers |
|---|---|
| [Rendering](rendering.md) | Every render setting, debug channels, the performance HUD |
| [Publishing](publishing.md) | Exporting a playable application |
| [Project features](project-features.md) | Which engine features a project's applications ship: presets for 2D, 3D and more |
| [Addons](addons.md) | Editor addons a project turns on, such as Claude Code and Poly Haven |
| [Asset sources](asset-sources.md) | Online asset libraries in a dock tab: drag a model, material or sky onto the scene to download, import and place it |
| [ambientCG](ambientcg.md) | The ambientCG addon: free CC0 materials, HDRI skies and models, in the desktop app |
| [Poly Haven](poly-haven.md) | The Poly Haven addon: free CC0 models, materials and HDRI skies |
| [Prefabs](prefabs.md) | The Cleo Prefabs addon: ready-made players, shooters and kits to drag into a scene and play |
| [Sketchfab](sketchfab.md) | The Sketchfab addon: downloadable models, each under its own license, with your API token |
| [Writing an addon](writing-addons.md) | For developers: an addon's folder, the addon API and the asset-source contract |

## A first pass through Studio

A rough order that gets you from an empty project to something playable, with each step producing
something you can look at:

1. **Create a project** and choose whether its first scene is 3D or 2D
   ([Projects](projects.md), [Scene settings](scene-authoring.md#scene-settings)).
2. **Block out the level** with primitives and complex shapes from the Add catalog, or paint a
   landscape ([Scene authoring](scene-authoring.md), [Terrain](terrain.md)).
3. **Import a model** and let it create its materials ([Models and materials](models-and-materials.md)).
4. **Give things colliders** so the level is solid ([Physics](physics.md)).
5. **Add a character and a controller**, and confirm you can walk around in Play
   ([AI agents](ai-agents.md), [Third-person example](../scripting/third-person-character.md)).
6. **Rig the animation** — clips, a blend space, a state machine ([Animation](animation.md)).
7. **Add the application's own rules** as scripts ([Scripting guide](../scripting/README.md)).
8. **Build a HUD** ([UI](ui.md)).
9. **Light it and grade it** ([Rendering](rendering.md)).
10. **Publish** ([Publishing](publishing.md)).

Steps 5 and 6 are the ones worth doing carefully — the shipped
[third-person character guide](../scripting/third-person-character.md) walks through a working setup with
measured numbers, and copying it is faster than deriving it.

## See also

[Core concepts](../concepts.md) · [Scripting guide](../scripting/README.md) · [Reference](../reference/node-types.md)
