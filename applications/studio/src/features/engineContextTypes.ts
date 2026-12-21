import type { AnimationCompatibility, BoneMapping, HullQuality, Skin } from "cleo";
import type { MaterialImportNote, UnresolvedTexture } from "../utils/modelImport";
import type { PartInfo, PartGroup } from "../utils/submeshGroups";
import type { ModelLodDef } from "../utils/models";
import type { AssetKind } from "../utils/vfs";
import type { AssetProvenance } from "./assetSources/types";
import type { ModelAsset } from "../utils/models";
import type { MaterialAsset } from "../utils/materials";

// A mesh awaiting user review in the import modal (parsed but not yet committed to the library).
export type PendingModelImportView = {
  bundleName: string;
  subMeshCount: number;
  materialCount: number;
  /** Referenced texture files not present in the upload — pickable. `from` names the material + slot. */
  missing: UnresolvedTexture[];
  /**
   * References no upload can fix: a texture embedded in the model itself that could not be decoded
   * (a .dds/.tga payload, or raw pixels). Not pickable.
   */
  unloadable: UnresolvedTexture[];
  sizeRadius: number;     // combined bounding radius at scale 1 (diameter = 2*radius)
  /** One entry per sub-mesh, in parse order — what the modal's grouping editor lists and drags. */
  parts: PartInfo[];
  /**
   * Whether "Normalize size" starts on. On for a file of unknown scale; off for one an asset source says is
   * already in metres (ModelImportOptions.normalizeByDefault).
   */
  normalizeByDefault?: boolean;
  /** Where the files were downloaded from, when an asset source sent them (features/assetSources). */
  provenance?: AssetProvenance;
  /** What the import rules made of each material, and why (graphics/utils/importMaterialRules.ts). */
  materialNotes?: MaterialImportNote[];
};

/** What an import is told about the files beyond the files themselves (an asset source's download). */
export type ModelImportOptions = {
  /** Kept on every model and material asset the import makes. */
  provenance?: AssetProvenance;
  /** The name for the asset(s) of a single-model import, in place of the file's. */
  name?: string;
  /** Whether the review modal's "Normalize size" starts on (default on). */
  normalizeByDefault?: boolean;
  /**
   * The model's own asset-explorer folder, laid out by utils/importLayout.ts (a folder per material, Shared), in
   * place of a new one named after the model inside the folder being browsed. An import of several models makes a
   * folder for each inside it.
   */
  folder?: string;
  /**
   * The review modal's answer given up front (the agent's asset_import): the import runs without the modal, as if
   * these were chosen in it. Absent, the modal asks.
   */
  decision?: Partial<Pick<ModelImportDecision, 'normalize' | 'targetSize' | 'separate' | 'merge' | 'center'>>;
};

/** What an import made: the model assets and material assets it added to the library, in order. */
export type ModelImportResult = {
  models: ModelAsset[];
  materials: MaterialAsset[];
};
// The user's decision from the import modal.
export type ModelImportDecision = {
  extraFiles: File[];     // textures uploaded to fill missing references (aliased to expected names)
  normalize: boolean;
  targetSize: number;     // desired bounding diameter in world units
  /** Split the file's sub-models into one ModelAsset each, instead of a single asset for the whole file. */
  separate: boolean;
  /**
   * Collapse the file's sub-meshes into ONE mesh carrying one submesh per material — the opposite of
   * `separate`. Merged, a character is one node with one Animator instead of several over one skeleton.
   */
  merge: boolean;
  /**
   * Centre the model on the origin: the middle of everything it draws, all its parts moved together. Off,
   * only a model the file places away from the origin is moved (recenterIfOffOrigin). Separate and grouped
   * assets are each centred on their own parts either way.
   */
  center?: boolean;
  /**
   * How to partition the sub-meshes into assets when `separate` and `merge` are BOTH on: one asset per
   * group, each group merged into a single mesh. Indices address the REVIEW-TIME sub-mesh order, so the
   * import re-validates them (isValidGrouping) — supplying missing textures re-parses the bundle.
   */
  groups?: PartGroup[];
};

