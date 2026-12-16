import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { IDockviewPanelProps, IDockviewPanelHeaderProps } from 'dockview-react';
import { ModelNode } from 'cleo';
import EngineViewport from '../EngineViewport';
import UIEditorLayer from '../gameUi/UIEditorLayer';
import VirtualControlsLayer from '../gameUi/VirtualControlsLayer';
import StateGraph from '../animation/StateGraph';
import ShaderGraphPanel from '../shaderGraph/ShaderGraphPanel';
import OverviewPanel from '../characterAnimation/OverviewPanel';
import AiBrainTabView from '../ai/AiBrainTabView';
import AiBrainInspector from '../ai/AiBrainInspector';
import RigInspector from '../rig/RigInspector';
import RagdollPanel from '../rig/RagdollPanel';
import ReactionsPanel from '../rig/reactions/ReactionsPanel';
import FootPlacementPanel from '../rig/FootPlacementPanel';
import BoneMasksPanel from '../rig/BoneMasksPanel';
import ClipInspector from '../clip/ClipInspector';
import ClipTimeline from '../clip/ClipTimeline';
import ParticleStackPanel from '../particles/ParticleStackPanel';
import SpriteEffectPanel from '../spriteEffects/SpriteEffectPanel';
import MotionDatabasePanel from '../motionDatabase/MotionDatabasePanel';
import MotionDatabaseTimeline from '../motionDatabase/MotionDatabaseTimeline';
import ParticleTransportPanel from '../particles/ParticleTransportPanel';
import SequencerPanel from '../sequencer/SequencerPanel';
import SequenceProperties from '../sequencer/SequenceProperties';
import { KEYING_ROOT_ATTR } from '../sequencer/SequenceEditorContext';
import LoadingScreen from '../../components/LoadingScreen';
import SceneInspector from '../sceneInspector/SceneInspector';
import AddNew from '../sceneInspector/AddNew';
import SkeletonTree from '../animation/SkeletonTree';
import { VariablesPanel as AnimVariables, StateMachinePanel as AnimStateMachine } from '../animation/StateMachineEditor';
import ClipLibrary from '../animation/ClipLibrary';
import TerrainMaterialInspector from '../terrainMaterials/TerrainMaterialInspector';
import ModelInspector from '../models/ModelInspector';
import ModelPartsTree from '../models/ModelPartsTree';
import ModelSelectionInspector from '../models/ModelSelectionInspector';
import PropertyEditor from '../nodeInspector/propertyEditors/PropertyEditor';
import MaterialTabEditor from '../materials/MaterialTabEditor';
import ScriptEditor from '../nodeInspector/scriptEditor/ScriptEditor';
import ScriptTabView from '../nodeInspector/scriptEditor/ScriptTabView';
import AnimationFieldPanel from '../animationField/AnimationFieldPanel';
import FieldGraph from '../animationField/FieldGraph';
import AnimationFieldPlayer from '../animationField/AnimationFieldPlayer';
import TilesetTabView from '../tileset/TilesetTabView';
import TextureTabView from '../texture/TextureTabView';
import TextureSettingsPanel from '../texture/TextureSettingsPanel';
import SoundTabView from '../sound/SoundTabView';
import SoundProperties from '../sound/SoundProperties';
import SurfaceTabView from '../surfaces/SurfaceTabView';
import SurfaceProperties from '../surfaces/SurfaceProperties';
import MusicTabView from '../music/MusicTabView';
import MusicProperties from '../music/MusicProperties';
import MusicTransitions from '../music/MusicTransitions';
import DialogueTabView from '../dialogue/DialogueTabView';
import DialogueProperties from '../dialogue/DialogueProperties';
import CaptionsLayer from '../dialogue/CaptionsLayer';
import SpriteAnimTabView from '../spriteAnimation/SpriteAnimTabView';
import SpriteAnimInspector from '../spriteAnimation/SpriteAnimInspector';
import FaceTabView from '../faces/FaceTabView';
import TilesetInspector from '../tileset/TilesetInspector';
import TilemapToolsPanel from '../tilemap/TilemapToolsPanel';
import TilemapLayersPanel from '../tilemap/TilemapLayersPanel';
import LandscapeToolsPanel from '../landscape/LandscapeToolsPanel';
import LandscapeLayersPanel from '../landscape/LandscapeLayersPanel';
import TemplateInstanceNotice from '../nodeInspector/TemplateInstanceNotice';
import NotShippedNotice from '../projectFeatures/NotShippedNotice';
import ExperimentalNotice from '../projectFeatures/ExperimentalNotice';
import TemplateVariantNotice from '../nodeInspector/TemplateVariantNotice';
import { useSelectedNode } from '../nodeInspector/useSelectedNode';
import ConsolePanel from '@cleo/app-kit/feedback/ConsolePanel';
import { ScriptSourceLinksProvider } from '../logger/ScriptSourceLinks';
import DebuggerPanel from '../scriptDebugger/DebuggerPanel';
import SavesPanel from '../saves/SavesPanel';
import MixerPanel from '../mixer/MixerPanel';
import EngineOptionsPanel from '../options/EngineOptionsPanel';
import EditorOptionsPanel from '../options/EditorOptionsPanel';
import ProjectOptionsPanel, { INPUT_PAGE_ID } from '../options/ProjectOptionsPanel';
import { useOptionPageShown } from '@cleo/app-kit/ui/OptionsShell';
import AssetsExplorer from '../assets/AssetsExplorer';
import { useCleoEngine, MODE_RENDERS_VIEWPORT } from '../EngineContext';
import { PLAY_SURFACE_ATTR } from '../playFullscreenTarget';
import { TextInput, cn, labelClass } from '@cleo/app-kit/ui';
import { DocHover } from '@cleo/app-kit/ui/DocTooltip';
import { DocScope, useDocEntry } from '@cleo/app-kit/docs/DocScope';
import { useDocTargetRef } from '@cleo/app-kit/docs/docTargets';
import { PANEL_TAB_DOC_PAGE, PANEL_TAB_DOC_SECTION, panelDocPage } from './panelTitles';
import { parseAddonPanelId, type AddonPanelParams } from './addonPanels';
import { AddonLogo } from '../addons/AddonLogo';
import ProvenanceSection from '../assetSources/ProvenanceSection';
import { useAddonPanel, useAgents } from '../addons/AddonHost';
import { agentDock, effectiveProvider } from '../agentChat/agentDock';
import { addonById, BUILT_IN_ADDONS } from '../addons/registry';
import LiveNodeInspector from '../nodeInspector/LiveNodeInspector';
import { useLiveGame } from '../playWindow/liveGame';
import { useWindowPlay } from '../playWindow/windowPlay';

