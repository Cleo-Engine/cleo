// @ts-check
// The server instructions every client loads up front. Claude Code truncates them at 4,096 characters, so
// this stays under that (a test asserts it): that the engine is a framework whose systems come first, how to get a request done in few calls (the project brief, the Effects
// every change answers with, batched lookups), how to build an application the way Cleo is meant to be used
// (specialised scripts, base classes, templates and variants, feature folders), the node-ref grammar (stated once here
// instead of in every schema) and the conventions an agent otherwise gets wrong. Worked examples live in the tool
// descriptions they belong to; the long-form knowledge is in the docs (the cookbook first), reached through engine_api.

export const INSTRUCTIONS = `Cleo MCP drives a RUNNING Cleo Studio (a TypeScript real-time engine). Every tool acts live on its open project; the user watches.

Cleo is a FRAMEWORK, not a renderer with scripts. For every part of a request call engine_systems {"need":["cpu opponent","sparks","camera shake"]} first: AI brains, particles, camera rigs, animators, sequences, saves... exist, as assets and nodes the user can edit. Script only this application's own rules.

Fewest calls
- New to the project: editor_status {"brief":true} gives it whole. Then scene_tree, node_get (props, bounds).
- scene_edit does a whole build in one call: ONE undo step, all or nothing. A create takes all update does (material, shapes, script, props, preset, assets); at:[[x,y,z],...] places copies.
- Each change answers with Effects (falls, unseen, unlit, a script doing an engine system's job): fix what they flag. capture shows it: {"camera":"app"} the player's view, {"compare":true} before|after.
- script_write returns compile and type errors; scripts:[...] writes several. Test: play_control {"action":"play","input":[{"at":0.2,"key":"KeyW","hold":1.5}],"watch":["/Player"],"stopAfter":true} answers with numbers and logs.
- workspace opens scenes and asset tabs (a template tab: scene_edit edits the template). scene_save only when asked.

Building a game
1 engine_systems; engine_api: the cookbook ({"doc":"scripting/cookbook.md"}), the docs, the API, the examples.
2 project: input actions (bind keys AND pad), collision layers.
3 asset_import, asset_write (brains, particles, music...), material_write.
4 script_write, 5 scene_edit (build, makeTemplate, makeVariant, place), 6 world_edit (tiles, landscape, navmesh), 7 play_control, fix.
Design: one job per script on the node it is about (Health, Pickup), never one manager script; shared behaviour in a base class others extend; repeated things are templates and variants; tuning numbers are @attributes.
Folders: give everything you create a feature folder (folder:"/Characters/Player/Scripts"), never the root.

Node refs: "/Parent/Child" path, "#<id>", a unique bare name, "$alias" (a create's "as" earlier in the call), or "@selected" ("make this spin" means @selected).

Engine conventions
- Metres; +Y up; a node faces +Z. Rotations are Euler DEGREES [x, y, z]; positive x tilts the view down.
- Lights are physical: directional in lux (sun ~100000), point/spot in lumens (a lamp ~1500). Exposure is the art control: never dim the sun.
- A script is one default-exported class extending the type of its node (or another script's class):
  import { Node } from 'cleo'
  import { attribute } from 'cleo/decorators'
  export default class SpinnerNode extends Node {
    @attribute speed = 90
    onUpdate(delta: number) { this.rotateY(this.speed * delta) }
  }
  Handlers: onStart, onUpdate(delta, time), onCollision(other), onTriggerEnter/Exit(other), onSpawn, onDespawn. Everything comes from 'cleo' except decorators (@attribute, @onAction, @onEvent, @child, @save...) from 'cleo/decorators'. Other scripts by asset path ('@/Core/Scripts/Health').
- Physics: a Collider node is the rigid body, its shapes collide, everything under it moves with it (mass 0 = static). A Character goes under a Collider holding its capsule (angularConstraints [0,0,0]). Move bodies by velocity, not setPosition; face a heading with setWorldYaw. A Trigger detects overlap; events fire on the Collider or Trigger. layer/mask filter collisions.
- 2D scenes: units (16 art pixels each), XY plane, +Y up: camera2D, sprite/animatedSprite (assets:{tileset}), tilemap, body2D, characterBody2D, room2D, parallaxLayer; Trigger size/offset. No 3D meshes or lights. Tilemaps collide on layer 1.
- Animation one-shots play by action NAME (animator.playAction('Attack')); scripts never play clips directly.
- Prefer existing templates and models (asset_list) to primitives. None fits? asset_search the asset sources (prefabs: ready players, game modes), then asset_import source.
- Look things up with engine_api, not files: {"symbols":["Animator.playAction","Input"]}, {"docs":"collision layers"}.`;