/** A bone the mapping table lists in a target-joint dropdown: its node index and display name. */
export type RetargetBoneOption = { node: number; name: string };
/**
 * Where an import group's clips are stored (utils/animationImportBatch.ts): on a skeleton asset the project already has
 * that holds their bones, on a new skeleton asset made from theirs, or retargeted now onto the character's skeleton.
 */
export type AnimationImportDestination =
  | { kind: 'existing'; rigId: string; rigName: string }
  | { kind: 'new'; name: string }
  | { kind: 'bake' };

/**
 * The files of a batch that share one skeleton, awaiting review: their clips, already moved onto the group's skeleton,
 * each with a compatibility report against the character's, and the one bone mapping they share.
 */
export type AnimationImportGroupView = {
  /** The files in the group, by name. */
  files: string[];
  /** `file` is which of them the clip came from. `animatedNodes` are the group-skeleton bones THIS clip drives, so
   *  the modal can recount matched/missing against the edited mapping. */
  clips: { file: string; name: string; report: AnimationCompatibility; animatedNodes: number[] }[];
  /** The group-skeleton→character bone mapping the reports were computed from. Edited in the modal. */
  mapping: BoneMapping;
  /** Group bones the clips animate (the mapping's left column). */
  sourceBones: RetargetBoneOption[];
  /** The group's skeleton, for the bone mapper's side-by-side view. */
  sourceSkin: Skin;
  /** Where the clips can go, and where they go unless changed (one of `destinations`). */
  destinations: AnimationImportDestination[];
  destination: AnimationImportDestination;
};

// A batch of animation files awaiting one review: grouped by skeleton (see AnimationImportGroupView), against the
// character they are being imported onto.
export type PendingAnimationImportView = {
  /** Every file of the batch that parsed, by name. */
  files: string[];
  groups: AnimationImportGroupView[];
  /** Every joint of the character (the dropdowns), and its skeleton, for the bone mapper. */
  targetBones: RetargetBoneOption[];
  targetSkin: Skin;
  /** The character the clips are being imported onto. */
  targetName: string;
};
/** The rig picker's data: which skinned models the animation could be retargeted onto. */
export type PendingRigPickView = { fileName: string; models: { id: string; name: string }[] };

/** What the review decided for one group, parallel to {@link PendingAnimationImportView.groups}. */
export type AnimationImportGroupDecision = {
  include: boolean[];
  mapping: BoneMapping;
  /**
   * Per-clip name as typed in the modal, parallel to `include`; blank or missing keeps the parsed name.
   * Rename HERE: a later rename rewrites state-machine references but not Animation Field samples.
   */
  names?: string[];
  /** Where the group's clips are stored; a new skeleton carries the name typed for it. */
  destination: AnimationImportDestination;
};

export type AnimationImportDecision = { groups: AnimationImportGroupDecision[] };

export type { ShapeDescription } from '@cleo/app-kit/gizmo/shapeDescription';




// Soft pastel-blue editor viewport background, used across every editor mode.
export const EDITOR_CLEAR_COLOR: [number, number, number, number] = [0.68, 0.80, 0.90, 1.0];
export const LEGACY_CLEAR_COLOR = [0.65, 0.65, 0.71];

export type EditorMode = 'scene' | 'landscape' | 'tilemap' | 'ui' | 'template' | 'options' | 'material' | 'terrainMaterial' | 'stateMachine' | 'animation' | 'animationField' | 'model' | 'script' | 'tileset' | 'texture' | 'soundSample' | 'aiBrain' | 'rig' | 'animOverview' | 'particleSystem' | 'sequence' | 'surface' | 'music' | 'dialogue' | 'spriteAnim' | 'face' | 'spriteEffect' | 'motionDatabase';

/**
 * Whether a mode paints the 3D viewport, or replaces it with a full-panel editor of its own; the
 * viewport's floating chrome is gated on it. Exhaustive by design — a new mode with no entry is a
 * compile error.
 */