// The wrapper must stay `relative` so UIOverlay/StateGraph/LoadingScreen (absolute inset-0) and the
// data-cleo-overlay HUD anchor to the viewport, not the dock. Its group is locked and headerless. It is also what
// Play's fullscreen takes (PLAY_SURFACE_ATTR): the canvas and the UI painted over it go fullscreen together.
function ViewportPanel(_: IDockviewPanelProps) {
  const { editorMode, inputMap, isPlayMode } = useCleoEngine();
  const previewTouch = useOptionPageShown(INPUT_PAGE_ID) && editorMode === 'options';
  return (
    <div className="relative h-full w-full overflow-hidden" {...{ [PLAY_SURFACE_ATTR]: '' }}>
      <EngineViewport />
      {/* On-screen touch controls. Drawn while playing (where they are live) and while authoring them
          in Options > Project > Input (where `alwaysShow` previews them on a desktop, which has no touch screen to
          reveal them otherwise). Draws only — the engine reads the touches off the canvas itself. */}
      {(isPlayMode || previewTouch) && (
        <VirtualControlsLayer controls={inputMap.virtualControls} alwaysShow={previewTouch} />
      )}
      {/* UI: real scene nodes, laid out by the engine and painted as DOM over the canvas. Gated on
          the same predicate as the viewport chrome — a UI node carrying a z-index would otherwise paint
          over the full-panel editors below, which cover the canvas completely. */}
      {MODE_RENDERS_VIEWPORT[editorMode] && <UIEditorLayer />}
      {/* AI Brain mode: the brain's graph (or its fuzzy model) fills the main area, like the script
          and tileset editors. Which graph is the asset's own kind, not a mode. */}
      <AiBrainTabView />
      {/* Script mode: the dedicated code editor fills the main area (no 3D preview) */}
      {editorMode === 'script' && <ScriptTabView />}
      {/* Tileset mode: the atlas + slicing grid fills the main area (also no 3D preview) */}
      {editorMode === 'tileset' && <TilesetTabView />}
      {/* Texture mode: the image, drawn the way its sampling settings say it is read. No 3D preview. */}
      {editorMode === 'texture' && <TextureTabView />}
      {/* Sound mode: the waveform, transport and loop region fill the main area. No 3D preview. */}
      {editorMode === 'soundSample' && <SoundTabView />}
      {editorMode === 'surface' && <SurfaceTabView />}
      {editorMode === 'music' && <MusicTabView />}
      {editorMode === 'dialogue' && <DialogueTabView />}
      {editorMode === 'spriteAnim' && <SpriteAnimTabView />}
      {/* The application's captions, while it plays. */}
      {isPlayMode && <CaptionsLayer />}
      {/* Loading splash covers only the viewport; the rest of Studio stays visible */}
      {/* Loads that cover only the viewport (opening a scene). The startup splash is full-window, in app.tsx. */}
      <LoadingScreen variant='overlay' />
    </div>
  );
}

