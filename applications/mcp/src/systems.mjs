// @ts-check
// What the engine already has, by what an application needs: one card per system, for engine_systems, the digest
// editor_status answers with, and the cards engine_api puts before its own hits. An agent that treats Cleo as a
// renderer with scripts writes its own particles, AI and camera shake; a card says which system does it, the calls
// that make it, and what is left for a script.
//
// Plain data with no imports, like catalog.mjs: tests check that every node type, asset kind, docs section and API
// name a card gives exists, and that every optional feature of the engine (src/modules/catalog.ts) has a card.

/**
 * @typedef {{ id: string, title: string, find: string[], features?: string[], nodes?: string[], assets?: string[],
 *   use: string[], api?: string[], docs: string[], avoid: string, script: string }} SystemCard
 *   find: words that mean this system, a phrase matching when all its words are said; use: how it is made, call by call;
 *   avoid: what is not to be written by hand; script: what is left for one.
 */

/** @type {SystemCard[]} */
export const SYSTEMS = [
    {
        id: 'ai', title: 'AI brains: opponents, enemies, companions, crowds',
        find: ['ai', 'cpu', 'cpu opponent', 'opponent', 'enemy', 'npc', 'bot', 'computer player', 'brain', 'behaviour', 'behavior', 'state machine',
            'chase', 'patrol', 'flee', 'follow player', 'guard', 'companion', 'steering', 'wander', 'flock', 'crowd', 'boss', 'perception', 'rival'],
        nodes: ['character', 'controller', 'collider', 'characterBody2D'], assets: ['aiBrain'],
        use: [
            'asset_read {"kind":"aiBrain","example":true}: a working machine, with every goal, sense and operator',
            'scene_edit create character "Guard" (it comes with its Collider and capsule: /Guard/character), and a controller under /Guard: props {"controlSource":"ai","controlledId":"/Guard/character"}',
            'asset_write {"kind":"aiBrain","name":"Guard","data":{...},"assignTo":["$controller"]}: states steer by goals (patrol, seek, arrive, follow, flee, strafe...), transitions read senses',
        ],
        api: ['ControllerNode.setBlackboard', 'ControllerNode.goalPoint', 'ControllerNode.onThink'],
        docs: ['studio/ai-agents.md#the-hierarchy', 'scripting/ai.md#goals', 'scripting/cookbook.md#an-opponent-that-follows-something'],
        avoid: 'chasing, patrolling or tracking by setting positions in onUpdate or onThink, or a brain whose states are all goal "script"',
        script: 'telling the brain what to act on (setBlackboard, goalPoint) when the target is not a character, and what an attack does',
    },
    {
        id: 'navigation', title: 'Navigation: paths round obstacles, patrol routes',
        find: ['navmesh', 'nav mesh', 'navigation', 'pathfinding', 'path finding', 'find path', 'walk around', 'patrol route', 'route'],
        features: ['ai'], nodes: ['navMesh'],
        use: ['scene_edit creates a navMesh over the level; world_edit {"node":"/Nav Mesh","bake":"navmesh"}', 'brain states with goal "path" or "patrol" then walk on it (2D scenes too)'],
        api: ['ControllerNode.routeName'],
        docs: ['studio/ai-agents.md#navigation-meshes', 'scripting/ai.md#navigation'],
        avoid: 'A* or waypoint lists of your own', script: 'asking for a route without an agent (scene.ai.findPath)',
    },
    {
        id: 'particles', title: 'Particle systems: sparks, fire, smoke, trails, bursts, rain',
        find: ['particle', 'spark', 'fire', 'flame', 'smoke', 'explosion', 'explode', 'burst', 'debris', 'dust', 'trail', 'confetti', 'fountain', 'magic', 'embers',
            'muzzle flash', 'vfx', 'effect on hit', 'splash', 'snow', 'fireworks', 'force field', 'vortex'],
        features: ['particles', 'fluids'], nodes: ['particleSystem', 'forceField'], assets: ['particleSystem'],
        use: [
            'asset_write {"kind":"particleSystem","name":"Hit Sparks","preset":"sparks","set":{"emitters.0.looping":false,"emitters.0.spawn.1.params.bursts.0.cycles":1},"assignTo":["/Hit Sparks"]}: once, on an event',
            'asset_read {"kind":"particleSystem","example":true}: the presets and every module with its parameters',
            'a node of it: scene_edit create particleSystem, props {"playOnStart":false}; a script moves it, sets its tint and calls restart() or burst(count)',
        ],
        api: ['ParticleSystemNode.restart', 'ParticleSystemNode.burst', 'ParticleSystemNode.tint'],
        docs: ['studio/particles.md#modules', 'scripting/cookbook.md#a-burst-when-something-happens'],
        avoid: 'a pool of meshes or sprites moved by a script',
        script: 'the moment it plays, and its place and tint',
    },
    {
        id: 'ribbons', title: 'Lines, trails and 2D shapes',
        find: ['line', 'cable', 'rope', 'laser', 'beam', 'polyline', 'trail', 'ribbon', 'sword trail', 'slash', 'streak', 'exhaust', '2d shape', 'draw shape', 'polygon'],
        features: ['ribbons'], nodes: ['line', 'trail', 'rect2D', 'star2D', 'freeform2D'],
        use: ['scene_edit create line, its points in props; a script moves them (setPoint)', 'a trail goes under the node that moves, its look a preset (engine, blade, smoke, comet)', 'a sword: preset blade, its base and tip at the hilt and the point'],
        api: ['LineNode.setPoint', 'TrailNode.onTrailUpdate', 'DrawnShape2DNode'],
        docs: ['studio/lines-trails-shapes.md'],
        avoid: 'a stretched box for a line, or a mesh rebuilt each frame for a trail', script: 'where a line ends, and when a trail emits',
    },
    {
        id: 'cameraTextures', title: 'Cameras drawn into textures, and wide (fisheye, 360) cameras',
        find: ['security camera', 'monitor', 'minimap', 'mini map', 'rear view', 'portal', 'render texture', 'render to texture', 'picture in picture', 'fisheye', 'panorama', '360'],
        nodes: ['perspectiveCamera', 'camera2D', 'wideCamera'], assets: ['texture'],
        use: ['asset_write {"kind":"texture","name":"Monitor","data":{"renderTexture":[512,512]}}, then the camera\'s output is its id, and a material, sprite or uiImage shows it'],
        api: ['CameraNode.output', 'CameraNode.capture', 'WideCameraNode'],
        docs: ['scripting/rendering.md#drawing-into-a-texture', 'scripting/rendering.md#wide-cameras'],
        avoid: 'copying the canvas', script: 'capture() for a camera that updates only when asked',
    },
    {
        id: 'spriteEffects', title: 'Sprite effects: baked flipbooks that leave a stain (blood, impacts, a torch)',
        find: ['sprite effect', 'flipbook', 'blood', 'stain', 'splatter', 'impact effect', 'decal', 'bullet hole'],
        features: ['particles', 'decals'], nodes: ['spriteEffect', 'decal'], assets: ['spriteEffect'],
        use: ['asset_list {"kind":"spriteEffect"}, asset_write {"kind":"spriteEffect",...}; a node with assets {"spriteEffect":"Blood"}', 'a mark that stays: scene_edit create decal'],
        api: ['SpriteEffectNode.spawn'],
        docs: ['studio/sprite-effects.md', 'scripting/cookbook.md#blood-on-hit'],
        avoid: 'quads with an animated texture', script: 'SpriteEffectNode.spawn where the hit lands',
    },
    {
        id: 'camera', title: 'Camera rigs: follow, orbit, shake, first and third person',
        find: ['camera', 'camera shake', 'screen shake', 'shake', 'rumble', 'follow camera', 'third person', 'first person', 'top down', 'isometric', 'orbit', 'zoom', 'camera collision'],
        nodes: ['cameraRig', 'perspectiveCamera', 'camera2D', 'room2D'],
        use: ['scene_edit create cameraRig (it comes with its camera), followId the node it follows; preset: thirdPerson, overShoulder, firstPerson, topDown, isometric, sideScroller, cinematic',
            'a shake: rig.shake(0.5) from any script (props shakeDecay, shakeFrequency, shakePositionAmplitude); 2D: camera2D follows and stays in room2D'],
        api: ['CameraRigNode.shake', 'CameraRigNode.flyTo', 'Camera2DNode'],
        docs: ['scripting/characters-and-controllers.md#camera-rigs', 'scripting/cookbook.md#camera-shake', 'studio/tilemap-2d.md#2d-cameras-and-rooms'],
        avoid: 'random offsets on a camera, or following a target in onUpdate', script: 'when to shake, and how hard',
    },
    {
        id: 'physics', title: 'Physics: bodies, bounces, collisions, triggers, raycasts',
        find: ['physics', 'collision', 'collide', 'bounce', 'ball', 'rigid body', 'gravity', 'trigger', 'overlap', 'hit detection', 'raycast', 'throw', 'projectile', 'bullet', 'knock', 'push'],
        nodes: ['collider', 'trigger', 'body2D'],
        use: ['scene_edit create collider (mass, friction, restitution; shapes "fit") with its meshes under it; mass 0 is a wall; angularConstraints and linearConstraints lock axes',
            'trigger for goals, pickups and zones; project {"section":"layers"} names who hits whom', 'project {"section":"physics"}: gravity'],
        api: ['Node.velocity', 'Node.onCollision', 'Node.onTriggerEnter'],
        docs: ['scripting/motion-and-physics.md#giving-a-node-a-body', 'scripting/motion-and-physics.md#collisions-and-triggers', 'studio/physics.md#collider'],
        avoid: 'integrating a velocity and testing bounds by hand', script: 'setting velocity (a serve, a jump pad), and what a hit means (onCollision, onTriggerEnter)',
    },
    {
        id: 'character', title: 'Characters and controllers: players that walk, jump, crouch, climb',
        find: ['character', 'player', 'player movement', 'walk', 'run', 'jump', 'crouch', 'climb', 'vault', 'locomotion', 'platformer', 'movement', 'avatar', 'playable'],
        nodes: ['collider', 'character', 'controller', 'startPoint', 'characterBody2D'], assets: ['template'],
        use: ['asset_search {"kind":"prefab","query":"third person"}: a ready player first',
            'else a collider (capsule, angularConstraints [0,0,0]) holding a character (preset: arcade, platformer, souls, realistic, shooter) and a controller with controlSource "player"', 'a startPoint makes the player from its template'],
        api: ['CharacterNode.jump', 'ControllerNode'],
        docs: ['scripting/characters-and-controllers.md#control', 'studio/physics.md#character-setup', 'scripting/cookbook.md#start-a-game-mode-from-a-prefab'],
        avoid: 'reading keys and moving the body yourself', script: 'abilities of its own, patched into the intent in onThink',
    },
    {
        id: 'input', title: 'Input actions: keyboard, mouse, gamepad, touch',
        find: ['input', 'keyboard', 'key', 'gamepad', 'controller button', 'touch', 'touch control', 'mobile', 'swipe', 'drag', 'mouse', 'rebind', 'control'],
        features: ['input'],
        use: ['project {"section":"input","actions":[{"name":"Serve","bind":["key:Space","pad:a"]}]}', 'scripts read them: @onAction, Input.pressed, Input.value'],
        api: ['Input.pressed', 'Input.value'],
        docs: ['scripting/input.md#the-facade', 'scripting/input.md#prompts-for-the-players-device'],
        avoid: 'DOM key and pointer listeners', script: 'what an action does',
    },
    {
        id: 'ui', title: 'UI: HUD, menus, dialogs, world labels',
        find: ['ui', 'hud', 'menu', 'score', 'scoreboard', 'button', 'health bar', 'progress bar', 'pause menu', 'dialog box', 'label', 'text', 'inventory screen', 'language', 'translation'],
        features: ['ui'], nodes: ['uiCanvas', 'uiText', 'uiButton', 'uiMenu', 'uiProgressBar', 'uiWorldRoot'],
        use: ['scene_edit create uiCanvas and what is in it (uiMenu, uiDialog and the label presets come built)', 'project {"section":"uiTheme"} for styles, {"section":"strings"} for languages', 'ui {"action":"tree"} reads it, press and navigate test it'],
        docs: ['scripting/ui.md#writing-a-hud', 'scripting/ui.md#screens', 'scripting/cookbook.md#score-and-hud'],
        avoid: 'HTML over the canvas, or finding a text by name from a manager', script: 'a text or bar that listens for an event and shows it',
    },
    {
        id: 'templates', title: 'Templates, variants, spawning, autoloads',
        find: ['spawn', 'spawner', 'template', 'prefab', 'instance', 'variant', 'wave', 'pool', 'clone', 'copies', 'pickup', 'collectible', 'game manager', 'manager'],
        nodes: ['startPoint'], assets: ['template'],
        use: ['scene_edit makeTemplate, then create {"template":"Gem","at":[[0,1,0],[2,1,0]]}; makeVariant for a kind with other values', 'project {"section":"autoloads"}: templates made once and kept across scenes'],
        api: ['Scene.instantiate', 'Node.despawn'],
        docs: ['scripting/scene-and-app.md#spawning-from-templates', 'scripting/cookbook.md#spawning-from-templates', 'studio/scene-authoring.md#templates'],
        avoid: 'building the same nodes in code, or one script per colour of a thing', script: 'when and where to instantiate',
    },
    {
        id: 'events', title: 'Events: scripts that talk without knowing each other',
        find: ['event', 'message', 'signal', 'notify', 'broadcast', 'observer', 'game state'],
        use: ['Events.emit("app:Scored", 10) heard by @onEvent("app:Scored"); dispatchEvent at a node bubbles to its ancestors (@eventListener)'],
        api: ['Events.emit', 'Node.dispatchEvent'],
        docs: ['scripting/events.md#channels', 'scripting/events.md#the-decorators'],
        avoid: 'an event system of your own, or a manager every script looks up', script: 'both ends of it',
    },
    {
        id: 'animation', title: 'Animators: state machines, blend spaces, motion matching, faces',
        find: ['animation', 'animate', 'animator', 'clip', 'blend space', 'motion matching', 'ragdoll', 'attack animation', 'idle', 'facial', 'lip sync', 'pose', 'bone', 'foot ik', 'socket', 'reaction', 'stagger'],
        nodes: ['face'], assets: ['animController', 'animationField', 'motionDatabase', 'pose', 'boneMask', 'face'],
        use: ['asset_write {"kind":"animController",...} on a rig, assignTo the character\'s model; blend spaces and motion databases are states of it', 'one-shots: animator.playAction("Attack")'],
        api: ['Animator.playAction', 'Animator.setParameter'],
        docs: ['scripting/animation.md#driving-a-state-machine', 'scripting/animation.md#actions', 'studio/motion-matching.md'],
        avoid: 'playing clips and timing blends from a script', script: 'setting parameters and playing actions',
    },
    {
        id: 'sequencer', title: 'Sequences: cutscenes, timed moves, camera cuts',
        find: ['cutscene', 'cinematic', 'sequence', 'timeline', 'intro', 'camera cut', 'keyframe', 'tween', 'moving platform', 'movie'],
        features: ['sequencer'], nodes: ['sequence'], assets: ['sequence'],
        use: ['asset_write {"kind":"sequence",...,"assignTo":["/Intro"]}: tracks for transforms, properties, cameras, animation, audio, events'],
        api: ['SequenceNode.play', 'SequenceNode.onFinished'],
        docs: ['studio/sequencer.md#slots-tracks-and-sections', 'scripting/scene-and-app.md#sequences'],
        avoid: 'long chains of timers and lerps', script: 'play(), and what follows onFinished',
    },
    {
        id: 'audio', title: 'Sound, adaptive music, dialogue, footsteps, mixer',
        find: ['sound', 'audio', 'music', 'soundtrack', 'dialogue', 'voice', 'subtitle', 'caption', 'footstep', 'reverb', 'mixer', 'volume slider', 'beat', 'rhythm', 'impact sound', 'ducking'],
        nodes: ['spatialSound', 'ambientSound', 'music', 'dialogue', 'footsteps', 'reverbZone'], assets: ['sound', 'music', 'dialogue', 'surface'],
        use: ['asset_import with audio {"as":"effect"|"music"|"voice"}', 'asset_write music (tempo, sections, stems, event tracks), dialogue (lines, captions), surface (footsteps and impacts by material)', 'project {"section":"audio"}: buses, ducking, snapshots'],
        api: ['MusicNode.goTo', 'MusicNode.stinger', 'SoundNode.play'],
        docs: ['scripting/audio.md#one-shots', 'scripting/audio.md#music', 'studio/surfaces.md', 'scripting/cookbook.md#music-that-drives-the-application'],
        avoid: 'Web Audio nodes, or timers kept in step with music', script: 'the moment a sound plays, or a section changes',
    },
    {
        id: 'saves', title: 'Saves, checkpoints and settings',
        find: ['save', 'load game', 'checkpoint', 'persist', 'progress', 'high score', 'continue', 'settings', 'preference', 'local storage'],
        use: ['@save on a field, Saves.set / Saves.save / Saves.load; project {"section":"saves"}: version and folder'],
        api: ['Saves.save', 'Saves.set', 'PlayerPrefs'],
        docs: ['scripting/saves.md#the-saves-facade', 'scripting/cookbook.md#checkpoints-and-saving'],
        avoid: 'localStorage', script: 'when to save',
    },
    {
        id: 'materials', title: 'Materials, custom shaders, outlines',
        find: ['material', 'shader', 'custom shader', 'glsl', 'fragment', 'neon', 'glow', 'emissive', 'toon', 'cel shading', 'hologram', 'dissolve', 'texture', 'outline', 'skin', 'fluid shader', 'post process', 'screen effect'],
        features: ['celShading', 'blinnPhong', 'subsurface'], assets: ['material', 'texture'],
        use: ['material_write: pbr, cel, foliage, unlit; instanceOf for a colour of the same material', 'material_write {"name":"Flow","type":"custom","shader":{"source":"vec4 fragment() {...}","uniforms":[{"name":"pulse","type":"float","value":0}]}}: compiled, its errors by line; mode "screen" is a post effect',
            'a glow: emissive with emissiveIntensity, and bloom in project {"section":"render"}'],
        api: ['CustomMaterial', 'Texture.updateRegion'],
        docs: ['scripting/rendering.md#custom-materials', 'studio/models-and-materials.md#custom-materials', 'scripting/cookbook.md#a-custom-shader-driven-by-a-script'],
        avoid: 'building materials or compiling shaders through execute_js', script: 'uniforms that change as it runs (material.properties.set)',
    },
    {
        id: 'rendering', title: 'Lighting and look: exposure, bloom, GI, fog, reflections',
        find: ['light', 'lighting', 'bloom', 'exposure', 'fog', 'global illumination', 'gi', 'shadow', 'reflection', 'depth of field', 'motion blur', 'post processing', 'ambient occlusion', 'mood', 'night'],
        features: ['gi', 'ssr', 'ssil', 'volumetricFog', 'webgl2'], nodes: ['directionalLight', 'pointLight', 'spotlight', 'areaLight', 'skyLight', 'giVolume', 'lightProbe', 'volumetricFog', 'exposureVolume'],
        use: ['project {"section":"render"}: exposure, tone mapping, bloom, shadows, depth of field', 'lights take a preset (node_get lists them); world_edit bake "gi" or "probes"'],
        docs: ['studio/rendering.md#renderer-settings', 'scripting/rendering.md#render-settings', 'scripting/rendering.md#lights'],
        avoid: 'faking light with unlit colours', script: 'a look that changes as it runs',
    },
    {
        id: 'environment', title: 'Sky, weather, wind, water, clouds',
        find: ['sky', 'weather', 'rain', 'snow', 'storm', 'wind', 'water', 'ocean', 'sea', 'river', 'lake', 'swim', 'float', 'buoyancy', 'cloud', 'sun', 'day night', 'skybox', 'hdri'],
        features: ['skyAtmosphere', 'volumetricClouds', 'weather', 'water'], nodes: ['skyAtmosphere', 'skybox', 'volumetricClouds', 'weather', 'wind', 'waterVolume'],
        use: ['scene_edit create weather (preset: drizzle, rain, storm, lightSnow, blizzard), wind (breezy, windy, gale), skyAtmosphere, waterVolume; world_edit {"node":"/River","bake":"water"} bakes its flow'],
        docs: ['studio/water.md#water-volume', 'scripting/rendering.md#sun-and-sky', 'studio/scene-authoring.md#environment'],
        avoid: 'rain made of meshes, or a sine plane for water', script: 'changing it over time',
    },
    {
        id: 'landscape', title: 'Landscapes, foliage and many copies of a mesh',
        find: ['landscape', 'terrain', 'mountain', 'foliage', 'grass', 'forest', 'tree', 'instancing', 'many objects', 'open world', 'heightmap', 'rocks'],
        features: ['landscape', 'instancing'], nodes: ['landscape', 'instancedModel'], assets: ['terrainMaterial', 'model'],
        use: ['scene_edit create landscape, then world_edit terrain: sculpt, paint, foliage', 'instancedModel draws one model many times'],
        docs: ['studio/terrain.md#sculpt', 'studio/terrain.md#foliage', 'studio/scene-authoring.md#instanced-models'],
        avoid: 'a mesh node per blade, rock or tree', script: 'changes to the ground as it runs',
    },
    {
        id: 'world2d', title: '2D: tilemaps, sprites, rooms, 2D physics and lights',
        find: ['2d', 'tilemap', 'tile', 'sprite', 'pixel art', 'side scroller', 'parallax', 'tileset', 'autotile', '2d light', 'room', 'crt', 'scanlines', 'palette', 'dither', 'retro'],
        features: ['world2d', 'physics2d'], nodes: ['tilemap', 'sprite', 'animatedSprite', 'camera2D', 'room2D', 'parallaxLayer', 'characterBody2D', 'body2D', 'lightOccluder2D'], assets: ['tileset', 'spriteAnim'],
        use: ['workspace newScene with dimension "2D"; asset_write tileset; world_edit tiles draws rows with a legend', 'characterBody2D (preset) with a controller; its physics is the 2D world\'s',
            'a retro or pixel-art look: material_write {"name":"CRT","shader":{"effect":"crt"},"assignTo":["/Camera 2D"]}: crt, scanlines, lcd, palette, dither, posterize, heatHaze, underwater, shockwave, glitch'],
        docs: ['studio/tilemap-2d.md#2d-physics', 'scripting/characters-and-controllers.md#2d-characters', 'scripting/cookbook.md#a-2d-level-from-a-tilemap'],
        avoid: 'quads as tiles', script: 'rules on tiles (doors, crumbling ground)',
    },
    {
        id: 'vehicles', title: 'Vehicles, joints and cloth',
        find: ['car', 'vehicle', 'truck', 'kart', 'drive', 'wheel', 'race', 'racing', 'hinge', 'joint', 'rope', 'spring', 'pendulum', 'swing', 'hinged door', 'cloth', 'cape', 'flag', 'banner', 'motor'],
        features: ['vehicles', 'joints', 'cloth'], nodes: ['vehicle', 'joint', 'cloth'],
        use: ['scene_edit create vehicle (preset) and a controller that controls it: player or AI drives', 'joint: hinge, slider, spring, rope, wheel, with limits and motors; cloth hangs from what it is pinned to'],
        api: ['JointNode.setMotorTarget'],
        docs: ['studio/vehicles.md#presets', 'studio/joints.md#joint', 'scripting/motion-and-physics.md#vehicles'],
        avoid: 'faking a hinge or suspension with rotations', script: 'motor targets',
    },
    {
        id: 'data', title: 'Live data: sources and bindings, dashboards and digital twins',
        find: ['live data', 'data source', 'websocket', 'mqtt', 'http', 'sensor', 'telemetry', 'dashboard', 'digital twin', 'iot', 'api data', 'chart', 'bind data', 'embed', 'web page'],
        features: ['data'], nodes: ['dataBinding', 'boundModel', 'boundElementModel', 'boundSkybox'],
        use: ['project {"section":"data"}: the sources (WebSocket, SSE, HTTP, MQTT, the page)', 'scene_edit create dataBinding: writes readings into nodes with no script', 'project {"section":"embed"}: a web page that drives the application'],
        api: ['Data.get'],
        docs: ['studio/data.md#data-source', 'studio/data.md#data-binding', 'scripting/data.md'],
        avoid: 'fetch or WebSocket loops in a script', script: 'alarms and logic over the readings',
    },
    {
        id: 'scans', title: 'BIM and CAD models, point clouds, splats, volume scans',
        find: ['bim', 'ifc', 'cad', 'building model', 'point cloud', 'lidar', 'gaussian splat', 'splat', 'photogrammetry', 'ct scan', 'mri', 'dicom', 'volume scan', 'medical'],
        features: ['elements', 'pointClouds', 'splats', 'volumeScans'], nodes: ['pointCloud', 'splats', 'volumeScan', 'boundElementModel'], assets: ['pointCloud', 'splats', 'volumeScan'],
        use: ['asset_import the file (.las, .ply, .splat, .nii, a DICOM folder...), then a node of its type', 'an IFC model\'s parts are coloured, hidden and picked one by one'],
        docs: ['studio/elements.md#element-model', 'studio/point-clouds.md', 'studio/splats.md', 'studio/volume-scans.md'],
        avoid: 'a mesh per point or part', script: 'picking and what a pick shows',
    },
    {
        id: 'maps', title: 'Maps: a real place from satellite pictures and its relief',
        find: ['map', 'satellite', 'aerial', 'imagery', 'terrain of a real place', 'latitude', 'longitude', 'gps', 'geospatial', 'gis', 'earth', 'site plan'],
        features: ['mapTiles', 'data'], nodes: ['mapTiles', 'dataBinding'],
        use: ['scene_edit create mapTiles at a latitude and longitude, up to 50 km round it: east is +X, north is -Z, one unit a metre', 'open sources are there already; project {"section":"data"} maps adds the project\'s own', 'a dataBinding under it writes its date, place or source from live data', 'raise the camera\'s far to reach it'],
        api: ['MapTilesNode.toScene', 'MapTilesNode.toMap', 'MapTilesNode.heightAt'],
        docs: ['studio/map-tiles.md#the-map-tiles-card', 'studio/map-tiles.md#map-sources', 'studio/map-tiles.md#satellite-data'],
        avoid: 'a landscape or textured planes made to look like a place', script: 'placing things by latitude and longitude (toScene)',
    },
    {
        id: 'video', title: 'Video on screens, in the UI and as cutscenes',
        find: ['video', 'video screen', 'tv', 'mp4', 'film'],
        features: ['video'], nodes: ['videoScreen', 'video', 'uiVideo'], assets: ['video'],
        use: ['asset_import the .mp4 or .webm, then videoScreen (a screen in the world), uiVideo or a full-screen cutscene'],
        docs: ['scripting/video.md', 'studio/video.md#video-screens'],
        avoid: 'a <video> element', script: 'play, and what follows the end',
    },
    {
        id: 'multiplayer', title: 'Online play (NetSync)',
        find: ['multiplayer', 'online', 'network', 'netsync', 'co-op', 'versus', 'server', 'lobby', 'remote player', 'sync'],
        use: ['project {"section":"netsync"}: enabled, players, player template', '@synced fields, @netcall methods, Net.emit'],
        docs: ['scripting/multiplayer.md#where-am-i-thisnet', 'scripting/multiplayer.md#fields-every-player-sees-synced', 'studio/multiplayer.md'],
        avoid: 'a socket protocol of your own', script: 'who owns what, and what each side may call',
    },
];