export const MODE_RENDERS_VIEWPORT: Record<EditorMode, boolean> = {
  scene: true,
  landscape: true,
  tilemap: true,
  ui: true,
  template: true,
  // Deliberately true: renderer options are judged against a live render, and the on-screen touch
  // controls (Project ▸ Input) against what is actually behind them.
  options: true,
  material: true,        // preview sphere
  terrainMaterial: true, // preview sphere
  stateMachine: true,    // the character, beside the graph's own dock panel (animGraph)
  animation: true,       // the clip player plays the clip on a character of its rig
  animationField: true,  // the blend-space plot is translucent over the 3D preview
  motionDatabase: true,  // the character, driven over the ground
  model: true,
  script: false,         // ScriptTabView fills the panel
  tileset: false,        // TilesetTabView fills the panel
  aiBrain: false,        // the brain's graph canvas fills the panel, like the script and tileset editors
  rig: true,             // a skeleton has no mesh, so the viewport shows a model built on it
  animOverview: true,    // the rig tab's Overview: the same preview character, playing
  texture: false,        // TextureTabView fills the panel
  soundSample: false,    // SoundTabView fills the panel
  particleSystem: true,  // the effect plays in a staging scene over a ground plane
  sequence: true,        // the open scene itself, previewed at the playhead
  surface: false,        // two sound choices on a page: no viewport
  music: false,          // the music's arrangement fills the panel
  dialogue: false,       // the lines and the selected one's voice fill the panel
  spriteAnim: false,     // the preview, frames and state graph fill the panel
  face: true,            // a character the face is tried on
  spriteEffect: true,    // the effect plays in a staging scene over a ground plane
};

/**
 * Whether a mode's scene gets Studio's helper overlays — light / camera / probe / sound icons, collider
 * wireframes. True where the scene is AUTHORED; false where it is a STAGING scene Studio builds to
 * preview one asset (its key/fill lights are Studio's, not the user's), and for modes that draw no
 * scene at all. Exhaustive, like MODE_RENDERS_VIEWPORT: a new mode without an entry is a compile error,
 * which is the point — the light icons in the animation editors were a mode nobody had asked this about.
 */
export const MODE_SHOWS_SCENE_HELPERS: Record<EditorMode, boolean> = {
  scene: true,
  landscape: true,
  tilemap: true,
  ui: true,
  template: true,
  options: true,
  model: true,           // a model asset can carry its own lights and colliders
  material: false,
  terrainMaterial: false,
  stateMachine: false,
  animation: false,
  animationField: false,
  motionDatabase: false,
  rig: false,
  animOverview: false,
  script: false,
  tileset: false,
  aiBrain: false,
  texture: false,
  soundSample: false,
  particleSystem: false, // a staging scene: its lights and ground are Studio's
  sequence: true,        // the open scene, authored: its lights and cameras are what gets keyed
  surface: false,
  music: false,
  dialogue: false,
  spriteAnim: false,
  face: false,
  spriteEffect: false,
};

/**
 * Modes whose whole subject is a SKELETON, so its bone overlay is always drawn — by
 * `AnimationSkeletonTool` — whatever the viewport's Skeletons debug toggle says. The toggle (and
 * `DebugSkeletonOverlay`, which it drives) belongs to every other mode, where bones are a debugging aid
 * rather than the thing being edited. `renderer.setSkeletonOverlay` is one global slot, so exactly one of
 * the two may write it in any mode, and this table is what decides which. Exhaustive, like
 * MODE_RENDERS_VIEWPORT: a new mode must say which it is.
 */
export const MODE_SKELETON_OWNER: Record<EditorMode, boolean> = {
  scene: false,
  landscape: false,
  tilemap: false,
  ui: false,
  template: false,
  options: false,
  material: false,
  terrainMaterial: false,
  stateMachine: true,
  animation: false,     // the Clips part shows the character; the Skeletons overlay decides its bones
  animationField: false, // likewise the blend space
  motionDatabase: false,
  rig: true,
  animOverview: false,  // the Overview shows the character, not its bones: the Skeletons overlay decides
  model: false,
  script: false,
  tileset: false,
  aiBrain: false,
  texture: false,
  soundSample: false,
  particleSystem: false,
  sequence: false,
  surface: false,
  music: false,
  dialogue: false,
  spriteAnim: false,
  face: false,
  spriteEffect: false,
};
// The gizmo types live with the gizmo math in the app-kit; re-exported so editor code keeps one import.
export type { GizmoMode, GizmoSpace } from '@cleo/app-kit/gizmo/types';
export type SavingState = 'idle' | 'saving' | 'saved' | 'error';