// Vertical scroll, no horizontal overflow. `scroll={false}` is for a panel that scrolls its own content:
// the virtualized trees need a bounded height, and an outer scroller adds a second idle scrollbar.
function SidePanel({ children, scroll = true }: { children: React.ReactNode; scroll?: boolean }) {
  return (
    <div className={`flex flex-col h-full w-full overflow-x-hidden select-none ${scroll ? 'overflow-y-auto' : 'overflow-y-hidden'}`}>
      {children}
    </div>
  );
}

// The Scene panel doubles as the Animation editor's skeleton tree (DockLayout retitles the tab).
function ScenePanel(_: IDockviewPanelProps) {
  const { editorMode } = useCleoEngine();
  // A rig tab is authored the same way an animation tab is: the Scene panel becomes the bone tree.
  const skeleton = editorMode === 'stateMachine' || editorMode === 'rig' || editorMode === 'animation';
  // In Sequencer mode the tree is a keying root too: its visibility eye keys the node's visibility.
  if (editorMode === 'sequence')
    return <SidePanel scroll={false}><div {...{ [KEYING_ROOT_ATTR]: '' }} className='flex h-full min-h-0 flex-col'><SceneInspector /></div></SidePanel>;
  // A model tab lists its model's parts: meshes and material sub-meshes (DockLayout retitles the tab Parts).
  if (editorMode === 'model') return <SidePanel scroll={false}><ModelPartsTree /></SidePanel>;
  return <SidePanel scroll={false}>{skeleton ? <SkeletonTree /> : <SceneInspector />}</SidePanel>;
}

// The two Add palettes: the same `AddNew` over the same catalog and drop handlers, with `scope` picking which half
// of the categories each shows. Each scrolls its own list, so its category rail and search field stay put.
function SceneAddPanel(_: IDockviewPanelProps) {
  return <SidePanel scroll={false}><AddNew scope='scene' /></SidePanel>;
}
function UIAddPanel(_: IDockviewPanelProps) {
  return <SidePanel scroll={false}><AddNew scope='ui' /></SidePanel>;
}

// Material editor mode: the panel focuses on the preview sphere's material only (name + controls).
function MaterialPanel() {
  const { editingMaterialName, setActiveMaterialName, eventEmitter, materials, activeTab } = useCleoEngine();
  const { node } = useSelectedNode();
  // Where the material was downloaded from, when an asset source brought it.
  const provenance = activeTab.materialId ? materials.find(m => m.id === activeTab.materialId)?.provenance : undefined;
  return (
    <div className='flex flex-col text-fg bg-surface-raised w-full h-full overflow-y-auto'>
      <div className='p-2 border-b border-border'>
        <label className={cn(labelClass, 'block mb-1')}>Material name</label>
        <TextInput
          value={editingMaterialName ?? ''}
          onChange={(v) => setActiveMaterialName(v)} />
      </div>
      {provenance && <div className='p-2 border-b border-border'><ProvenanceSection provenance={provenance} className='mb-0' /></div>}
      {/* A parent material with its locks, or an instance measured against its parent (materials/MaterialTabEditor). */}
      {node && node.nodeType === 'model' && <MaterialTabEditor sphere={node as ModelNode} />}
    </div>
  );
}

