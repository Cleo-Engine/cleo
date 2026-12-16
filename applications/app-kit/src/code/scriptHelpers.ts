// The script editor's helpers: short recipes for what an application script does most (find a node, read an input
// action, wait, spawn, play a sound), each a snippet with the imports it needs and the page of the docs that
// explains it. Offered two ways: in the completion list where the cursor can take them (a statement inside a
// method, or a member of the class), and from the Helpers menu above the editor, grouped by what they are
// for. Pure data (tests/scriptHelpers.test.ts type-checks every snippet against the engine's declarations and
// checks every docs link lands on a heading).
import type { ImportNeeds } from './scriptImports';

export type HelperWhere = 'method' | 'class';

export interface ScriptHelper {
  id: string;
  /** What the menu and the completion list call it: what it does, in the user's words. */
  label: string;
  category: HelperCategory;
  /** A statement inside a method body, or a member of the class. */
  where: HelperWhere;
  /** A Monaco snippet (`${1:name}` placeholders, `$0` the end), indented two spaces a level. */
  snippet: string;
  imports?: ImportNeeds;
  /** The docs page that explains it, and the heading. */
  docs: { page: string; anchor?: string };
  /** More words the completion list matches it by. */
  keywords: string;
}

export const HELPER_CATEGORIES = ['Nodes', 'Input', 'Time', 'Spawning', 'Physics', 'Audio', 'Events', 'Saving', 'UI', 'Scenes'] as const;
export type HelperCategory = typeof HELPER_CATEGORIES[number];

const DECORATORS = 'cleo/decorators';