// Browser-style editor tabs. `editorMode` is derived from the active tab (see EngineProvider). The scene
// tab hosts the open scene asset; the library tabs each own a live edit session (a throwaway Scene in
// tabRuntimeRef), except 'script' and 'tileset', which own no 3D scene and get no tabRuntimeRef entry.
export type TabKind = 'scene' | 'template' | 'material' | 'terrainMaterial' | 'stateMachine' | 'animation' | 'animationField' | 'model' | 'script' | 'tileset' | 'texture' | 'soundSample' | 'aiBrain' | 'rig' | 'particleSystem' | 'sequence' | 'surface' | 'music' | 'dialogue' | 'spriteAnim' | 'face' | 'spriteEffect' | 'motionDatabase';

/**
 * The Studio mode a library tab puts Studio into. Exhaustive, like `MODE_RENDERS_VIEWPORT` above — a
 * new tab kind with no entry is a compile error, which is the point: this used to be a `?:` chain ending
 * in `: 'template'`, so a kind nobody remembered to add silently opened as a TEMPLATE tab, showing the
 * wrong panels with no error anywhere.
 *
 * The scene tab is absent on purpose: its mode is the Main tab's sub-mode (`mainMode`), not a constant.
 */
export const TAB_EDITOR_MODE: Record<Exclude<TabKind, 'scene'>, EditorMode> = {
  template: 'template',
  material: 'material',
  terrainMaterial: 'terrainMaterial',
  stateMachine: 'stateMachine',
  animation: 'animation',
  animationField: 'animationField',
  motionDatabase: 'motionDatabase',
  model: 'model',
  script: 'script',
  tileset: 'tileset',
  aiBrain: 'aiBrain',
  rig: 'rig',
  texture: 'texture',
  soundSample: 'soundSample',
  particleSystem: 'particleSystem',
  sequence: 'sequence',
  surface: 'surface',
  music: 'music',
  dialogue: 'dialogue',
  spriteAnim: 'spriteAnim',
  face: 'face',
  spriteEffect: 'spriteEffect',
};

/**
 * The modes a template tab switches between: Scene (its subtree in the viewport, the `'template'` mode) and UI
 * (the scene tab's UI mode, on the template's own UI).
 */
export type TemplateMode = 'scene' | 'ui';

/**
 * The views a rig tab switches between: the Character Animation workspace's Overview (what the character has, what
 * it still needs, the way into each part: the `'animOverview'` mode) and its Skeleton part (the bones, sockets,
 * foot placement, ragdoll: the `'rig'` mode). One tab and one preview character for both. Absent means Skeleton,
 * which is what every rig tab was before the Overview.
 */
export type RigView = 'overview' | 'skeleton';

/**
 * The mode Studio is in for `tab`: the scene tab's sub-mode (`mainMode`), a template tab's own mode (its UI mode is
 * the scene tab's `'ui'`, its Scene mode `'template'`), or the one mode every other tab kind has.
 */
export function editorModeOf(tab: Pick<EditorTab, 'kind' | 'templateMode' | 'rigView'>, mainMode: EditorMode): EditorMode {
  if (tab.kind === 'scene') return mainMode;
  if (tab.kind === 'template' && tab.templateMode === 'ui') return 'ui';
  if (tab.kind === 'rig' && tab.rigView === 'overview') return 'animOverview';
  return TAB_EDITOR_MODE[tab.kind];
}

/** What a mode asked of a rig tab sets it to: the Overview, the Skeleton part, or null for any other mode. */
export function rigViewFor(mode: EditorMode): RigView | null {
  if (mode === 'animOverview') return 'overview';
  return mode === 'rig' ? 'skeleton' : null;
}

/** What a mode asked of a template tab sets it to: UI, or Scene (asked as `'scene'` or `'template'`); null for any other. */
export function templateModeFor(mode: EditorMode): TemplateMode | null {
  if (mode === 'ui') return 'ui';
  return mode === 'scene' || mode === 'template' ? 'scene' : null;
}