// The Properties panel hosts the mode-specific inspectors too, so DockLayout retitles its tab per mode.
// Animation is the exception: it has its own three panels and hides Properties entirely.
function PropertiesPanel(_: IDockviewPanelProps) {
  const { editorMode, editingTemplate, editingTerrainMaterialNode } = useCleoEngine();
  const { node, readOnly, simulating } = useSelectedNode();
  // A node picked in the Scene panel's Application tree (Play in window): that node, in the running application.
  const live = useLiveGame();
  const windowPlaying = useWindowPlay().active;

  // Terrain-material mode edits the dedicated unrendered edit node; the visible preview node carries
  // the composite terrain material.
  if (editorMode === 'terrainMaterial') return <SidePanel><TerrainMaterialInspector node={editingTerrainMaterialNode} /></SidePanel>;
  if (editorMode === 'material') return <SidePanel><MaterialPanel /></SidePanel>;
  if (editorMode === 'tileset') return <SidePanel><TilesetInspector /></SidePanel>;
  if (editorMode === 'texture') return <SidePanel><TextureSettingsPanel /></SidePanel>;
  if (editorMode === 'soundSample') return <SidePanel><SoundProperties /></SidePanel>;
  if (editorMode === 'aiBrain') return <SidePanel><AiBrainInspector /></SidePanel>;
  if (editorMode === 'surface') return <SidePanel><SurfaceProperties /></SidePanel>;
  if (editorMode === 'face') return <SidePanel><FaceTabView /></SidePanel>;
  if (editorMode === 'music') return <SidePanel><MusicProperties /></SidePanel>;
  if (editorMode === 'dialogue') return <SidePanel><DialogueProperties /></SidePanel>;
  if (editorMode === 'spriteAnim') return <SidePanel><SpriteAnimInspector /></SidePanel>;
  if (editorMode === 'rig') return <SidePanel><RigInspector /></SidePanel>;
  // The particle tab's Properties is the effect itself — its emitters and module stacks — never the
  // editor-owned preview node, which carries nothing the author should edit.
  if (editorMode === 'particleSystem') return <SidePanel><ParticleStackPanel /></SidePanel>;
  // A sprite effect tab's Properties is the effect, never its editor-owned preview node.
  if (editorMode === 'spriteEffect') return <SidePanel><SpriteEffectPanel /></SidePanel>;
  // A motion database tab's Properties is the database (and its Drive test), never its preview character.
  if (editorMode === 'motionDatabase') return <SidePanel><MotionDatabasePanel /></SidePanel>;
  // Sequencer mode: the node inspector over the open scene, every change a key (see SequenceProperties).
  if (editorMode === 'sequence') return <SidePanel><SequenceProperties node={node} /></SidePanel>;
  // Model mode keeps the model's own controls (name, LOD levels, cull) above what is selected in it: the model or a
  // mesh of it, in the node inspector, or a sub-mesh's card (models/ModelSelectionInspector).
  if (editorMode === 'model') return (
    <SidePanel>
      <ModelInspector />
      {/* A LOD level other than 0 is an editor-owned PREVIEW of another asset (only level 0 is saved), so
          it is shown read-only: an edit to it would mark the tab unsaved and then be thrown away. */}
      {node && <ModelSelectionInspector node={node} readOnly={readOnly || node.isEditorOwned} />}
    </SidePanel>
  );

  if (live.viewing && live.selectedId && windowPlaying) return <SidePanel><LiveNodeInspector /></SidePanel>;

  return (
    <SidePanel>
      {simulating ? <SimulationNotice /> : readOnly && <TemplateInstanceNotice revert />}
      {editingTemplate && <TemplateVariantNotice />}
      <NotShippedNotice node={node} />
      <ExperimentalNotice node={node} />
      {/* An editor-owned node (a preview tab's holder) is not the user's content: shown, never edited. */}
      {node && <PropertyEditor node={node} readOnly={readOnly || node.isEditorOwned} />}
    </SidePanel>
  );
}