export const SCRIPT_HELPERS: readonly ScriptHelper[] = [
  // Nodes
  { id: 'find-node', label: 'Find a node by name', category: 'Nodes', where: 'method',
    snippet: "const ${1:door} = this.findNode('${2:Door}')$0",
    docs: { page: 'scripting/node-api', anchor: 'finding-nodes' }, keywords: 'findNode search lookup' },
  { id: 'get-node', label: 'Get a node by its path from this one', category: 'Nodes', where: 'method',
    snippet: "const ${1:lamp} = this.getNode<${2:Node}>('${3:../Lamp}')$0", imports: { cleo: ['Node'] },
    docs: { page: 'scripting/node-api', anchor: 'paths-getnode' }, keywords: 'getNode path parent sibling' },
  { id: 'child-field', label: 'Reference a child node (a field filled before onStart)', category: 'Nodes', where: 'class',
    snippet: "@child('${1:Muzzle}') ${2:muzzle}: ${3:Node}$0", imports: { cleo: ['Node'], [DECORATORS]: ['child'] },
    docs: { page: 'scripting/decorators', anchor: 'finding-nodes-child-find-and-node' }, keywords: 'child field reference' },
  { id: 'node-field', label: 'Reference a node by path (a field filled before onStart)', category: 'Nodes', where: 'class',
    snippet: "@node('${1:../Gate/Lamp}') ${2:lamp}: ${3:Node}$0", imports: { cleo: ['Node'], [DECORATORS]: ['node'] },
    docs: { page: 'scripting/decorators', anchor: 'finding-nodes-child-find-and-node' }, keywords: 'node path field reference' },
  { id: 'group-loop', label: 'Do something to every node in a group', category: 'Nodes', where: 'method',
    snippet: "for (const ${1:enemy} of this.scene.nodesInGroup('${2:enemies}')) {\n  $0\n}",
    docs: { page: 'scripting/node-api', anchor: 'groups' }, keywords: 'group nodesInGroup each all' },
  { id: 'distance', label: 'Distance to another node', category: 'Nodes', where: 'method',
    snippet: "const ${1:target} = this.findNode('${2:Player}')\nconst ${3:distance} = ${1:target} ? Vec.vec3.distance(this.worldPosition, ${1:target}.worldPosition) : Infinity$0",
    imports: { cleo: ['Vec'] }, docs: { page: 'scripting/math-and-utils', anchor: 'vectors-and-matrices' }, keywords: 'distance vec3 range near' },
  { id: 'attribute', label: 'A field the inspector shows and edits', category: 'Nodes', where: 'class',
    snippet: '@attribute ${1:speed} = ${2:5}$0', imports: { [DECORATORS]: ['attribute'] },
    docs: { page: 'scripting/decorators', anchor: 'inspector-attributes-attribute' }, keywords: 'attribute inspector field expose property' },
  { id: 'despawn', label: 'Despawn this node', category: 'Nodes', where: 'method',
    snippet: 'this.despawn()$0', docs: { page: 'scripting/lifecycle', anchor: 'spawning-and-despawning' }, keywords: 'despawn destroy remove hide' },

  // Input
  { id: 'input-started', label: 'When an action is pressed', category: 'Input', where: 'method',
    snippet: "if (Input.started('${1:Jump}')) {\n  $0\n}", imports: { cleo: ['Input'] },
    docs: { page: 'scripting/input', anchor: 'the-facade' }, keywords: 'input started pressed key button jump' },
  { id: 'input-held', label: 'While an action is held', category: 'Input', where: 'method',
    snippet: "if (Input.pressed('${1:Sprint}')) {\n  $0\n}", imports: { cleo: ['Input'] },
    docs: { page: 'scripting/input', anchor: 'the-facade' }, keywords: 'input held pressed hold key' },
  { id: 'input-vector', label: 'Read a movement stick or keys', category: 'Input', where: 'method',
    snippet: "const [${1:x}, ${2:y}] = Input.vector('${3:Move}')$0", imports: { cleo: ['Input'] },
    docs: { page: 'scripting/input', anchor: 'the-facade' }, keywords: 'input vector move stick axis wasd' },
  { id: 'on-action', label: 'A method run when an action is pressed', category: 'Input', where: 'class',
    snippet: "@onAction('${1:Jump}') ${2:jump}() {\n  $0\n}", imports: { [DECORATORS]: ['onAction'] },
    docs: { page: 'scripting/decorators', anchor: 'input-onaction' }, keywords: 'onAction input action handler' },

  // Time
  { id: 'after', label: 'Run something after a delay', category: 'Time', where: 'method',
    snippet: 'this.after(${1:2}, () => {\n  $0\n})', docs: { page: 'scripting/lifecycle', anchor: 'timers' }, keywords: 'after delay timer later timeout' },
  { id: 'every', label: 'Run something every few seconds', category: 'Time', where: 'method',
    snippet: 'this.every(${1:1}, () => {\n  $0\n})', docs: { page: 'scripting/lifecycle', anchor: 'timers' }, keywords: 'every repeat interval timer' },
  { id: 'every-method', label: 'A method run every few seconds', category: 'Time', where: 'class',
    snippet: '@every(${1:1}) ${2:tick}() {\n  $0\n}', imports: { [DECORATORS]: ['every'] },
    docs: { page: 'scripting/decorators', anchor: 'events-and-timers' }, keywords: 'every repeat interval timer method' },
  { id: 'hit-stop', label: 'Freeze the application for a hit (hit-stop)', category: 'Time', where: 'method',
    snippet: 'App.hitStop(${1:0.08})$0', imports: { cleo: ['App'] },
    docs: { page: 'scripting/lifecycle', anchor: 'time-scale-and-hit-stop' }, keywords: 'hitstop slow motion time scale freeze' },

  // Spawning
  { id: 'instantiate', label: 'Spawn a copy of a template', category: 'Spawning', where: 'method',
    snippet: "const ${1:copy} = this.scene?.instantiate('${2:Template}', { position: [${3:0}, ${4:0}, ${5:0}] })$0",
    docs: { page: 'scripting/scene-and-app', anchor: 'spawning-from-templates' }, keywords: 'instantiate spawn template prefab create' },

  // Physics
  { id: 'raycast-down', label: 'Cast a ray down from this node', category: 'Physics', where: 'method',
    snippet: 'const from = this.worldPosition\nconst ${1:hit} = this.scene.physics.raycast(from, [from[0], from[1] - ${2:10}, from[2]])\nif (${1:hit}) {\n  $0\n}',
    docs: { page: 'scripting/motion-and-physics', anchor: 'raycasting' }, keywords: 'raycast ray ground line trace' },
  { id: 'on-enter', label: 'A method run when something enters this trigger', category: 'Physics', where: 'class',
    snippet: "@onEnter('${1:Player}') ${2:entered}(other: Node) {\n  $0\n}", imports: { cleo: ['Node'], [DECORATORS]: ['onEnter'] },
    docs: { page: 'scripting/decorators', anchor: 'triggers-onenter-and-onexit' }, keywords: 'onEnter trigger overlap zone' },

  // Audio
  { id: 'play-sound', label: 'Play a Sound node', category: 'Audio', where: 'method',
    snippet: "const ${1:sound} = this.findNode('${2:Sound}') as SoundNode\n${1:sound}?.play()$0", imports: { cleo: ['SoundNode'] },
    docs: { page: 'scripting/audio', anchor: 'playing-a-sound' }, keywords: 'sound play audio sfx' },

  // Events
  { id: 'emit', label: 'Send an application event', category: 'Events', where: 'method',
    snippet: "Events.emit('${1:door:opened}', ${2:this})$0", imports: { cleo: ['Events'] },
    docs: { page: 'scripting/events', anchor: 'without-decorators' }, keywords: 'emit event send publish signal' },
  { id: 'listen', label: 'Listen for an application event while this node lives', category: 'Events', where: 'method',
    snippet: "this.listen('${1:door:opened}', (${2:door}) => {\n  $0\n})", docs: { page: 'scripting/events', anchor: 'without-decorators' },
    keywords: 'listen event on subscribe signal' },
  { id: 'on-event', label: 'A method run on an application event', category: 'Events', where: 'class',
    snippet: "@onEvent('${1:door:opened}') ${2:doorOpened}() {\n  $0\n}", imports: { [DECORATORS]: ['onEvent'] },
    docs: { page: 'scripting/events', anchor: 'the-decorators' }, keywords: 'onEvent event listener handler' },

  // Saving
  { id: 'save-value', label: 'Keep a value in the save', category: 'Saving', where: 'method',
    snippet: "SaveGame.set('${1:coins}', ${2:0})$0", imports: { cleo: ['SaveGame'] },
    docs: { page: 'scripting/save-game', anchor: 'the-savegame-facade' }, keywords: 'save set store keep' },
  { id: 'load-value', label: 'Read a value from the save', category: 'Saving', where: 'method',
    snippet: "const ${1:coins} = SaveGame.get<${2:number}>('${3:coins}', ${4:0})$0", imports: { cleo: ['SaveGame'] },
    docs: { page: 'scripting/save-game', anchor: 'the-savegame-facade' }, keywords: 'load get read save' },
  { id: 'save-field', label: 'A field the save keeps', category: 'Saving', where: 'class',
    snippet: '@save ${1:coins} = ${2:0}$0', imports: { [DECORATORS]: ['save'] },
    docs: { page: 'scripting/decorators', anchor: 'fields-for-the-inspector-and-saves' }, keywords: 'save field persist' },

  // UI
  { id: 'set-text', label: 'Set the text of a UI Text node', category: 'UI', where: 'method',
    snippet: "const ${1:label} = this.findNode('${2:Score}') as UITextNode\nif (${1:label}) ${1:label}.text = ${3:'0'}$0", imports: { cleo: ['UITextNode'] },
    docs: { page: 'scripting/ui', anchor: 'writing-a-hud' }, keywords: 'ui text label hud score' },

  // Scenes
  { id: 'load-scene', label: 'Load another scene', category: 'Scenes', where: 'method',
    snippet: "App.loadScene('${1:Level 2}')$0", imports: { cleo: ['App'] },
    docs: { page: 'scripting/scene-and-app', anchor: 'the-app-facade' }, keywords: 'load scene level change' },
  { id: 'pause', label: 'Pause or resume the application', category: 'Scenes', where: 'method',
    snippet: 'App.togglePause()$0', imports: { cleo: ['App'] },
    docs: { page: 'scripting/scene-and-app', anchor: 'the-app-facade' }, keywords: 'pause resume menu' },
];

/** The helpers that fit where the cursor is: a statement in a method, or a class member. */
export function helpersFor(where: 'method' | 'class' | 'module'): ScriptHelper[] {
  return where === 'module' ? [] : SCRIPT_HELPERS.filter(h => h.where === where);
}

/**
 * The snippet at an indentation: every line after the first prefixed with `indent`, as Monaco does for a
 * completion. For inserting it by hand (the Helpers menu), and for the suite.
 */
export function indentSnippet(snippet: string, indent: string): string {
  return snippet.replace(/\n/g, `\n${indent}`);
}

/** The snippet as plain code: each placeholder its default (`${1:door}` -> `door`, `$0` -> ''). */
export function snippetDefaults(snippet: string): string {
  let out = snippet;
  // Innermost first, until no placeholder is left: `${1:a ${2:b}}` would need two passes.
  for (let i = 0; i < 4; i++) out = out.replace(/\$\{\d+:([^{}]*)\}/g, '$1').replace(/\$\{\d+\|([^,|}]*)[^}]*\}/g, '$1');
  return out.replace(/\$\{\d+\}|\$\d+/g, '');
}