/**
 * Whether a tab's contents may drive AUTO-EXPOSURE. Exhaustive, like `MODE_RENDERS_VIEWPORT` above — a
 * new tab kind with no entry is a compile error.
 *
 * Only the scene tab. Every other tab renders a throwaway session lit by
 * `createMaterialPreviewScene`'s fixed key/fill studio rig, which has nothing to do with the project —
 * so an exposure metered from it is meaningless, and it drifts as the preview subject changes. With
 * metering suppressed those tabs fall back to the AUTHORED exposure, which keeps every thumbnail in the
 * asset library comparable with the others and stable as the scene is retuned.
 *
 * `template` is false deliberately: it is a throwaway edit session under the preview rig, not the
 * project's scene. Except a template with a sun of its own (an Environment): that one is lit by its own
 * light and sky, not the rig, so it meters — see `tabMetersExposure`, which is what the wiring reads.
 */
export const TAB_METERS_EXPOSURE: Record<TabKind, boolean> = {
  scene: true,           // the project's scene, in every one of its sub-modes
  template: false,
  material: false,       // preview sphere
  terrainMaterial: false,// preview sphere
  stateMachine: false,
  animation: false,
  animationField: false,
  motionDatabase: false,
  model: false,
  script: false,         // no viewport at all
  tileset: false,        // no viewport at all
  aiBrain: false,        // no viewport at all
  texture: false,        // no viewport at all
  soundSample: false,    // no viewport at all
  rig: false,            // a preview character under a fixed studio rig, like every other asset preview
  particleSystem: false, // a staging scene under the preview rig, like the material and field previews
  // A Sequencer tab shows the open scene itself (it has no session scene of its own), and what it keys —
  // lights, the hour, exposure — must be judged at the scene's own exposure.
  sequence: true,
  surface: false,        // no viewport at all
  music: false,          // no viewport at all
  dialogue: false,       // no viewport at all
  spriteAnim: false,
  face: false,           // no viewport at all
  spriteEffect: false,
};

/**
 * Whether a tab meters exposure: its kind's `TAB_METERS_EXPOSURE` entry, or a template tab whose content brings
 * its own sun (`ownLighting`, set when `yieldPreviewLight` took the viewing light out).
 *
 * Such a template is an environment — a sun, a sky, clouds — lit by itself, so the fixed preview exposure has
 * nothing to stand for: a night or dusk environment at that daylight exposure rendered pure black. Metered, it
 * shows the way the scene it is placed in would, under the open scene's exposure settings.
 */
export function tabMetersExposure(kind: TabKind, ownLighting?: boolean): boolean {
  return TAB_METERS_EXPOSURE[kind] || (kind === 'template' && !!ownLighting);
}

/**
 * Whether a tab's contents run the POST-PROCESS CHAIN. Exhaustive, like the tables above — a new tab
 * kind with no entry is a compile error.
 *
 * The scene tab, and for the same underlying reason `TAB_METERS_EXPOSURE` is: almost every other tab
 * renders a throwaway preview session, and a preview is a picture of the ASSET rather than of the
 * project's look. Someone judging a roughness value wants to see the material, not the material behind
 * whatever bloom, depth of field, vignette and grain the scene happens to be authored with. The
 * particle tab is the exception: bloom is half of what an emissive effect looks like.
 *
 * Kept as its own table rather than folded into `TAB_METERS_EXPOSURE`: the two answer different
 * questions (may this drive exposure adaptation / should this wear the project's look), and the
 * particle tab is exactly a kind that wants one without the other.
 *
 * Antialiasing is not covered here. TAA resolves inside the scene render rather than in the chain, so
 * it keeps running everywhere and previews stay free of crawling edges.
 */
export const TAB_RUNS_POST_PROCESSING: Record<TabKind, boolean> = {
  scene: true,           // the project's scene, in every one of its sub-modes
  template: false,
  material: false,       // preview sphere
  terrainMaterial: false,// preview sphere
  stateMachine: false,
  animation: false,
  animationField: false,
  motionDatabase: false,
  model: false,
  script: false,         // no viewport at all
  tileset: false,        // no viewport at all
  aiBrain: false,        // no viewport at all
  texture: false,        // no viewport at all
  soundSample: false,    // no viewport at all
  rig: false,            // a preview character under a fixed studio rig, like every other asset preview
  // The one asset preview that DOES wear the chain: an additive effect's look is mostly its bloom, and an
  // HDR spark judged without it reads as a flat dot. Exposure stays authored (see TAB_METERS_EXPOSURE).
  particleSystem: true,
  // The open scene, wearing its own look: a cinematic is judged as it will play.
  sequence: true,
  surface: false,
  music: false,
  dialogue: false,
  spriteAnim: false,
  face: false,
  spriteEffect: true,
};