/** Words too common to mean a system. */
const NOISE = new Set(['a', 'an', 'the', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'with', 'it', 'is', 'that', 'my', 'some', 'when', 'add', 'make', 'create', 'game']);

/** A word's stem, so "chasing", "chase" and "chases" are one. @param {string} w */
function stem(w) {
    let t = w.toLowerCase();
    if (t.length > 4) t = t.replace(/ies$/, 'y');
    for (const end of ['ing', 'ed', 'es', 's']) {
        if (t.endsWith(end) && !t.endsWith('ss') && t.length - end.length >= 3) { t = t.slice(0, -end.length); break; }
    }
    return t.length > 3 ? t.replace(/e$/, '') : t;
}

/** @param {string} s */
const words = s => s.split(/[^A-Za-z0-9]+/).filter(w => w && !NOISE.has(w.toLowerCase())).map(stem);

const PREPARED = SYSTEMS.map(card => ({ card, phrases: [...new Set([card.id, ...card.find])].map(words).filter(p => p.length) }));

/**
 * The cards that answer `need`, best first: each phrase of a card whose words are all in it counts, a longer one more.
 * @param {string} need @param {number} [limit] @returns {{ card: SystemCard, score: number }[]}
 */
export function matchSystems(need, limit = 6) {
    const said = new Set(words(need));
    return PREPARED
        .map(({ card, phrases }) => ({ card, score: phrases.reduce((n, p) => n + (p.every(w => said.has(w)) ? p.length ** 2 : 0), 0) }))
        .filter(m => m.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
}

/** One card in full. @param {SystemCard} c */
export function cardText(c) {
    return [
        `## ${c.title} (${c.id})`,
        ...(c.nodes ? [`Nodes: ${c.nodes.join(', ')}${c.assets ? `. Assets: ${c.assets.join(', ')}` : ''}`] : c.assets ? [`Assets: ${c.assets.join(', ')}`] : []),
        ...c.use.map(u => `- ${u}`),
        ...(c.api ? [`API: ${c.api.join(', ')}`] : []),
        `Docs: engine_api {"sections":${JSON.stringify(c.docs)}}`,
        `Not by hand: ${c.avoid}.`,
        `For a script: ${c.script}.`,
    ].join('\n');
}

/** Every system on a line. */
export function systemsMap() {
    return SYSTEMS.map(c => `${c.id}: ${c.title}`).join('\n');
}

/** What an answer that is not about a system leads with when a query names one: a line, not the card. @param {string} query */
export function systemsHint(query) {
    const [best, next] = matchSystems(query, 2);
    if (!best) return '';
    const line = (/** @type {SystemCard} */ c) => `Engine system: ${c.title}. ${c.use[0]} (engine_systems {"system":"${c.id}"} has the rest)`;
    return [best, ...(next && next.score >= best.score ? [next] : [])].map(m => line(m.card)).join('\n');
}

/** Said with a session's first editor_status, whole; later ones only point at the tool. */
export const SYSTEMS_DIGEST = 'Cleo is a framework, not a renderer with scripts. These systems are ready to use: '
    + 'engine_systems {"need":["..."]} gives the calls for each part of a request, before any script. Script only the rules that are this application\'s own.\n'
    + systemsMap();

/**
 * engine_systems: the cards for what is needed, one card, or the map.
 * @param {{ need?: string[], system?: string }} args
 */
export function answerSystems(args) {
    if (args.need?.length && args.system) throw new Error('Give need (what the application has to do) or system (a card\'s id), not both.');
    if (args.system) {
        const want = args.system.trim().toLowerCase();
        const card = SYSTEMS.find(c => c.id.toLowerCase() === want) ?? matchSystems(args.system, 1)[0]?.card;
        if (!card) throw new Error(`No system "${args.system}": ${SYSTEMS.map(c => c.id).join(', ')}.`);
        return { text: cardText(card) };
    }
    if (!args.need?.length) return { text: `${SYSTEMS_DIGEST}` };
    /** @type {Map<string, SystemCard>} */
    const cards = new Map();
    /** @type {string[]} */
    const lines = [];
    // One need is often a whole request: more of its systems are shown than of a need that names one thing.
    const each = args.need.length === 1 ? 6 : 2;
    for (const need of args.need) {
        const found = matchSystems(need, each);
        lines.push(`${need}: ${found.map(m => m.card.id).join(', ') || 'no engine system: a script (engine_api {"docs":"..."} searches the manual)'}`);
        for (const m of found) cards.set(m.card.id, m.card);
    }
    return { text: `${lines.join('\n')}\n\n${[...cards.values()].map(cardText).join('\n\n')}`.trim() };
}
