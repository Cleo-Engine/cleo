import type { EditorMode } from '../engineContextTypes';

// The dock's panel titles and the docs page each panel's content is described on. A plain module (no
// React, no engine) so the docs coverage test can check every title against docs/studio/interface.md.

// The Scene panel hosts the mode-specific tree, so its tab label follows the mode.
export const PANEL_TITLES: Record<string, string> = {
  viewport: 'Viewport', scene: 'Scene', sceneAdd: 'Scene Elements', uiAdd: 'UI Elements', properties: 'Properties',
  scripts: 'Behaviors', logger: 'Logger', assets: 'Assets', debugger: 'Debugger', saves: 'Saves', mixer: 'Mixer',
  // The Character Animation workspace: each part's left rail (Overview, Parameters, Clips), its work surface beside the
  // character (Graph, Blend Space), and its right rail, which is Properties there as everywhere: what is selected.
  animOverview: 'Overview', animClips: 'Clips', animVariables: 'Parameters', animStateMachine: 'Properties', animGraph: 'Graph',
  animField: 'Properties', animFieldPlot: 'Blend Space',
  clipInspector: 'Properties', clipTimeline: 'Timeline',
  particleTransport: 'Particle Preview',
  tilemapTools: 'Tilemap Tools', tilemapLayers: 'Tilemap Layers',
  landscapeTools: 'Landscape Tools', landscapeLayers: 'Landscape Layers',
  rigFootPlacement: 'Foot Placement', rigRagdoll: 'Ragdoll', rigReactions: 'Reactions', rigBoneMasks: 'Bone Masks',
  musicTransitions: 'Transitions',
  shaderGraph: 'Shader Graph',
  optionsEngine: 'Engine', optionsEditor: 'Studio', optionsProject: 'Project',
  sequencer: 'Sequencer',
  // The AI agents (Claude Code, Codex), up in every mode and in Play while it is open (layout/DockLayout.tsx).
  agent: 'Agent',
};

/** Every title `panelTitle` can return beyond PANEL_TITLES, for the coverage test. */
export const MODE_PANEL_TITLES = ['Skeleton', 'Parts', 'Material', 'Landscape Material', 'Tileset', 'Brain', 'Particle System', 'Texture', 'Sound', 'Surface', 'Music', 'Dialogue', 'Sprite Animation', 'Motion Database'] as const;

export function panelTitle(id: string, mode: EditorMode): string {
  if (id === 'scene' && (mode === 'stateMachine' || mode === 'rig' || mode === 'animation')) return 'Skeleton';
  if (id === 'scene' && mode === 'model') return 'Parts';
  if (id === 'properties') {
    if (mode === 'material') return 'Material';
    if (mode === 'terrainMaterial') return 'Landscape Material';
    if (mode === 'tileset') return 'Tileset';
    if (mode === 'aiBrain') return 'Brain';
    if (mode === 'particleSystem') return 'Particle System';
    if (mode === 'spriteEffect') return 'Sprite Effect';
    if (mode === 'motionDatabase') return 'Motion Database';
    if (mode === 'texture') return 'Texture';
    if (mode === 'soundSample') return 'Sound';
    if (mode === 'surface') return 'Surface';
    if (mode === 'music') return 'Music';
    if (mode === 'dialogue') return 'Dialogue';
    if (mode === 'spriteAnim') return 'Sprite Animation';
    if (mode === 'rig') return 'Skeleton';
  }
  return PANEL_TITLES[id];
}

/** Where a dock tab's own card comes from: the "Every panel" table. */
export const PANEL_TAB_DOC_PAGE = 'studio/interface';
export const PANEL_TAB_DOC_SECTION = 'every-panel';

/**
 * The page that documents what a mode puts in the viewport and in Properties — the outermost scope of
 * every title inside those panels. Exhaustive, so a new mode has to say where it is documented.
 */
export const MODE_DOC_PAGE: Record<EditorMode, string> = {
  scene: 'studio/scene-authoring',
  template: 'studio/scene-authoring',
  landscape: 'studio/terrain',
  tilemap: 'studio/tilemap-2d',
  ui: 'studio/ui',
  options: 'studio/options',
  material: 'studio/models-and-materials',
  terrainMaterial: 'studio/terrain',
  stateMachine: 'studio/animation',
  animation: 'studio/animation',
  animationField: 'studio/animation',
  model: 'studio/models-and-materials',
  script: 'studio/scripting-workflow',
  tileset: 'studio/tilemap-2d',
  texture: 'studio/assets',
  soundSample: 'studio/audio',
  aiBrain: 'studio/ai-brains',
  rig: 'studio/animation',
  animOverview: 'studio/animation',
  particleSystem: 'studio/particles',
  sequence: 'studio/sequencer',
  surface: 'studio/surfaces',
  music: 'studio/music',
  dialogue: 'studio/dialogue',
  spriteAnim: 'studio/sprite-animation',
  face: 'studio/faces',
  spriteEffect: 'studio/sprite-effects',
  motionDatabase: 'studio/motion-matching',
};

const PANEL_DOC_PAGE: Record<string, string> = {
  sceneAdd: 'studio/scene-authoring', uiAdd: 'studio/scene-authoring',
  scripts: 'studio/scripting-workflow',
  logger: 'studio/interface', assets: 'studio/assets',
  debugger: 'studio/debugging',
  saves: 'studio/saves',
  mixer: 'studio/audio',
  animOverview: 'studio/animation', animClips: 'studio/animation', animVariables: 'studio/animation',
  animStateMachine: 'studio/animation', animGraph: 'studio/animation',
  animField: 'studio/animation', animFieldPlot: 'studio/animation',
  clipInspector: 'studio/animation', clipTimeline: 'studio/animation',
  particleTransport: 'studio/particles',
  tilemapTools: 'studio/tilemap-2d', tilemapLayers: 'studio/tilemap-2d',
  landscapeTools: 'studio/terrain', landscapeLayers: 'studio/terrain',
  // The ragdoll is documented with the rest of physics.
  rigFootPlacement: 'studio/animation', rigRagdoll: 'studio/physics', rigReactions: 'studio/reactions', rigBoneMasks: 'studio/animation',
  musicTransitions: 'studio/music',
  shaderGraph: 'studio/models-and-materials',
  optionsEngine: 'studio/options', optionsEditor: 'studio/options', optionsProject: 'studio/options',
  sequencer: 'studio/sequencer',
  // Each addon panel narrows this to its own page (AddonPanelSpec.docPage).
  addonPanel: 'studio/addons',
  agent: 'studio/ai-agent-link',
};

/** The docs page a panel's content is described on, in a mode. */
export function panelDocPage(id: string, mode: EditorMode): string {
  if (id === 'viewport') return MODE_DOC_PAGE[mode];
  if (id === 'scene') {
    const title = panelTitle(id, mode);
    return title === 'Skeleton' ? 'studio/animation' : title === 'Parts' ? 'studio/models-and-materials' : 'studio/scene-authoring';
  }
  // Scene-like modes show the node inspector; PropertyEditor declares that page itself, so a model tab's
  // mesh controls (models-and-materials) and its node inspector each resolve where they are documented.
  if (id === 'properties') return MODE_DOC_PAGE[mode];
  // The motion database tab's Timeline is the Clip Player's panel, documented with the database.
  if (id === 'clipTimeline' && mode === 'motionDatabase') return MODE_DOC_PAGE[mode];
  return PANEL_DOC_PAGE[id] ?? MODE_DOC_PAGE[mode];
}