/**
 * The library asset a tab kind edits, or null when it edits no asset of its own. Exhaustive, like the
 * tables above — a new tab kind with no entry is a compile error.
 *
 * Most kinds are spelled exactly as their `AssetKind`, and code has repeatedly leaned on that by casting
 * `tab.kind as AssetKind`. Two are not: `'scene'` edits the OPEN scene rather than an asset the tab names,
 * and `'animation'` edits a skinned NODE's state machine — a model, and one addressed by node id at that.
 * An unchecked cast silently builds a key that matches nothing, so the tab never goes stale and the user
 * keeps editing against superseded data with nothing shown. Look the kind up here instead.
 *
 * Distinct from `KIND_LABEL` (prose) and from `assetIdOfTab` in `utils/tabState.ts` (which field holds the
 * id): this answers what KIND that id names, and the two must agree for a tab to take part in the
 * stale-dependency cascade.
 */
export const TAB_ASSET_KIND: Record<TabKind, AssetKind | null> = {
  scene: null,           // edits the open scene, which the tab does not name; handled separately
  template: 'template',
  material: 'material',
  terrainMaterial: 'terrainMaterial',
  stateMachine: null,    // a NODE's state machine, addressed by node id — not a library asset
  animation: 'animation',
  animationField: 'animationField',
  motionDatabase: 'motionDatabase',
  model: 'model',
  script: 'script',
  tileset: 'tileset',
  aiBrain: 'aiBrain',
  texture: 'texture',
  soundSample: 'soundSample',
  rig: 'rig',
  particleSystem: 'particleSystem',
  sequence: 'sequence',
  surface: 'surface',
  music: 'music',
  dialogue: 'dialogue',
  spriteAnim: 'spriteAnim',
  face: 'face',
  spriteEffect: 'spriteEffect',
};

/**
 * The scene tab's id — a fixed sentinel, unlike the library tabs' random ids. Deliberately NOT the open
 * scene's id: the tab is a stable slot different scene assets pass through, and only its title follows
 * the open scene's name.
 */
export const SCENE_TAB_ID = 'main';

/** What each tab kind edits, for save progress detail and the Save button's tooltip. */
export const KIND_LABEL: Record<TabKind, string> = {
  scene: 'Scene',
  template: 'Template',
  material: 'Material',
  terrainMaterial: 'Landscape material',
  stateMachine: 'Animator',
  animation: 'Clips',
  animationField: 'Blend space',
  motionDatabase: 'Motion database',
  model: 'Model',
  script: 'Script',
  tileset: 'Tileset',
  aiBrain: 'AI Brain',
  rig: 'Skeleton',
  texture: 'Texture',
  soundSample: 'Sound',
  particleSystem: 'Particle System',
  sequence: 'Sequence',
  surface: 'Surface',
  music: 'Music',
  dialogue: 'Dialogue',
  spriteAnim: 'Sprite animation',
  face: 'Face',
  spriteEffect: 'Sprite Effect',
};

// Reactive per-mesh-tab edit state (the tab's Scene itself lives in tabRuntimeRef). levelIds[i] is the
// node id of LOD level i's root inside the tab scene; distances[i] is the camera distance where level i
// takes over (distances[0] is always 0).
export type ModelEditSession = {
  /** Root node id per level in the edit scene. Index 0 is the mesh itself; 1..n are previews of the
   *  referenced LOD assets, shown so the user can compare them but not authored here. */
  levelIds: string[];
  /** The LOD definition behind each extra level, aligned to `levelIds[i + 1]`. Normally a `modelId`
   *  reference; a legacy embedded level is carried through unchanged so saving cannot drop it. */
  lodRefs: ModelLodDef[];
  distances: number[];
  cullDistance: number;
  activeLevel: number;
  /** Any level contains a skinned model — LOD/cull authoring is disabled (static-only v1). */
  skinned: boolean;
};