// The music tab's moves between sections, the tab beside Music (Properties): shown in music mode only.
function MusicTransitionsPanel(_: IDockviewPanelProps) {
  return <SidePanel><MusicTransitions /></SidePanel>;
}

function ScriptsPanel(_: IDockviewPanelProps) {
  return <SidePanel><ScriptEditor /></SidePanel>;
}

/** Shown over an inspector while Simulating: the values are live, and nothing here outlives Stop. */
function SimulationNotice() {
  return (
    <div className='text-ui-sm text-highlight bg-highlight/15 px-2 py-1'>
      Simulating: this is the running scene. The Transform is live and editable; changes are discarded on Stop.
    </div>
  );
}

// The console owns its own scrolling (stick-to-bottom), so the wrapper must not add a second one. Rows
// with a script location link to it (a script error opens the script at its line).
function LoggerPanel(_: IDockviewPanelProps) {
  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <ScriptSourceLinksProvider>
        <ConsolePanel />
      </ScriptSourceLinksProvider>
    </div>
  );
}

// The script debugger (scriptDebugger/): an application playing in a window, stopped at a breakpoint.
function DebuggerDockPanel(_: IDockviewPanelProps) {
  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <DebuggerPanel />
    </div>
  );
}

// The project's mixer (features/mixer/): its buses as channel strips, with live meters.
function MixerDockPanel(_: IDockviewPanelProps) {
  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <MixerPanel />
    </div>
  );
}

// The project's Play saves (features/saves/): what SaveGame wrote while the application played here.
function SavesDockPanel(_: IDockviewPanelProps) {
  return (
    <div className="flex flex-col h-full w-full overflow-hidden">
      <SavesPanel />
    </div>
  );
}

/**
 * Is this panel the SELECTED tab of its group?
 *
 * Read off the group's `activePanel`, exactly as DockLayout's `activeBottomTab` does and for the same
 * reason. Neither flag on the panel api answers this question on its own: `api.isActive` is
 * `group.isActive && selected`, so it goes false the moment the user clicks the viewport — a panel that is
 * plainly still on screen — and `api.isVisible` does not track tab selection for a `renderer: 'always'`
 * panel. The two events are used only as triggers; the answer is recomputed from the group either way,
 * which also covers the case where the selection changes inside a group that is not focused (only the
 * visibility event fires then).
 */
function useIsSelectedTab(api: IDockviewPanelProps['api']): boolean {
  const read = () => api.group?.activePanel?.id === api.id;
  const [selected, setSelected] = useState(read);
  useEffect(() => {
    const sync = () => setSelected(api.group?.activePanel?.id === api.id);
    sync();
    const subscriptions = [api.onDidActiveChange(sync), api.onDidVisibilityChange(sync)];
    return () => subscriptions.forEach(s => s.dispose());
  }, [api]);
  return selected;
}

/**
 * The asset explorer.
 *
 * Selection is threaded in because this panel renders something OUTSIDE its own box: the reference
 * graph's full-screen modal. Both bottom panels are `renderer: 'always'` (see assertRenderers), so picking
 * the Logger tab does not unmount this one, and a `fixed` overlay it owns would go on covering Studio.
 */
function AssetsPanel(props: IDockviewPanelProps) {
  const active = useIsSelectedTab(props.api);
  return (
    <div className="flex flex-col h-full w-full text-fg bg-surface-raised overflow-hidden">
      <AssetsExplorer active={active} />
    </div>
  );
}

