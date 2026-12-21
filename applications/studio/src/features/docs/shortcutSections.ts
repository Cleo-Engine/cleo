import type { ShortcutSection } from '@cleo/app-kit/ui'
import type { EditorMode } from '../engineContextTypes'

// Help ▸ Keyboard Shortcuts follows what is open: the keys of the tab or mode in front first, then those that work
// everywhere. Each table is a docs section (the dialog reads its rows from the bundled docs), so the keys are written
// once, on the page that describes them, and a test checks every section here has rows.

/** Save, undo, the command palette, help and the debugger: in every tab and mode. */
export const EVERYWHERE: ShortcutSection = { title: 'Everywhere', page: 'studio/interface', anchor: 'everywhere' }

/** The scene tree and the viewport: selecting, moving, the gizmo, the camera. */
const SCENE: ShortcutSection = { title: 'Scene and viewport', page: 'studio/interface', anchor: 'in-a-scene' }
const LANDSCAPE: ShortcutSection = { title: 'Landscape mode', page: 'studio/terrain', anchor: 'shortcuts' }
const TILEMAP: ShortcutSection = { title: 'Tilemap mode', page: 'studio/tilemap-2d', anchor: 'tilemap-keys' }
const TILE_SELECTION: ShortcutSection = { title: 'Selected tiles', page: 'studio/tilemap-2d', anchor: 'selecting-tiles' }
const SEQUENCER: ShortcutSection = { title: 'Sequencer timeline', page: 'studio/sequencer', anchor: 'timeline-keys' }
const MUSIC: ShortcutSection = { title: 'Music tab', page: 'studio/music', anchor: 'keys' }
// The other timelines: the wheel zooms, a right-drag pans and Ctrl + click picks several in every one of them.
const SOUND: ShortcutSection = { title: 'Sound timeline', page: 'studio/audio', anchor: 'timeline-keys' }
const DIALOGUE: ShortcutSection = { title: 'Dialogue voice lane', page: 'studio/dialogue', anchor: 'voice-lane-keys' }
const SPRITE_STRIP: ShortcutSection = { title: 'Sprite animation strip', page: 'studio/sprite-animation', anchor: 'strip-keys' }
const MODEL_PARTS: ShortcutSection = { title: 'Model parts', page: 'studio/models-and-materials', anchor: 'parts-keys' }
const SHADER_GRAPH: ShortcutSection = { title: 'Shader Graph', page: 'studio/models-and-materials', anchor: 'shader-graph-keys' }
const INSTANCES: ShortcutSection = { title: 'Instanced Models', page: 'studio/scene-authoring', anchor: 'instanced-model-keys' }
/** The Character Animation workspace's transport (play, Test, frame) and its graph. */
const ANIMATION: ShortcutSection = { title: 'Character animation', page: 'studio/animation', anchor: 'keys' }

/**
 * What each mode adds, in front of {@link EVERYWHERE}, and what the dialog says is open. Exhaustive, so a new mode has
 * to say which keys it has (none is an answer: its tab's own keys, if any, are documented on its page and belong here
 * once they are).
 */
export const MODE_SHORTCUTS: Record<EditorMode, { context: string; sections: readonly ShortcutSection[] }> = {
  // An Instanced Model's tools and its selected instances, in either.
  scene: { context: 'Scene', sections: [SCENE, INSTANCES] },
  template: { context: 'Template', sections: [SCENE, INSTANCES] },
  ui: { context: 'UI mode', sections: [SCENE] },
  landscape: { context: 'Landscape mode', sections: [LANDSCAPE, SCENE] },
  tilemap: { context: 'Tilemap mode', sections: [TILEMAP, TILE_SELECTION, SCENE] },
  // Sequencer mode keys the open scene: the timeline's keys, then the scene's.
  sequence: { context: 'Sequencer', sections: [SEQUENCER, SCENE] },
  music: { context: 'Music tab', sections: [MUSIC] },
  options: { context: 'Options', sections: [] },
  material: { context: 'Material tab', sections: [SHADER_GRAPH] },
  terrainMaterial: { context: 'Landscape material tab', sections: [] },
  // The Character Animation workspace's parts share one transport and its keys.
  stateMachine: { context: 'Animator', sections: [ANIMATION] },
  animation: { context: 'Clips', sections: [ANIMATION] },
  animationField: { context: 'Blend space', sections: [ANIMATION] },
  // A model tab picks its parts, and moves and frames them with the viewport's gizmo and camera.
  model: { context: 'Model tab', sections: [MODEL_PARTS, SCENE] },
  script: { context: 'Script tab', sections: [] },
  tileset: { context: 'Tileset tab', sections: [] },
  texture: { context: 'Texture tab', sections: [] },
  soundSample: { context: 'Sound tab', sections: [SOUND] },
  aiBrain: { context: 'AI brain tab', sections: [] },
  rig: { context: 'Skeleton', sections: [ANIMATION] },
  animOverview: { context: 'Character animation', sections: [ANIMATION] },
  particleSystem: { context: 'Particle system tab', sections: [] },
  surface: { context: 'Surface tab', sections: [] },
  dialogue: { context: 'Dialogue tab', sections: [DIALOGUE] },
  spriteAnim: { context: 'Sprite animation tab', sections: [SPRITE_STRIP] },
  face: { context: 'Face tab', sections: [] },
  spriteEffect: { context: 'Sprite effect tab', sections: [] },
  motionDatabase: { context: 'Motion database tab', sections: [] },
}

/** The dialog's tables for `mode`, its own first, and what to call it. */
export function shortcutsFor(mode: EditorMode): { context: string; sections: ShortcutSection[] } {
  const own = MODE_SHORTCUTS[mode]
  return { context: own.context, sections: [...own.sections, EVERYWHERE] }
}