/** Runs a model-tab edit as ONE undo step of the tab's history (HistoryContext.transaction). */
export type PartRecorder = (label: string, run: () => Promise<void>) => Promise<void>;

/** How the model tab saves parts as new models (saveModelParts). */
export type SaveModelPartsOptions = {
  /** The new model's name (one model of every part); absent: named after the parts. */
  name?: string;
  /** One model per part, each named after its part. */
  perPart?: boolean;
  /** Also take the parts out of the open model. */
  extract?: boolean;
  /** Open the (first) new model in a tab of its own. */
  open?: boolean;
  /** Records the extract as one undo step. */
  record?: PartRecorder;
};
export interface EditorTab {
  id: string;
  kind: TabKind;
  title: string;
  templateId?: string | null; // template tabs: source template id, null = unsaved new template
  /** Template tabs: Scene or UI mode (`editorModeOf`), chosen when it opens and kept with the tab. */
  templateMode?: TemplateMode;
  /** Rig tabs: the workspace's Overview or its Skeleton part (`editorModeOf`); absent is the Skeleton part. */
  rigView?: RigView;
  materialId?: string | null; // material tabs: source material asset id, null = unsaved new material
  terrainMaterialId?: string | null; // terrain-material tabs: source terrain-material asset id
  stateMachineSourceId?: string | null; // state-machine tabs: id of the original skinned node in the main scene
  controllerId?: string | null; // state-machine tabs opened on a controller ASSET (no source node)
  animationId?: string | null; // clip tabs: the edited `.anim` asset id
  modelId?: string | null; // mesh tabs: the previewed mesh asset id
  scriptId?: string | null; // script tabs: the edited script asset id
  /**
   * Script tabs: the tab the script was opened from, whose tree the Scene panel beside the editor shows — a
   * template tab, or the scene tab. A closed or missing one is the scene tab (scriptHost.ts).
   */
  scriptHostTabId?: string | null;
  animationFieldId?: string | null; // animation-field tabs: the edited field asset id
  motionDatabaseId?: string | null; // motion-database tabs: the edited database asset id
  tilesetId?: string | null; // tileset tabs: the edited tileset asset id
  aiBrainId?: string | null; // aiBrain tabs: the edited AI brain asset id
  rigId?: string | null;     // rig tabs: the edited rig asset id
  textureId?: string | null; // texture tabs: the edited texture asset id (also its TextureManager id)
  soundId?: string | null; // sound tabs: the edited sample asset id (also its AudioManager id)
  particleSystemId?: string | null; // particle tabs: the edited `.vfx` asset id
  /**
   * Sequencer tabs: the edited `.sequence` asset id. The tab has no session scene: it shows the open scene.
   * `sequenceContextNodeId` is the Sequence node it was opened from, whose bindings its preview borrows.
   */
  sequenceId?: string | null;
  sequenceContextNodeId?: string | null;
  /** Surface tabs: the edited `.surface` asset id. */
  surfaceId?: string | null;
  /** Music tabs: the edited `.music` asset id. */
  musicId?: string | null;
  /** Dialogue tabs: the edited `.dialogue` asset id. */
  dialogueId?: string | null;
  /** Sprite effect tabs: the edited `.spritefx` asset id. */
  spriteEffectId?: string | null;
  /** Sprite animation tabs: the edited `.spriteanim` asset id. */
  spriteAnimId?: string | null;
  /** Face tabs: the edited `.face` asset id. */
  faceId?: string | null;
  /**
   * Animator tabs: the skeleton whose Character Animation workspace this tab belongs to. Stamped when the
   * tab opens, since a character's machine reaches its skeleton only through a live node. Clip tabs carry it
   * when a workspace opened them (the skeleton they preview on, while it still links the clip). The other
   * animation tab kinds derive theirs from the library (see utils/animationWorkspace.ts).
   */
  workspaceRigId?: string | null;
}
/**
 * Which landscape the landscape-mode tools act on. Every brush setting lives in the landscape brush store
 * (features/landscape/landscapeBrushStore.ts), which persists them; this ref only names the target.
 */
export type TerrainBrushState = {
  /** Id of the landscape node being edited, or null for the scene's first. */
  activeLandscapeId: string | null;
};