// The animation editor's three panels. They share one StateMachineProvider session wrapping the whole
// dock (Editor.tsx), so each can be dragged anywhere. Each fills and scrolls itself, so no SidePanel.
/** Every clip the skeleton owns: the left rail of the Clips, Animator and Blend Space parts. */
function AnimClipsPanel(_: IDockviewPanelProps) { return <ClipLibrary />; }
// The Animation Field editor's settings sidebar, inside the same dock-wide provider (Editor.tsx).
function AnimFieldPanel(_: IDockviewPanelProps) { return <AnimationFieldPanel />; }
// That editor's work surface, docked in the bottom strip beside Logger and Assets rather than floating
// over the viewport: the blend-space plot with its transport under it. Both read the same provider, so
// this panel can be dragged anywhere without re-plumbing.
/** The Clip Player's inspector: the clip list, the preview character and root motion. */
function ClipInspectorPanel(_: IDockviewPanelProps) {
  return <SidePanel><ClipInspector /></SidePanel>;
}

/**
 * The Clip Player's transport and Events track. `renderer: 'always'` in the dock — its rAF loop is what
 * poses the preview character, so unmounting it when another bottom tab is selected would freeze the model
 * mid-clip.
 */
function ClipTimelinePanel(_: IDockviewPanelProps) {
  const { editorMode } = useCleoEngine();
  // A motion database tab shows its own timeline here: the entry it plays, and the stretches the search uses.
  return <div className="flex flex-col h-full w-full overflow-hidden bg-surface-raised">
    {editorMode === 'motionDatabase' ? <DocScope page='studio/motion-matching'><MotionDatabaseTimeline /></DocScope> : <ClipTimeline />}
  </div>;
}

/**
 * The Sequencer: the timeline of the selected Sequence node. `renderer: 'always'` in the dock, so a preview it
 * is playing keeps going behind another bottom tab; `active` idles its keyboard while another tab is up.
 */
function SequencerDockPanel(props: IDockviewPanelProps) {
  const active = useIsSelectedTab(props.api);
  return <div className="flex flex-col h-full w-full overflow-hidden bg-surface-raised"><SequencerPanel active={active} /></div>;
}

/** The particle editor's transport: play / pause / restart over the preview, in the bottom strip. */
function ParticleTransportDockPanel(_: IDockviewPanelProps) {
  return <div className="flex flex-col h-full w-full overflow-hidden bg-surface-raised"><ParticleTransportPanel /></div>;
}

function AnimFieldPlotPanel(_: IDockviewPanelProps) {
  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-surface-raised">
      <div className="flex-1 min-h-0"><FieldGraph /></div>
      <AnimationFieldPlayer />
    </div>
  );
}
function AnimVariablesPanel(_: IDockviewPanelProps) { return <AnimVariables />; }
/**
 * The Animator's graph, a dock panel of its own beside the viewport, so the character plays while the graph is edited
 * (the transport's Test runs the graph on it). MachineGraph fills its parent, which must be `relative`.
 */
/** The Character Animation workspace's Overview: what the character has, what it needs, and the way into each part. */
function AnimOverviewPanel(_: IDockviewPanelProps) { return <SidePanel><OverviewPanel /></SidePanel>; }
function AnimGraphPanel(_: IDockviewPanelProps) { return <div className='relative h-full w-full overflow-hidden'><StateGraph /></div>; }
// Material mode's node view of a custom shader, beside the code in Properties (shaderGraph/).
function ShaderGraphDockPanel(_: IDockviewPanelProps) { return <ShaderGraphPanel />; }
function AnimStateMachinePanel(_: IDockviewPanelProps) { return <AnimStateMachine />; }
// Tilemap mode's two panels, Landscape's arrangement: the tools (the palette filling what is left of the height, and the
// panel scrolling once that is too little) and the layer stack. Shown only in tilemap mode — see hiddenPanelIds.
function TilemapToolsDockPanel(_: IDockviewPanelProps) { return <SidePanel><TilemapToolsPanel /></SidePanel>; }
function TilemapLayersDockPanel(_: IDockviewPanelProps) { return <SidePanel><TilemapLayersPanel /></SidePanel>; }
// Landscape mode's two panels. The viewport keeps a slim toolbar for the essentials.
function LandscapeToolsDockPanel(_: IDockviewPanelProps) { return <SidePanel><LandscapeToolsPanel /></SidePanel>; }
function LandscapeLayersDockPanel(_: IDockviewPanelProps) { return <SidePanel><LandscapeLayersPanel /></SidePanel>; }
// Rig mode's tabs beside Properties (titled Skeleton). Ragdoll and Bone Masks read the dock-wide RigProvider
// session, and the ragdoll's viewport overlay listens for its events, so neither needs the inspector it used to
// sit in; Foot Placement writes the skeleton through commitIkRig, as it did under the bone tree.
function RigFootPlacementPanel(_: IDockviewPanelProps) { return <SidePanel><FootPlacementPanel /></SidePanel>; }
function RigRagdollPanel(_: IDockviewPanelProps) { return <SidePanel><div className='p-2'><RagdollPanel /></div></SidePanel>; }
function RigReactionsPanel(_: IDockviewPanelProps) { return <SidePanel><div className='p-2'><ReactionsPanel /></div></SidePanel>; }
function RigBoneMasksPanel(_: IDockviewPanelProps) { return <SidePanel><div className='p-2'><BoneMasksPanel /></div></SidePanel>; }
// The three Options-mode panels. Each docks its sections inside it (app-kit layout/OptionsDock.tsx), which scroll on
// their own, so none takes a SidePanel.
function OptionsDockFrame({ children }: { children: ReactNode }) {
  return <div className="flex flex-col h-full w-full bg-surface-raised overflow-hidden">{children}</div>;
}
// Each panel tells its sections whether it is on screen: a dock tab behind another stays mounted, so the Performance
// section would otherwise keep sampling and profiling every frame for nobody, and the Input section's touch-control
// preview would stay up behind the Engine tab.
function EngineOptionsDockPanel(props: IDockviewPanelProps) {
  const active = useIsSelectedTab(props.api);
  return <OptionsDockFrame><EngineOptionsPanel active={active} /></OptionsDockFrame>;
}
function EditorOptionsDockPanel(props: IDockviewPanelProps) {
  const active = useIsSelectedTab(props.api);
  return <OptionsDockFrame><EditorOptionsPanel active={active} /></OptionsDockFrame>;
}
function ProjectOptionsDockPanel(props: IDockviewPanelProps) {
  const active = useIsSelectedTab(props.api);
  return <OptionsDockFrame><ProjectOptionsPanel active={active} /></OptionsDockFrame>;
}

/**
 * An addon's dock panel (AddonManifest.panels, layout/addonPanels.ts): whatever the running addon renders for it,
 * or a placeholder while the addon loads. One component for every addon, told which one by its params, so a stored
 * layout never names a component that does not exist.
 */
function AddonDockPanel(props: IDockviewPanelProps<AddonPanelParams>) {
  const { addonId, panelId } = props.params ?? ({} as Partial<AddonPanelParams>);
  const active = useIsSelectedTab(props.api);
  const Component = useAddonPanel(addonId, panelId);
  const addon = addonId ? addonById(addonId) : undefined;
  const spec = addon?.panels?.find(p => p.id === panelId);
  return (
    <DocScope page={spec?.docPage ?? 'studio/addons'}>
      <div className="flex flex-col h-full w-full min-h-0 text-fg bg-surface-raised overflow-hidden">
        {Component ? <Component active={active} />
          : <div className="m-auto text-ui-sm text-dim">{addon ? `Starting ${addon.name}…` : 'This addon is not available.'}</div>}
      </div>
    </DocScope>
  );
}

/**
 * The Agent window (agentChat/AgentPanel.tsx): the AI agents the agent addons bring, one shown at a time. The window
 * itself comes from those addons, so it and its terminals load only while one is on; until then, a placeholder.
 */
function AgentDockPanel() {
  const { providers, Panel } = useAgents();
  return (
    <div className="flex flex-col h-full w-full min-h-0 text-fg bg-surface overflow-hidden">
      {Panel ? <Panel providers={providers} /> : <div className="m-auto text-ui-sm text-dim">Starting the agents…</div>}
    </div>
  );
}

/** The addon whose agent the Agent window shows, for its tab's mark. */
function useShownAgentAddon() {
  const { providers } = useAgents();
  const dock = useSyncExternalStore(agentDock.subscribe, agentDock.getSnapshot);
  const shown = effectiveProvider(providers, dock.selected);
  return shown ? BUILT_IN_ADDONS.find(a => a.agent === shown) : undefined;
}

// Panels are movable but not closable, so the tab renders the title only; dockview's tab wrapper still
// owns drag behavior and colors. The title's card is that panel's row in the docs' "Every panel" table.
export function PanelTab(props: IDockviewPanelHeaderProps) {
  const title = props.api.title ?? '';
  const entry = useDocEntry(undefined, `${PANEL_TAB_DOC_PAGE}#${PANEL_TAB_DOC_SECTION}::${title}`);
  // The whole tab answers What's This? / F1, its padding included, not only the title text.
  const targetRef = useDocTargetRef<HTMLDivElement>(entry);
  // An addon's tab carries the mark of the service it is built on (Poly Haven, Sketchfab) before its title.
  const addonPanel = parseAddonPanelId(props.api.id);
  const agentAddon = useShownAgentAddon();
  // The Agent window's tab carries the mark of the agent it shows.
  const addon = addonPanel ? addonById(addonPanel.addonId) : props.api.id === 'agent' ? agentAddon : undefined;
  return (
    // data-dock-panel-id: a drag of an asset hovering the tab brings its panel up (DockLayout's useDragHoverActivatesTabs).
    <div ref={targetRef} data-dock-panel-id={props.api.id} className="flex items-center gap-1.5 h-full px-2 text-ui whitespace-nowrap select-none">
      <AddonLogo addon={addon} />
      <DocHover entry={entry}>{title}</DocHover>
    </div>
  );
}

// Every panel's content is scoped to the docs page that describes it in the current mode, so the titles
// inside it find their entries (see panelDocPage).
function scoped(id: string, Panel: (props: IDockviewPanelProps) => JSX.Element) {
  function DocScopedPanel(props: IDockviewPanelProps) {
    const { editorMode } = useCleoEngine();
    return <DocScope page={panelDocPage(id, editorMode)}><Panel {...props} /></DocScope>;
  }
  DocScopedPanel.displayName = `DocScoped(${id})`;
  return DocScopedPanel;
}

const panelComponents = {
  viewport: ViewportPanel,
  scene: ScenePanel,
  sceneAdd: SceneAddPanel,
  uiAdd: UIAddPanel,
  properties: PropertiesPanel,
  scripts: ScriptsPanel,
  logger: LoggerPanel,
  assets: AssetsPanel,
  debugger: DebuggerDockPanel,
  saves: SavesDockPanel,
  mixer: MixerDockPanel,
  animClips: AnimClipsPanel,
  animVariables: AnimVariablesPanel,
  animStateMachine: AnimStateMachinePanel,
  animGraph: AnimGraphPanel,
  animOverview: AnimOverviewPanel,
  animField: AnimFieldPanel,
  animFieldPlot: AnimFieldPlotPanel,
  clipInspector: ClipInspectorPanel,
  clipTimeline: ClipTimelinePanel,
  particleTransport: ParticleTransportDockPanel,
  sequencer: SequencerDockPanel,
  tilemapTools: TilemapToolsDockPanel,
  tilemapLayers: TilemapLayersDockPanel,
  landscapeTools: LandscapeToolsDockPanel,
  landscapeLayers: LandscapeLayersDockPanel,
  rigFootPlacement: RigFootPlacementPanel,
  rigRagdoll: RigRagdollPanel,
  rigReactions: RigReactionsPanel,
  rigBoneMasks: RigBoneMasksPanel,
  musicTransitions: MusicTransitionsPanel,
  shaderGraph: ShaderGraphDockPanel,
  optionsEngine: EngineOptionsDockPanel,
  optionsEditor: EditorOptionsDockPanel,
  optionsProject: ProjectOptionsDockPanel,
  addonPanel: AddonDockPanel,
  agent: AgentDockPanel,
};

export const dockComponents = Object.fromEntries(
  Object.entries(panelComponents).map(([id, Panel]) => [id, scoped(id, Panel)]),
) as unknown as typeof panelComponents;
