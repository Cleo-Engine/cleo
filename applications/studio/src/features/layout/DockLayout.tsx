import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  DockviewApi,
  DockviewReact,
  DockviewReadyEvent,
  SerializedDockview,
} from 'dockview-react';
import { dockComponents, PanelTab } from './panels';
import { PANEL_TITLES, panelTitle } from './panelTitles';
import { EditorMode, useCleoEngine } from '../EngineContext';
import { CustomMaterial, type ModelNode } from 'cleo';
import { useSelectedNode } from '../nodeInspector/useSelectedNode';
import { LS_KEYS, lsKey } from '../../utils/lsScope';
import { cleoDockTheme as cleoTheme, lockAnchorPanel } from '@cleo/app-kit/layout/DockShell';
import { attachDockMotion } from '@cleo/app-kit/layout/dockMotion';
import { DockGuides } from '@cleo/app-kit/layout/DockGuides';
import { addPanelAtRootEdge } from '@cleo/app-kit/layout/dockGuidesModel';
import { resetOptionsDocks } from '@cleo/app-kit/layout/OptionsDock';
import { setOptionsPage } from '@cleo/app-kit/ui/OptionsShell';
import { useEditorPrefs } from '../options/editorPrefs';
import { scriptDebugger } from '../scriptDebugger/debugSession';
import { useWindowPlay } from '../playWindow/windowPlay';
import { scheduleProjectWrite } from '../../utils/projectLifecycle';
import { activeAddons } from '../addons/dependencies';
import { addonById } from '../addons/registry';
import {
  ADDON_DOCK_ANCHOR, ADDON_PANEL_COMPONENT, addonPanelPlan, isAddonPanelId, parseAddonPanelId, wantedAddonPanels,
  type WantedAddonPanel,
} from './addonPanels';
import { moveSavesInLayouts } from './layoutMigrations';
import { agentDock } from '../agentChat/agentDock';

// Per-project. Both live keys resolve through lsScope, so deleting a project takes them with it.
const dockLayoutKey = () => lsKey(LS_KEYS.dockLayout);
// Pre-dockview layout blob ({ barsDimensions, bottomTab }); removed once on startup.
const OLD_LAYOUT_KEY = 'cleo_project_layout';
// Superseded layout keys, cleared on startup. Bump LAYOUT_VERSION whenever the panel set or the store's
// shape changes: a stored tree cannot gain a panel it has never heard of, and a stale panel id resolves
// to a component that no longer exists.
const OLD_DOCK_LAYOUT_KEYS = [
  'cleo_dock_layout_v1', 'cleo_dock_layout_v2', 'cleo_dock_layout_v3', 'cleo_dock_layout_v4',
  'cleo_dock_layout_v5', 'cleo_dock_layout_v6', 'cleo_dock_layout_v7', 'cleo_dock_layout_v8',
  'cleo_dock_layout_v9', 'cleo_dock_layout_v10', 'cleo_dock_layout_v14', 'cleo_dock_layout_v15',
  'cleo_dock_layout_v18',
];
// 13: the AI modes came and went; a tree stored at 12 still references panels that no longer exist,
// and one from 11 predates them. A stored tree cannot gain or lose a panel on its own, so every saved
// arrangement is discarded.
// 15: the rig mode arrived, and it reuses the Scene panel as a skeleton tree the way animation does — a
// tree stored at 14 has no arrangement for it.
// 16: the clip editor arrived with two panels of its own, and the old `animation` mode was renamed
// `stateMachine` — so a tree stored at 15 is keyed by a mode name that no longer exists AND has no
// arrangement for the new panels. Both halves make a stored layout unreadable rather than merely stale.
// 17: landscape mode gained its Tools and Layers panels; a tree stored at 16 has nowhere for them.
// 18: those two panels moved apart — Layers into a group of its own under the right rail, because
// painting needs the tool AND the layer it paints into on screen at the same time, and a tree stored at
// 17 has them tabbed behind Properties where the material slots could not be found.
// 19: the particle-system mode arrived with a transport panel of its own in the bottom strip; a tree
// stored at 18 has no `particleTransport` and no arrangement for the mode.
// 20: Renderer and Input modes folded into one Options mode with Engine / Editor / Project panels; a
// tree stored at 19 has the retired panels and no arrangement for the new ones.
// 21: the clip editor became the Clip Player, and its right-rail panel `clipTracks` (per-bone key tracks)
// became `clipInspector`; a tree stored at 20 names a panel that no longer exists.
// 22: the rig mode's Ragdoll and Bone Masks moved out of Properties into tabs of their own; a tree stored at
// 21 has nowhere for them.
// 23: Options mode opens at a quarter of the width (sizeOptionsRail). Nothing else changed, so a store
// at 22 is still read; only its Options tree is dropped, which rebuilds that one mode at the new size.
// 24: the Sequencer arrived in the bottom strip of the scene and template modes; a tree stored at 23 has
// nowhere for it.
// 25: the Physics tab went: a rigid body and a trigger are nodes (Collider, Trigger), edited in
// Properties, and a ragdoll is its model's. A tree stored at 24 names a panel that no longer exists.
// 26: the script Debugger arrived in the bottom strip beside Logger; a tree stored at 25 has nowhere for it.
// 27: the Saves panel (the project's Play saves) joined the bottom strip; a tree stored at 26 has nowhere for it.
// 28: foot placement left the bone tree for a Foot Placement tab of its own beside Skeleton in the rig mode; a
// tree stored at 27 has nowhere for it.
// 29: the rig mode gained a Reactions tab (how the skeleton reacts when hit, pushed or falling); a tree stored at
// 28 has nowhere for it.
// 30: the Mixer (the project's buses) joined the bottom strip; a tree stored at 29 has nowhere for it.
// 31: the Script mode keeps the Scene panel, whose nodes drag into the code. Nothing else changed, so a store
// at 30 is still read; only its Script tree is dropped (as 23 did for Options), rebuilding that one mode.
// 32: Tilemap mode took Landscape mode's arrangement: Tilemap Tools (the tools, with the palette in it) tabbed with
// Properties and Tilemap Layers in the group under it, where the Tiles and Layers tabs were. A tree stored at 31 names
// a panel that no longer exists, in every mode (each tree holds every panel the mode shows), so all are dropped.
// 33: Tilemap Layers became the tab next to Tilemap Tools rather than the group under it, so the palette has the
// rail's whole height. Nothing else changed, so a store at 32 is still read; only its Tilemap tree is dropped (as 23
// did for Options), rebuilding that one mode.
// 34: Landscape mode took Tilemap mode's arrangement (Landscape Layers the tab next to Landscape Tools; the toolbar
// over the view names the slot being painted), and Saves left the bottom strip for the tab after the Add palettes. A
// store at 32 or 33 is still read: its Landscape tree is dropped, and every other tree has its Saves tab moved
// (layoutMigrations.ts), so an arrangement the user made is kept.
// 35: Script mode opens with a narrower Scene panel (sizeScriptScene), so the code has the width. Nothing else
// changed, so a store at 32, 33 or 34 is still read; only its Script tree is dropped (as 23 did for Options),
// rebuilding that one mode at the new size.
// 36: the music tab's Transitions moved out of the Music card list into a tab of its own beside Music. Nothing else
// changed, so a store at 32 to 35 is still read; only its Music tree is dropped (as 23 did for Options), rebuilding that
// one mode with the new tab.
// 37: a model tab keeps the Scene panel, as its Parts tree (the model's meshes and material sub-meshes). Nothing else
// changed, so a store at 32 to 36 is still read; only its Model tree is dropped (as 23 did for Options), rebuilding that
// one mode with the panel.
// 38: the Character Animation workspace overhaul. The Animator's graph left the viewport for a panel of its own beside
// it (animGraph), the blend space's plot left the bottom strip for the same place, the clip library (animClips) moved
// to the left rail of the Clips, Animator and Blend Space parts with the Animator's Parameters above it, and the bone
// tree left every part but Skeleton. A store at 32 to 37 is still read; only its Animator, Clips and Blend Space trees
// are dropped (as 23 did for Options), rebuilding those modes. The Overview (animOverview) is a new mode: no tree yet.
// 39: Material mode's Shader Graph (shaderGraph), a custom shader's nodes, under the preview in the viewport's column.
// A store at 32 to 38 is still read; only its Material tree is dropped (as 23 did for Options), rebuilding that mode
// with the panel.
// 40: the Shader Graph moved beside the preview (preview, graph and Material 1 : 3 : 1, the bottom strip under the
// first two). A store at 32 to 39 is still read; only its Material tree is dropped again.
// 41: the motion database tab shows the Timeline (clipTimeline: the entry it plays and its stretches) in the bottom
// strip. A store at 32 to 40 is still read; only its Motion Database tree is dropped, rebuilding that mode with it.
// Addon dock tabs (layout/addonPanels.ts) do NOT move it: they are added and closed at runtime, the way the
// Debugger is (syncAddonPanels), and every one of them is the one `addonPanel` component, so a stored tree
// holding one still resolves whether or not its addon is on.
const LAYOUT_VERSION = 41;

/**
 * One saved arrangement per editor mode. There is deliberately no key for play: play is a restriction
 * applied on top of a mode, so nothing is saved while playing and Stop restores `layouts[mode]`.
 */
type LayoutStore = { version: typeof LAYOUT_VERSION; layouts: Partial<Record<EditorMode, SerializedDockview>> };

/**
 * Which of the stacked bottom panels the user last chose. Tracked outside the dockview layout blob so it
 * survives a restricted mode's discarded arrangement, the buildDefaultLayout fallback, and a reload.
 */
const bottomTabKey = () => lsKey(LS_KEYS.dockBottomTab);
const BOTTOM_PANELS = ['logger', 'assets', 'sequencer', 'debugger', 'mixer'] as const;
/** A bottom tab: one of Studio's, or an addon's dock tab (`addon:<addon>:<panel>`) wherever it sits. */
type BottomPanel = (typeof BOTTOM_PANELS)[number] | `addon:${string}`;

function isBottomPanel(id: string): id is BottomPanel {
  return (BOTTOM_PANELS as readonly string[]).includes(id) || isAddonPanelId(id);
}

function loadBottomTab(): BottomPanel {
  try {
    const v = localStorage.getItem(bottomTabKey());
    if (v && isBottomPanel(v)) return v;
  } catch { /* ignore */ }
  return 'logger';
}

/**
 * Which bottom tab is currently selected, or null when the mode hides them both. Must read the group's
 * `activePanel`, not `panel.api.isVisible`: both bottom panels are `renderer: 'always'`, so visibility
 * does not track tab selection for them.
 */
function activeBottomTab(dock: DockviewApi): BottomPanel | null {
  for (const id of BOTTOM_PANELS) {
    const selected = dock.getPanel(id)?.group?.activePanel?.id;
    if (selected && isBottomPanel(selected)) return selected;
  }
  return null;
}

/**
 * The Animator's panels: its Parameters on the left rail, its Properties (what the graph has selected) on the right,
 * and the graph itself beside the viewport, so the character plays while the graph is edited. Present in every
 * layout, shown only in that mode — see hiddenPanelIds.
 */
const STATE_MACHINE_PANELS = ['animVariables', 'animStateMachine', 'animGraph'] as const;

/**
 * The clip library (every clip the skeleton owns): the left rail of the Clips, Animator and Blend Space parts, in a
 * group of its own under the Animator's Parameters. A clip dragged from it onto the graph or the plot is placed there.
 */
const CLIP_LIBRARY_PANEL = 'animClips';
const CLIP_LIBRARY_MODES: readonly EditorMode[] = ['stateMachine', 'animation', 'animationField'];

/**
 * The Character Animation workspace's Overview (the rig tab's other view, `animOverview`): what the character has,
 * what it still needs, and the way into each part. The left rail, the character playing beside it.
 */
const ANIM_OVERVIEW_PANELS = ['animOverview'] as const;

/**
 * Clip Player panels: the clip inspector on the right rail, and the timeline (transport + Events track)
 * down in the bottom strip beside Logger and Assets. Same arrangement as ANIMATION_FIELD_PANELS, and for the
 * same reason — a timeline is a wide, short thing that wants the full width of the window.
 */
const CLIP_PANELS = ['clipInspector', 'clipTimeline'] as const;

/**
 * Animation-field panels: the settings sidebar on the right rail, and the blend-space plot beside the viewport (its
 * work surface, as the graph is the Animator's). Same visibility arrangement as STATE_MACHINE_PANELS.
 */
const ANIMATION_FIELD_PANELS = ['animField', 'animFieldPlot'] as const;

/**
 * Particle-editor panels: the preview transport, down in the bottom strip with Logger and Assets — a work
 * surface, like the clip timeline. Its emitter stack needs no panel of its own: it lives in Properties.
 */
const PARTICLE_PANELS = ['particleTransport'] as const;

/** Tilemap-mode panels: the tools (and the palette) and the layer stack, tabbed side by side. Shown only there. */
const TILEMAP_PANELS = ['tilemapTools', 'tilemapLayers'] as const;

/** Landscape-mode panels: the brush and its tools, and the layer stack, tabbed side by side. Shown only there. */
const LANDSCAPE_PANELS = ['landscapeTools', 'landscapeLayers'] as const;

/**
 * Rig-mode panels: the skeleton's foot placement, its ragdoll and its bone masks, tabbed beside Properties
 * (titled Skeleton) so each gets the whole rail instead of a stretch of one long inspector, while the bone tree
 * stays up on the left for the pick-a-bone gestures. Shown only in rig mode.
 */
const RIG_PANELS = ['rigFootPlacement', 'rigRagdoll', 'rigReactions', 'rigBoneMasks'] as const;

/** The Skeleton part's tab that edits each thing a FOCUS_RIG_ASSET asks for (an asset double-clicked, a setup row). */
const RIG_FOCUS_TAB: Record<string, string> = {
  boneMask: 'rigBoneMasks', boneMasks: 'rigBoneMasks', pose: 'properties', poses: 'properties', ragdoll: 'rigRagdoll',
  reactions: 'rigReactions', footPlacement: 'rigFootPlacement', sockets: 'properties', retarget: 'properties',
};

/**
 * Music-mode panels: the moves between sections (Transitions), the tab beside Music (Properties), so its rules keep the
 * rail's height while the music's cards are open. Shown only in music mode.
 */
const MUSIC_PANELS = ['musicTransitions'] as const;

/**
 * Material-mode panels: the Shader Graph, a custom material's shader as nodes, kept in step with its code in
 * Properties. A work surface, so it sits beside the preview, over the bottom strip. Shown only in material mode.
 */
const MATERIAL_PANELS = ['shaderGraph'] as const;

/** The two Add palettes, stacked as tabs above the Scene tree. Ordinary chrome, shown wherever the tree is. */
const ADD_PANELS = ['sceneAdd', 'uiAdd'] as const;

/**
 * The project's Play saves, the tab after the Add palettes: a mode with neither palette (an asset tab, a script, a
 * model) hides it too, so their group never stands alone with Saves in it.
 */
const SAVES_PANEL = 'saves';

/**
 * Options-mode panels: engine (renderer, performance, runtime), editor (preferences) and project (general,
 * input map). Shown only there, over the live viewport, with every other panel hidden.
 */
const OPTIONS_PANELS = ['optionsEngine', 'optionsEditor', 'optionsProject'] as const;

/**
 * The Sequencer: the timeline of the selected Sequence node, down in the bottom strip beside Logger and
 * Assets. It edits the AUTHORED scene, so it shows in scene and template modes and not while Simulating.
 */
const SEQUENCER_PANELS = ['sequencer'] as const;


const CHROME_PANELS = [
  'scene', 'properties', 'scripts', 'logger', 'assets', 'debugger', 'saves', 'mixer',
  ...STATE_MACHINE_PANELS, CLIP_LIBRARY_PANEL, ...ANIM_OVERVIEW_PANELS, ...ANIMATION_FIELD_PANELS, ...CLIP_PANELS, ...PARTICLE_PANELS, ...TILEMAP_PANELS, ...LANDSCAPE_PANELS,
  ...RIG_PANELS, ...MUSIC_PANELS, ...MATERIAL_PANELS, ...ADD_PANELS, ...SEQUENCER_PANELS,
] as const;


// The viewport is the immovable center anchor: no tab header and no dropping into it; edge drops beside
// it still work. Returns false when the panel is missing, which marks a restored layout as corrupt.
const assertViewportLock = (api: DockviewApi): boolean => lockAnchorPanel(api, 'viewport');

// Scene/UI tabbed 20vw left, Properties/Scripts tabbed 25vw right, Logger/Assets in a 30vh strip
// under the viewport only. Every panel can be dragged out of its group and re-docked.
function buildDefaultLayout(api: DockviewApi) {
  api.clear();
  const width = api.width || window.innerWidth;
  const height = api.height || window.innerHeight;
  api.addPanel({ id: 'viewport', component: 'viewport', title: 'Viewport', renderer: 'always' });
  const scene = api.addPanel({
    id: 'scene', component: 'scene', title: 'Scene',
    position: { referencePanel: 'viewport', direction: 'left' },
    initialWidth: Math.round(width * 0.20),
  });
  // The palettes sit in their own group ABOVE the tree so the tree stays visible while either is in use.
  // The only place a non-viewport panel is split rather than tabbed.
  api.addPanel({
    id: 'sceneAdd', component: 'sceneAdd', title: PANEL_TITLES['sceneAdd'],
    position: { referencePanel: 'scene', direction: 'above' },
    initialHeight: Math.round(height * 0.34),
  });
  api.addPanel({
    id: 'uiAdd', component: 'uiAdd', title: PANEL_TITLES['uiAdd'],
    position: { referencePanel: 'sceneAdd', direction: 'within' },
  });
  // The project's Play saves (what an application saved while it played, to inspect, export or play from), the tab
  // after the palettes: up beside the tree in Scene mode, where a scene is played from.
  api.addPanel({
    id: SAVES_PANEL, component: 'saves', title: PANEL_TITLES['saves'],
    position: { referencePanel: 'sceneAdd', direction: 'within' }, inactive: true,
  });
  const properties = api.addPanel({
    id: 'properties', component: 'properties', title: 'Properties',
    position: { referencePanel: 'viewport', direction: 'right' },
    initialWidth: Math.round(width * 0.25),
  });
  api.addPanel({
    id: 'scripts', component: 'scripts', title: 'Behaviors',
    position: { referencePanel: 'properties', direction: 'within' },
  });
  // The animation panels' left rail: the Overview, and the Animator's Parameters, tabbed with the Scene tree (which
  // those modes hide); the clip library in a group under them, so Parameters and Clips show at once in the Animator.
  for (const id of [...ANIM_OVERVIEW_PANELS, 'animVariables']) {
    api.addPanel({
      id, component: id, title: PANEL_TITLES[id],
      position: { referencePanel: 'scene', direction: 'within' }, inactive: true,
    });
  }
  api.addPanel({
    id: CLIP_LIBRARY_PANEL, component: CLIP_LIBRARY_PANEL, title: PANEL_TITLES[CLIP_LIBRARY_PANEL],
    position: { referencePanel: 'scene', direction: 'below' },
    initialHeight: Math.round(height * 0.45),
  });
  // The inspectors share the Properties tab strip; they are hidden everywhere but the one mode that owns them, where
  // Properties itself is hidden. The rig panels are tabs beside Properties, which rig mode keeps (as Skeleton) and
  // opens on.
  for (const id of ['animStateMachine', 'animField', 'clipInspector', 'tilemapTools', 'landscapeTools', ...RIG_PANELS, ...MUSIC_PANELS]) {
    api.addPanel({
      id, component: id, title: PANEL_TITLES[id],
      position: { referencePanel: 'properties', direction: 'within' },
    });
  }
  // Each brush mode's layer stack is the tab next to its tools: the tools keep the rail's whole height, and what is
  // being painted (the landscape slot, the tilemap layer) is named, and changed, in the toolbar over the view.
  api.addPanel({
    id: 'landscapeLayers', component: 'landscapeLayers', title: PANEL_TITLES['landscapeLayers'],
    position: { referencePanel: 'landscapeTools', direction: 'within' }, inactive: true,
  });
  api.addPanel({
    id: 'tilemapLayers', component: 'tilemapLayers', title: PANEL_TITLES['tilemapLayers'],
    position: { referencePanel: 'tilemapTools', direction: 'within' }, inactive: true,
  });
  // Docked with Properties on the right rail. None of these is in CHROME_PANELS, so they survive into
  // the mode that owns them, where the rest of that tab strip is hidden.
  for (const id of OPTIONS_PANELS) {
    api.addPanel({
      id, component: id, title: PANEL_TITLES[id],
      position: { referencePanel: 'properties', direction: 'within' },
    });
  }
  scene.api.setActive();
  properties.api.setActive();
  // Logger and Assets need renderer:'always' so the hidden tab stays in the DOM: unmounting the asset
  // explorer tears down the SVAR store + drag patch and loses the folder being browsed.
  const logger = api.addPanel({
    id: 'logger', component: 'logger', title: 'Logger', renderer: 'always',
    position: { referencePanel: 'viewport', direction: 'below' },
    initialHeight: Math.round(height * 0.30),
  });
  // The work surfaces that sit BESIDE the character: the Animator's graph and the blend space's plot. Added after the
  // bottom strip, so each nests in the viewport's own column, and closing it (every other mode) gives its width back
  // to the viewport rather than to the right rail. Two groups, never one: the plot is renderer 'always' (its player
  // drives the animator), and a restored group mixing 'always' with an ordinary panel comes back blank.
  api.addPanel({
    id: 'animGraph', component: 'animGraph', title: PANEL_TITLES['animGraph'],
    position: { referencePanel: 'viewport', direction: 'left' },
    initialWidth: Math.round(width * 0.32),
  });
  api.addPanel({
    id: 'animFieldPlot', component: 'animFieldPlot', title: PANEL_TITLES['animFieldPlot'], renderer: 'always',
    position: { referencePanel: 'viewport', direction: 'left' },
    initialWidth: Math.round(width * 0.32),
  });
  // The Shader Graph: beside the material preview, both over the bottom strip (it is added after the strip, so it nests
  // in the viewport's own column). Closing it (every other mode) hands its width back to the viewport. Material mode
  // sizes the three columns 1 : 3 : 1 (WORKSPACE_WIDTHS).
  api.addPanel({
    id: 'shaderGraph', component: 'shaderGraph', title: PANEL_TITLES['shaderGraph'],
    position: { referencePanel: 'viewport', direction: 'right' },
    initialWidth: Math.round(width * 0.6),
  });
  const assets = api.addPanel({
    id: 'assets', component: 'assets', title: 'Assets', renderer: 'always',
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // The script debugger: where an application playing in a window is stopped, its stack and variables.
  const debuggerPanel = api.addPanel({
    id: 'debugger', component: 'debugger', title: PANEL_TITLES['debugger'],
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // The project's mixer: its buses as channel strips. Not `renderer: 'always'`: nothing in it must survive being
  // hidden, and its meters stop when it unmounts.
  const mixerPanel = api.addPanel({
    id: 'mixer', component: 'mixer', title: PANEL_TITLES['mixer'],
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // The clip timeline, for exactly the same reasons: a work surface that wants the window's full width,
  // and a transport that must keep driving the animator when another bottom tab is showing.
  api.addPanel({
    id: 'clipTimeline', component: 'clipTimeline', title: PANEL_TITLES['clipTimeline'], renderer: 'always',
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // The particle transport joins them. Not `renderer: 'always'`: the preview scene plays on the engine's
  // own clock, so nothing stops if the panel unmounts behind another bottom tab.
  api.addPanel({
    id: 'particleTransport', component: 'particleTransport', title: PANEL_TITLES['particleTransport'],
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // The Sequencer: renderer:'always', so its preview clock keeps running behind another bottom tab.
  const sequencer = api.addPanel({
    id: 'sequencer', component: 'sequencer', title: PANEL_TITLES['sequencer'], renderer: 'always',
    position: { referencePanel: 'logger', direction: 'within' },
  });
  // Honour the remembered bottom tab; this is also the fallback when restoring a stashed layout fails.
  // animationField mode overrides this in restoreBottomTab, which runs after every layout build.
  const remembered = loadBottomTab();
  (remembered === 'assets' ? assets : remembered === 'sequencer' ? sequencer : remembered === 'debugger' ? debuggerPanel
    : remembered === 'mixer' ? mixerPanel : logger).api.setActive();
  assertViewportLock(api);
}

/**
 * Re-assert `renderer: 'always'` on the panels that cannot survive being unmounted; a restored blob is not
 * guaranteed to carry it. The default 'onlyWhenVisible' unmounts an unselected panel, tearing down the SVAR
 * store and drag patch for `assets`, the WebGL canvas host for `viewport`, and the rAF loop that poses the
 * model for `animFieldPlot` and `clipTimeline`.
 *
 * NOT for a tab beside Properties: a restored group mixing 'always' with an unmounting active panel came
 * back with Properties' content missing (an empty Skeleton tab after every mode switch into rig mode). The
 * rig tabs re-read what they mirror when they mount instead (RAGDOLL_QUERY, QUERY_SELECTED_JOINT).
 */
function assertRenderers(api: DockviewApi) {
  for (const id of ['viewport', 'logger', 'assets', 'animFieldPlot', 'clipTimeline', 'sequencer']) {
    const panel = api.getPanel(id);
    if (panel && panel.api.renderer !== 'always') panel.api.setRenderer('always');
  }
  // And the addon tabs that ask for it (AddonPanelSpec.renderer).
  for (const panel of api.panels) {
    const ref = parseAddonPanelId(panel.id);
    const spec = ref && addonById(ref.addonId)?.panels?.find(p => p.id === ref.panelId);
    if (spec?.renderer === 'always' && panel.api.renderer !== 'always') panel.api.setRenderer('always');
  }
}

/**
 * Open and close the addons' dock tabs so the dock holds those of the addons that are on, minus the ones this mode
 * hides (addonPanelPlan). A new tab joins its anchor's group, inactive, so whatever tab is showing stays.
 * `wanted` is null until the project's settings are read: a stored tab then stays as it is.
 */
function syncAddonPanels(api: DockviewApi, wanted: readonly WantedAddonPanel[] | null, hidden: readonly string[]) {
  const plan = addonPanelPlan({ wanted, present: api.panels.map(p => p.id), hidden });
  for (const id of plan.close) api.getPanel(id)?.api.close();
  for (const w of plan.add) {
    api.addPanel({
      id: w.id, component: ADDON_PANEL_COMPONENT, title: w.spec.title,
      params: { addonId: w.addonId, panelId: w.spec.id },
      renderer: w.spec.renderer,
      position: { referencePanel: ADDON_DOCK_ANCHOR[w.spec.dock], direction: 'within' }, inactive: true,
    });
  }
}

/**
 * The Agent window (agentChat/AgentPanel.tsx): the AI agents of the agent addons. Not a mode's panel: no mode and no
 * Play hides it (hiddenPanelIds never names it), so it stays wherever the user docked or floated it in each mode's
 * tree. It is there while it is open (the top bar's Agent button, agentDock) and an agent addon is on.
 */
const AGENT_PANEL = 'agent';

/**
 * Open or close the Agent window as `wanted` says (null while the project's settings are not read: a stored one stays
 * as it is). A tree that has none gets it as a column of its own at the workspace's right edge, as wide as it was
 * left.
 */
function syncAgentPanel(api: DockviewApi, wanted: boolean | null) {
  if (wanted === null) return;
  const panel = api.getPanel(AGENT_PANEL);
  if (!wanted) { panel?.api.close(); return; }
  if (panel) return;
  addPanelAtRootEdge(api, { id: AGENT_PANEL, component: AGENT_PANEL, title: PANEL_TITLES[AGENT_PANEL] }, 'right', agentDock.getSnapshot().width);
}

/**
 * The Agent window at the width it was left at. For Play, whose tree closes the panels around it: dockview shares the
 * width they leave out among what stays, which would give the window half the screen beside the application.
 */
function sizeAgentPanel(api: DockviewApi) {
  const group = api.getPanel(AGENT_PANEL)?.group;
  if (!group || group.api.location.type !== 'grid') return;
  group.api.setSize({ width: agentDock.getSnapshot().width });
}

/** How long a drag must hover a dock tab before that tab comes up (useDragHoverActivatesTabs). */
const DRAG_HOVER_ACTIVATE_MS = 500;

/**
 * A drag of an asset or of files that hovers a dock tab for a moment brings that tab's panel up, as tabs do in a
 * browser, so an asset can be carried from one tab of a group to another: a Poly Haven card onto the Assets
 * explorer tabbed beside it. dockview's own tab drags carry none of these types, so moving a tab is untouched.
 */
function useDragHoverActivatesTabs(api: DockviewApi | null) {
  useEffect(() => {
    if (!api) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: string | null = null;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    };
    const carriesAsset = (e: DragEvent) => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      // An explorer card moving between folders is not something to carry to another panel.
      if (types.includes('text/cleo-fm-path')) return false;
      return types.includes('Files') || types.some(t => t.startsWith('text/cleo-'));
    };
    const onOver = (e: DragEvent) => {
      if (!carriesAsset(e)) { cancel(); return; }
      const tab = (e.target as Element | null)?.closest?.('[data-dock-panel-id]');
      const id = tab?.getAttribute('data-dock-panel-id') ?? null;
      if (!id) { cancel(); return; }
      if (id === pending) return;
      cancel();
      const panel = api.getPanel(id);
      if (!panel || panel.group?.activePanel?.id === id) return;
      pending = id;
      timer = setTimeout(() => {
        timer = null;
        api.getPanel(id)?.api.setActive();
      }, DRAG_HOVER_ACTIVATE_MS);
    };
    document.addEventListener('dragover', onOver, true);
    document.addEventListener('drop', cancel, true);
    document.addEventListener('dragend', cancel, true);
    return () => {
      cancel();
      document.removeEventListener('dragover', onOver, true);
      document.removeEventListener('drop', cancel, true);
      document.removeEventListener('dragend', cancel, true);
    };
  }, [api]);
}

/**
 * Put the Debugger back in the bottom strip when it should be up and is not: a tree saved while it was out of
 * the way has no Debugger in it. Added inactive, so whatever tab is showing stays; a breakpoint brings it up.
 */
function syncDebugger(api: DockviewApi, show: boolean) {
  if (!show || api.getPanel('debugger') || !api.getPanel('logger')) return;
  api.addPanel({
    id: 'debugger', component: 'debugger', title: PANEL_TITLES['debugger'],
    position: { referencePanel: 'logger', direction: 'within' }, inactive: true,
  });
}

function loadLayouts(): LayoutStore['layouts'] {
  try {
    const raw = localStorage.getItem(dockLayoutKey());
    if (!raw) return {};
    const saved = JSON.parse(raw) as LayoutStore;
    if (!saved?.layouts) return {};
    // See LAYOUT_VERSION: a stored tree cannot gain or lose a panel, so older arrangements are dropped. A store at 32
    // differs in the Tilemap and Landscape trees and where Saves is; one at 33 in the last two; each of them, and one
    // at 34, in the Script tree's width; all of them, and one at 35, in the Music tree's Transitions tab; all of them,
    // and one at 36, in the Model tree's Parts panel; all of them, and one at 37, in the animation trees; all of them,
    // and one at 38 or 39, in the Material tree's Shader Graph; all of them, and one at 40, in the Motion Database
    // tree's Timeline.
    const version = saved.version as number;
    if (version >= 32 && version < 41) delete saved.layouts.motionDatabase;
    if (version >= 32 && version < 37) delete saved.layouts.model;
    if (version >= 32 && version < 38) {
      delete saved.layouts.stateMachine;
      delete saved.layouts.animation;
      delete saved.layouts.animationField;
    }
    if (version >= 32 && version < 40) delete saved.layouts.material;
    if (version === 32 || version === 33) {
      const { tilemap, landscape: _landscape, script: _script, music: _music, ...rest } = saved.layouts;
      return moveSavesInLayouts<EditorMode>(version === 32 ? rest : { ...rest, tilemap });
    }
    if (version === 34) {
      const { script: _script, music: _music, ...rest } = saved.layouts;
      return rest;
    }
    if (version === 35) {
      const { music: _music, ...rest } = saved.layouts;
      return rest;
    }
    if (version === 36 || version === 37) return saved.layouts;
    if (version === 38 || version === 39 || version === 40) return saved.layouts;
    if (version !== LAYOUT_VERSION) return {};
    return saved.layouts;
  } catch {
    return {};
  }
}

/** Store the current tree as `mode`'s arrangement, leaving every other mode's untouched. */
function saveLayoutFor(api: DockviewApi, mode: EditorMode) {
  try {
    const store: LayoutStore = { version: LAYOUT_VERSION, layouts: { ...loadLayouts(), [mode]: api.toJSON() } };
    localStorage.setItem(dockLayoutKey(), JSON.stringify(store));
  } catch { /* quota or a serialization failure — a lost arrangement is not worth breaking Studio */ }
}

/**
 * A freshly built tree opens its Add palettes' group on the mode's palette, not on Saves: closing the palette a mode
 * hides (UI Elements in Scene mode) hands the group to whichever tab dockview picks, which can be Saves. A restored
 * tree keeps the tab its user left up.
 */
function openOnPalette(api: DockviewApi) {
  const palette = api.getPanel('sceneAdd') ?? api.getPanel('uiAdd');
  if (palette && palette.group?.activePanel?.id === SAVES_PANEL) palette.api.setActive();
}

/**
 * Options mode's rail at a quarter of the width. Its panels are tabs of the right rail, which starts at a
 * quarter too, but closing the left column for the mode hands that column's width to the rail (dockview
 * gives freed space to the last view), so a fresh Options tree would open at nearly half.
 */
function sizeOptionsRail(api: DockviewApi) {
  const group = api.getPanel('optionsEngine')?.group;
  if (group) group.api.setSize({ width: Math.round((api.width || window.innerWidth) * 0.25) });
}

/**
 * Script mode's Scene panel narrower than the 20% every mode's default tree gives it: the mode closes the right rail,
 * whose width dockview hands to the code, but the Scene column keeps Scene mode's width. 15% of the dock, kept between
 * 200 and 280 px: room for node names, which is what drags into the code.
 */
function sizeScriptScene(api: DockviewApi) {
  const group = api.getPanel('scene')?.group;
  const width = api.width || window.innerWidth;
  if (group) group.api.setSize({ width: Math.round(Math.min(280, Math.max(200, width * 0.15))) });
}

/**
 * A workspace's columns at widths that suit it, the first time (a saved tree keeps what it was left at): each mode
 * closes columns the default tree sized for Scene mode, and dockview hands the freed width to whichever view is last,
 * which left the Overview's list at half the window. In fractions of the dock, each clamped to a sensible pixel range.
 * Set twice: each setSize moves its neighbours.
 *
 * The Character Animation workspace's parts: the list on the left, the work surface beside the character (the graph,
 * the plot) and the inspector on the right. Material mode: the preview, the Shader Graph and Material, 1 : 3 : 1 (the
 * graph takes what the other two leave).
 */
const WORKSPACE_WIDTHS: Partial<Record<EditorMode, [panelId: string, fraction: number, min: number, max: number][]>> = {
  animOverview: [['animOverview', 0.3, 340, 480]],
  stateMachine: [['animVariables', 0.17, 240, 320], ['animGraph', 0.32, 420, 900], ['animStateMachine', 0.21, 300, 360]],
  animation: [['animClips', 0.17, 240, 320], ['clipInspector', 0.2, 260, 340]],
  animationField: [['animClips', 0.17, 240, 320], ['animFieldPlot', 0.36, 380, 800], ['animField', 0.22, 280, 360]],
  material: [['viewport', 0.2, 200, Infinity], ['properties', 0.2, 260, Infinity]],
}
function sizeWorkspace(api: DockviewApi, mode: EditorMode) {
  const plan = WORKSPACE_WIDTHS[mode];
  if (!plan) return;
  const width = api.width || window.innerWidth;
  for (let pass = 0; pass < 2; pass++) {
    for (const [id, fraction, min, max] of plan) {
      const group = api.getPanel(id)?.group;
      if (group) group.api.setSize({ width: Math.round(Math.min(max, Math.max(min, width * fraction))) });
    }
  }
}

/**
 * Forget `mode`'s stored arrangement, leaving every other mode's. Written back whole, so a store that no longer
 * parses is replaced by the modes that could be read (none): Reset Layout stays the escape hatch for a corrupt one.
 */
function clearLayoutFor(mode: EditorMode) {
  try {
    const layouts = loadLayouts();
    delete layouts[mode];
    const store: LayoutStore = { version: LAYOUT_VERSION, layouts };
    localStorage.setItem(dockLayoutKey(), JSON.stringify(store));
  } catch { /* ignore */ }
}

/**
 * Force a layout pass after rebuilding the tree programmatically. `renderer: 'always'` panels are
 * positioned by a layout pass, not normal flow, so re-adding panels in the same tick leaves them stale.
 * Deferred a frame so the new groups have been measured first.
 */
function relayout(api: DockviewApi) {
  requestAnimationFrame(() => {
    const w = api.width || window.innerWidth;
    const h = api.height || window.innerHeight;
    try { api.layout(w, h, true); } catch { /* ignore */ }
  });
}

/**
 * Which panels a given mode / play state hides. A group is hidden once by default and a mode opts out, so
 * a new mode-specific group cannot leak into unrelated modes.
 */
export function hiddenPanelIds(
  mode: EditorMode, playing: boolean, simulating: boolean = false, pinPerformance: boolean = false, showDebugger: boolean = true,
  pinMixer: boolean = false,
): readonly string[] {
  // Options mode is the only branch that keeps the options panels, alone over the live viewport.
  if (mode === 'options') return CHROME_PANELS;
  // Play strips the chrome AND every mode-specific panel. Simulate does not: nobody is controlled, so
  // Studio stays the user's — the tree and Inspector show the running simulation, and the Engine options
  // panel (Performance, Renderer) can be docked beside it.
  // The one exception: the Performance page's lock keeps the Engine options panel up beside the application.
  // So does the Mixer's: it stays where it was docked (its bottom strip left to it), meters live over the application.
  if (playing && !simulating) {
    const hidden = [...CHROME_PANELS, ...OPTIONS_PANELS];
    return hidden.filter(id => !(pinPerformance && id === 'optionsEngine') && !(pinMixer && id === 'mixer'));
  }

  const hidden = new Set<string>(simulating ? OPTIONS_PANELS.filter(id => id !== 'optionsEngine') : OPTIONS_PANELS);

  // Mode-specific panels: hidden everywhere, revealed by the single mode that owns them.
  if (mode !== 'stateMachine') for (const id of STATE_MACHINE_PANELS) hidden.add(id);
  if (!CLIP_LIBRARY_MODES.includes(mode)) hidden.add(CLIP_LIBRARY_PANEL);
  if (mode !== 'animOverview') for (const id of ANIM_OVERVIEW_PANELS) hidden.add(id);
  if (mode !== 'animationField') for (const id of ANIMATION_FIELD_PANELS) hidden.add(id);
  if (mode !== 'tilemap') for (const id of TILEMAP_PANELS) hidden.add(id);
  if (mode !== 'landscape') for (const id of LANDSCAPE_PANELS) hidden.add(id);
  if (mode !== 'animation') for (const id of CLIP_PANELS) hidden.add(id);
  // The motion database tab's Timeline is the Clip Player's panel: the entry it plays, and its stretches.
  if (mode === 'motionDatabase') hidden.delete('clipTimeline');
  if (mode !== 'particleSystem') for (const id of PARTICLE_PANELS) hidden.add(id);
  if (mode !== 'rig') for (const id of RIG_PANELS) hidden.add(id);
  if (mode !== 'music') for (const id of MUSIC_PANELS) hidden.add(id);
  if (mode !== 'material') for (const id of MATERIAL_PANELS) hidden.add(id);
  // The Sequencer edits a `.sequence` asset in its own tab, over the open scene: Sequencer mode alone shows it.
  if (mode !== 'sequence') for (const id of SEQUENCER_PANELS) hidden.add(id);

  const hide = (...ids: readonly string[]) => { for (const id of ids) hidden.add(id); };

  switch (mode) {
    // Each Add palette belongs to the mode that authors it: Scene Elements to scene mode, UI Elements to UI
    // mode. A template can hold either kind of node, so it keeps both.
    case 'scene':
      hide('uiAdd');
      break;
    case 'template':
      break;
    // Sequencer mode is Scene mode on the open scene with every property change keyed. What cannot be a key —
    // adding nodes, scripts — is not offered: the tree and Properties stay, the Add palettes and Scripts go.
    case 'sequence':
      hide(...ADD_PANELS, 'scripts');
      break;
    case 'ui':
      hide('sceneAdd');
      break;
    // Landscape and tilemap keep the tree and Properties: a terrain's size and heightmap live there. They are
    // scene sub-modes, so they keep Scene Elements and leave UI Elements to UI mode.
    case 'landscape':
    case 'tilemap':
      hide('uiAdd', 'scripts');
      break;
    // A model tab browses its model's parts: the Scene panel becomes the Parts tree (see panelTitle), and
    // Properties hosts the model's own controls above the selected part.
    case 'model':
      hide(...ADD_PANELS, 'scripts');
      break;
    // A rig is authored the way a skeleton is: the Scene panel becomes its bone tree (see panelTitle) and
    // Properties hosts the rig's own inspector. Unlike `animation` it keeps Properties, which is where its
    // clips, retarget table and IK live.
    case 'rig':
      hide(...ADD_PANELS, 'scripts');
      break;
    // The Character Animation workspace's Overview: its own left rail, the character playing beside it, nothing on
    // the right (the width goes to the character).
    case 'animOverview':
      hide(...ADD_PANELS, 'scripts', 'properties', 'scene');
      break;
    // The Animator brings its own panels: Parameters and the clip library on the left, the graph beside the character,
    // Properties for its selection on the right. The bone tree is the Skeleton part's alone.
    case 'stateMachine':
      hide(...ADD_PANELS, 'scripts', 'properties', 'scene');
      break;
    // The Clips part: the clip library on the left, `clipInspector` (the clip's root motion and where it is used)
    // on the right, and `clipTimeline` along the bottom. Properties would show the preview character's node, which
    // is not what is being edited.
    case 'animation':
      hide(...ADD_PANELS, 'scripts', 'properties', 'scene');
      break;
    // A field tab previews one model and edits one asset: its own panel is the only inspector that applies.
    case 'animationField':
      hide(...ADD_PANELS, 'scene', 'scripts', 'properties');
      break;
    // Asset editors: Properties hosts the asset's own inspector, and there is no scene to browse.
    case 'material':
    case 'terrainMaterial':
    case 'tileset':
    case 'texture':
    case 'soundSample':
    case 'aiBrain':
    case 'surface':
    case 'music':
    case 'dialogue':
    case 'spriteAnim':
      hide(...ADD_PANELS, 'scene', 'scripts');
      break;
    // A face tab tries the face on a preview character: Properties hosts the face itself (FaceProperties), and the
    // preview's tree is Studio's, not something to browse.
    case 'face':
      hide(...ADD_PANELS, 'scene', 'scripts');
      break;
    // A particle tab previews ONE editor-owned node: there is no tree worth browsing, and Properties hosts
    // the emitter/module stack (see PropertiesPanel) rather than a node inspector.
    case 'particleSystem':
    case 'spriteEffect':
    // A motion database tab drives an editor-owned character: no tree to browse, and Properties hosts the database.
    case 'motionDatabase':
      hide(...ADD_PANELS, 'scene', 'scripts');
      break;
    // A script tab is a code editor rendered over the viewport. The Scene panel stays: a node dragged from it
    // into the code becomes a reference to it (scriptDrops.ts).
    case 'script':
      hide(...ADD_PANELS, 'properties', 'scripts');
      break;
  }

  // Saves goes where the Add palettes go (SAVES_PANEL). Decided before Simulate hides the palettes below: Simulate
  // keeps Saves, and the scene it plays is one that can be played from a save.
  if (ADD_PANELS.every(id => hidden.has(id))) hide(SAVES_PANEL);
  // The Debugger is for scripts: it is up while an application plays in a window (where a breakpoint stops it) or a
  // script is open in a tab, and out of the way otherwise. See `syncDebugger`.
  if (!showDebugger) hide('debugger');
  // The Add palettes build into the AUTHORED scene, which is not the one on screen while Simulating.
  if (simulating) hide(...ADD_PANELS);
  // The Sequencer previews and edits the authored scene too.
  if (simulating) hide(...SEQUENCER_PANELS);

  return [...hidden];
}

/**
 * Material mode: whether the material on the preview is a custom (shader) one, the only kind the Shader Graph draws;
 * null while there is no preview to tell (a tab opening), so the panel is not closed and reopened in between.
 * Follows the material live: switching its shading model in the inspector shows or hides the graph at once.
 */
function usePreviewIsCustom(active: boolean): boolean | null {
  const { eventEmitter } = useCleoEngine();
  const { node } = useSelectedNode();
  const read = (): boolean | null => (!active || !node || node.nodeType !== 'model' ? null : (node as ModelNode).model?.material instanceof CustomMaterial);
  const [value, setValue] = useState<boolean | null>(read);
  useEffect(() => {
    setValue(read());
    if (!active) return;
    // Read on every scene change, but the dock re-renders only when the answer flips (a slider drag emits dozens).
    const update = () => setValue(read());
    eventEmitter.on('SCENE_CHANGED', update);
    return () => { eventEmitter.off('SCENE_CHANGED', update); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, node, eventEmitter]);
  return value;
}

export default function DockLayout() {
  const { eventEmitter, editorMode, isPlayMode, isSimulating, tabs, projectSettings, projectSettingsReady } = useCleoEngine();
  const previewIsCustom = usePreviewIsCustom(editorMode === 'material');
  const { pinPerformanceInPlay, pinMixerInPlay } = useEditorPrefs();
  const windowPlaying = useWindowPlay().active;
  const showDebugger = windowPlaying || tabs.some(t => t.kind === 'script');
  // Read by applyRestriction through a ref, so the Debugger coming and going does not rebuild the whole tree:
  // the effect after applyRestriction adds or closes that one panel.
  const showDebuggerRef = useRef(showDebugger);
  showDebuggerRef.current = showDebugger;
  // The dock tabs of the addons the project has on, null until its settings are read. Through a ref for the same
  // reason as the Debugger's: turning an addon on or off adds or closes its tabs alone (the effect below).
  const enabledAddons = projectSettings.addons.enabled;
  const addonPanelsKey = projectSettingsReady ? enabledAddons.join('|') : null;
  const wantedAddonPanelsRef = useRef<readonly WantedAddonPanel[] | null>(null);
  wantedAddonPanelsRef.current = projectSettingsReady ? wantedAddonPanels(activeAddons(enabledAddons)) : null;
  // The Agent window: open (the top bar's button) and an agent addon on; null until the project's settings are read.
  // Through a ref as well, for the same reason as the addon tabs.
  const agentOpen = useSyncExternalStore(agentDock.subscribe, () => agentDock.getSnapshot().open);
  const agentWanted = projectSettingsReady ? agentOpen && activeAddons(enabledAddons).some(a => a.agent) : null;
  const agentWantedRef = useRef(agentWanted);
  agentWantedRef.current = agentWanted;
  const [api, setApi] = useState<DockviewApi | null>(null);
  // The controller's own memory of the last commit, not derived state: the effect needs the OUTGOING mode
  // to know which key to save the tree under before it swaps trees.
  const keyRef = useRef<EditorMode | null>(null);
  const playingRef = useRef(false);
  const bottomTabRef = useRef<BottomPanel>(loadBottomTab());
  // Non-zero while a layout pass we initiated is in flight. A rebuild emits a burst of layout events in
  // which the bottom group transiently reports the first tab, overwriting the remembered choice.
  const programmaticLayoutRef = useRef(0);
  // The rig tab a FOCUS_RIG_ASSET asked for while another mode was still up: the event fires right after
  // `enterRigEditor`, before the rig layout exists. Taken by the next mode pass, whichever mode it is.
  const pendingRigTabRef = useRef<string | null>(null);

  /** Run a programmatic layout change with bottom-tab tracking muted until its events have settled. */
  const withProgrammaticLayout = useCallback((fn: () => void) => {
    programmaticLayoutRef.current++;
    try { fn(); } finally {
      // relayout() defers a frame, so the trailing events arrive after this call returns.
      requestAnimationFrame(() => requestAnimationFrame(() => { programmaticLayoutRef.current--; }));
    }
  }, []);

  /**
   * Put the remembered bottom tab back if a layout pass moved it. A no-op when it is already showing or
   * the mode hides it entirely: `setActive` also takes global focus.
   *
   * The Clips part, the particle editor and Sequencer mode are the exceptions: each one's transport or timeline IS
   * its work surface, so it takes the strip there. bottomTabRef is deliberately not touched, so the user's
   * Logger/Assets choice comes back intact when the mode is left. (The blend space's plot is beside the viewport now,
   * as the Animator's graph is, not in the strip.)
   */
  const restoreBottomTab = useCallback((dock: DockviewApi) => {
    const want = editorMode === 'animation' || editorMode === 'motionDatabase' ? 'clipTimeline'
      : editorMode === 'particleSystem' ? 'particleTransport'
      // The timeline is Sequencer mode's work surface.
      : editorMode === 'sequence' ? 'sequencer'
      : bottomTabRef.current;
    // The remembered tab may be the Debugger while it is out of the way: the Logger stands in for it.
    const panel = dock.getPanel(want) ?? (want === 'debugger' ? dock.getPanel('logger') : undefined);
    // Read the group directly rather than activeBottomTab(), which only knows the two persisted ids.
    if (panel && panel.group?.activePanel?.id !== panel.id) panel.api.setActive();
  }, [editorMode]);

  // Legacy cleanup only. The mode controller below owns every path that builds a tree and runs immediately
  // after this, because `editorMode` is already correct on the first render.
  const onReady = (event: DockviewReadyEvent) => {
    try { localStorage.removeItem(OLD_LAYOUT_KEY); } catch { /* ignore */ }
    for (const key of OLD_DOCK_LAYOUT_KEYS) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
    }
    setApi(event.api);
  };

  // Persist the current mode's arrangement (debounced). Muted only while playing: play is a transient
  // restriction, not an arrangement worth remembering.
  useEffect(() => {
    if (!api) return;
    const flush = () => {
      const mode = keyRef.current;
      if (playingRef.current || !mode) return;
      saveLayoutFor(api, mode);
      // The width the Agent window was left at: it opens at it the next time it gets a column of its own.
      const agent = api.getPanel(AGENT_PANEL);
      if (agent && agent.api.width > 0) agentDock.setWidth(agent.api.width);
    };
    // Through the project's writes, so switching to another project lands a drag still inside the debounce
    // window, in this project's layout (utils/projectLifecycle.ts).
    let cancel: (() => void) | null = null;
    const disposable = api.onDidLayoutChange(() => {
      cancel?.();
      cancel = scheduleProjectWrite(300, flush);
    });
    // localStorage is synchronous, so this flush lands a drag that finished inside the debounce window.
    window.addEventListener('beforeunload', flush);
    return () => { cancel?.(); disposable.dispose(); window.removeEventListener('beforeunload', flush); };
  }, [api]);

  // Drops, undocks and tab switches glide (app-kit layout/dockMotion.ts). Our own rebuilds never do: a mode's layout
  // restored, Reset Layout, a tab focused by an event.
  useEffect(() => {
    if (!api) return;
    const motion = attachDockMotion(api, { isSuppressed: () => programmaticLayoutRef.current > 0 });
    return () => motion.dispose();
  }, [api]);

  /**
   * Retitle for the mode and close the panels it forbids. Every path that produces a full layout must run
   * this, including Reset Layout, which builds one while the mode is unchanged.
   */
  const applyRestriction = useCallback((dock: DockviewApi) => {
    for (const id of Object.keys(PANEL_TITLES)) dock.getPanel(id)?.api.setTitle(panelTitle(id, editorMode));
    const hidden = hiddenPanelIds(editorMode, isPlayMode, isSimulating, pinPerformanceInPlay, showDebuggerRef.current, pinMixerInPlay);
    for (const id of hidden) dock.getPanel(id)?.api.close();
    syncDebugger(dock, !hidden.includes('debugger'));
    syncAddonPanels(dock, wantedAddonPanelsRef.current, hidden);
    // A tree saved while the Agent window was open, restored after it was closed. Adding it waits until the tree is
    // sized (the mode controller and Reset Layout), so it takes its own width.
    if (agentWantedRef.current === false) dock.getPanel(AGENT_PANEL)?.api.close();
  }, [editorMode, isPlayMode, isSimulating, pinPerformanceInPlay, pinMixerInPlay]);

  // The Debugger comes and goes with window play and the script tabs, whatever the mode: add or close just that
  // panel, without the rebuild a mode change does.
  useEffect(() => {
    if (!api) return;
    withProgrammaticLayout(() => {
      const hidden = hiddenPanelIds(editorMode, isPlayMode, isSimulating, pinPerformanceInPlay, showDebugger, pinMixerInPlay);
      if (hidden.includes('debugger')) api.getPanel('debugger')?.api.close();
      else syncDebugger(api, true);
    });
    // Only the flip: a mode change runs applyRestriction, which reads the same value through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, showDebugger]);

  // An addon turned on or off (or the project's settings read at last): open or close its tabs alone, then put the
  // remembered bottom tab back in case it is one of them.
  useEffect(() => {
    if (!api || addonPanelsKey === null) return;
    withProgrammaticLayout(() => {
      const hidden = hiddenPanelIds(editorMode, isPlayMode, isSimulating, pinPerformanceInPlay, showDebuggerRef.current, pinMixerInPlay);
      syncAddonPanels(api, wantedAddonPanelsRef.current, hidden);
      assertRenderers(api);
      restoreBottomTab(api);
    });
    // Only the addon set: a mode change runs applyRestriction, which reads the same list through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, addonPanelsKey]);

  // The Agent window opened or closed, or an agent addon turned on or off: add or close that one panel. Not before
  // the mode controller below has put a tree up (it syncs the window itself then).
  const agentWasWantedRef = useRef(agentWanted);
  useEffect(() => {
    const was = agentWasWantedRef.current;
    agentWasWantedRef.current = agentWanted;
    if (!api || agentWanted === null || keyRef.current === null) return;
    withProgrammaticLayout(() => {
      syncAgentPanel(api, agentWanted);
      // Opened just now (its button): show it, even where its tree keeps it as a tab behind another. Not when it
      // comes back with the project's settings: setActive also takes the keyboard focus.
      if (agentWanted && was === false) api.getPanel(AGENT_PANEL)?.api.setActive();
    });
    // Only the flip: a mode change syncs it too, reading the same value through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, agentWanted]);

  useDragHoverActivatesTabs(api);

  // Mode/play controller. One path serves mode->mode, mode->play and play->mode: bank the outgoing mode's
  // arrangement, put the incoming mode's tree up, then restrict it. applyRestriction must run even on a
  // saved tree — it also expresses play and repairs a tree written by a build with a different panel set.
  useEffect(() => {
    if (!api) return;
    const prev = keyRef.current;
    const wasPlaying = playingRef.current;
    withProgrammaticLayout(() => {
      // Never bank a play tree: it is viewport-only and would overwrite the real arrangement.
      if (prev && !wasPlaying) saveLayoutFor(api, prev);

      const saved = loadLayouts()[editorMode];
      let restored = false;
      if (saved) {
        try {
          // reuseExistingPanels keeps each panel's React subtree mounted across the swap; without it the
          // viewport re-parents the WebGL canvas on every mode switch.
          api.fromJSON(saved, { reuseExistingPanels: true });
          restored = assertViewportLock(api);
        } catch { restored = false; }
      }
      if (!restored) buildDefaultLayout(api);

      assertRenderers(api);
      applyRestriction(api);
      if (!restored) openOnPalette(api);
      // A scene tree never carries the Engine options panel (scene mode closes it), so Simulate docks it
      // beside Properties itself: Performance is the reason to keep Studio open while simulating.
      // Inactive, so Properties stays the visible tab; the tree is never saved (playingRef mutes it).
      if (isSimulating && !api.getPanel('optionsEngine') && api.getPanel('properties')) {
        api.addPanel({
          id: 'optionsEngine', component: 'optionsEngine', title: PANEL_TITLES['optionsEngine'],
          position: { referencePanel: 'properties', direction: 'within' }, inactive: true,
        });
      }
      // Play with the Performance page locked: the viewport plus that page, docked on its right and open
      // on Performance. Never saved, like every play tree.
      if (isPlayMode && !isSimulating && pinPerformanceInPlay) {
        setOptionsPage('engine', 'performance');
        if (!api.getPanel('optionsEngine')) {
          api.addPanel({
            id: 'optionsEngine', component: 'optionsEngine', title: PANEL_TITLES['optionsEngine'],
            position: { referencePanel: 'viewport', direction: 'right' },
            initialWidth: Math.round((api.width || window.innerWidth) * 0.25),
          });
        }
      }
      // Play with the Mixer locked: it keeps its place (a tree that has none docks it under the viewport) and is the
      // tab shown there.
      if (isPlayMode && !isSimulating && pinMixerInPlay) {
        const mixer = api.getPanel('mixer') ?? api.addPanel({
          id: 'mixer', component: 'mixer', title: PANEL_TITLES['mixer'],
          position: { referencePanel: 'viewport', direction: 'below' },
          initialHeight: Math.round((api.height || window.innerHeight) * 0.3),
        });
        mixer.api.setActive();
      }
      // fromJSON restores the tab selected when the tree was saved; put the user's choice back.
      if (!(isPlayMode && !isSimulating && pinMixerInPlay)) restoreBottomTab(api);
      // Landscape mode opens on its tools, not on Properties: the tools ARE the mode (its layers are the tab beside
      // them). Skipped when they are already up, because setActive also takes global focus. Tilemap mode likewise.
      const modeTabs = editorMode === 'landscape' ? ['landscapeTools'] : editorMode === 'tilemap' ? ['tilemapTools'] : [];
      for (const id of modeTabs) {
        const panel = api.getPanel(id);
        if (panel && panel.group?.activePanel?.id !== id) panel.api.setActive();
      }
      // Options opens on Engine, a quarter of the width, the first time; a saved Options tree remembers the
      // tab that was up and the width it was left at.
      if (editorMode === 'options' && !restored) {
        sizeOptionsRail(api);
        api.getPanel('optionsEngine')?.api.setActive();
      }
      // A script tab opens with a narrow Scene panel the first time; a saved Script tree keeps the width it was left at.
      if (editorMode === 'script' && !restored) sizeScriptScene(api);
      if (!restored) sizeWorkspace(api, editorMode);
      // A mask or pose double-clicked from another mode: open on the tab that edits it.
      const rigTab = pendingRigTabRef.current;
      pendingRigTabRef.current = null;
      if (editorMode === 'rig' && rigTab) api.getPanel(rigTab)?.api.setActive();
      syncAgentPanel(api, agentWantedRef.current);
      if (isPlayMode && !isSimulating) sizeAgentPanel(api);
      relayout(api); // opening/closing panels moves the always-rendered viewport and logger
    });
    keyRef.current = editorMode;
    playingRef.current = isPlayMode;
  }, [api, editorMode, isPlayMode, isSimulating, pinPerformanceInPlay, pinMixerInPlay, applyRestriction, restoreBottomTab, withProgrammaticLayout]);

  // The Shader Graph only for a custom material: a built-in shading model has no graph, so the panel closes and the
  // preview takes its width; switching to a custom shader (or opening one) brings it back beside the preview.
  useEffect(() => {
    if (!api || editorMode !== 'material' || isPlayMode || previewIsCustom === null) return;
    const panel = api.getPanel('shaderGraph');
    if (previewIsCustom === !!panel) return;
    withProgrammaticLayout(() => {
      if (!previewIsCustom) panel?.api.close();
      else {
        api.addPanel({
          id: 'shaderGraph', component: 'shaderGraph', title: PANEL_TITLES['shaderGraph'],
          position: { referencePanel: 'viewport', direction: 'right' },
          initialWidth: Math.round((api.width || window.innerWidth) * 0.4),
        });
      }
      relayout(api);
    });
  }, [api, editorMode, isPlayMode, previewIsCustom, withProgrammaticLayout]);

  // Remember which bottom tab the user is on. When a mode hides both there is no selection to read, so
  // the remembered value is left alone.
  useEffect(() => {
    if (!api) return;
    const sync = () => {
      if (programmaticLayoutRef.current > 0) return; // mid-rebuild: the reported selection is transient
      const current = activeBottomTab(api);
      if (!current || current === bottomTabRef.current) return;
      bottomTabRef.current = current;
      try { localStorage.setItem(bottomTabKey(), current); } catch { /* ignore */ }
    };
    sync();
    const disposables = [api.onDidLayoutChange(sync), api.onDidActivePanelChange(sync)];
    return () => { disposables.forEach(d => d.dispose()); };
  }, [api]);

  // "New asset" flows focus the Assets tab (legacy per-kind tab names all meant Assets).
  useEffect(() => {
    if (!api) return;
    const onFocus = (tab: unknown) => {
      // A programmatic focus is still the tab the user ends up on, so it becomes the remembered one.
      // An addon's tab is asked for by its dock id (layout/addonPanels.ts addonPanelId).
      const id: BottomPanel = typeof tab === 'string' && isAddonPanelId(tab) ? tab as BottomPanel
        : tab === 'Logger' ? 'logger' : tab === 'Sequencer' ? 'sequencer' : tab === 'Debugger' ? 'debugger'
        : tab === 'Mixer' ? 'mixer' : 'assets';
      bottomTabRef.current = id;
      try { localStorage.setItem(bottomTabKey(), id); } catch { /* ignore */ }
      api.getPanel(id)?.api.setActive();
    };
    eventEmitter.on('FOCUS_BOTTOM_TAB', onFocus);
    // Any panel by its dock id, brought to the front of its group (the command palette's Options pages).
    const onFocusPanel = (id: string) => { api.getPanel(id)?.api.setActive(); };
    eventEmitter.on('FOCUS_DOCK_PANEL', onFocusPanel);
    return () => { eventEmitter.off('FOCUS_BOTTOM_TAB', onFocus); eventEmitter.off('FOCUS_DOCK_PANEL', onFocusPanel); };
  }, [api, eventEmitter]);

  // The application stopped (a breakpoint, an exception, Pause): bring up the Debugger tab with its stack and
  // variables. Not for a step — whatever tab the user moved to while stepping stays.
  useEffect(() => {
    if (!api) return;
    const debug = scriptDebugger();
    let was = debug.getSnapshot().paused;
    return debug.subscribe(() => {
      const paused = debug.getSnapshot().paused;
      if (paused && !was && paused.reason !== 'step') api.getPanel('debugger')?.api.setActive();
      was = paused;
    });
  }, [api]);

  // A double-clicked mask or pose opens in the rig editor: bring up the tab that edits it. Which item is
  // focused inside that tab is RigContext's `focus`, which outlives the panel being mounted. A character's
  // Ragdoll row asks for the Ragdoll tab the same way.
  useEffect(() => {
    if (!api) return;
    const onFocus = (e: { kind?: string } | undefined) => {
      // The Overview's setup rows ask by what they set up: foot placement, sockets, masks, poses, retargeting.
      const tab = RIG_FOCUS_TAB[e?.kind ?? ''] ?? null;
      if (!tab) return;
      if (keyRef.current === 'rig' && !playingRef.current) api.getPanel(tab)?.api.setActive();
      else pendingRigTabRef.current = tab;
    };
    eventEmitter.on('FOCUS_RIG_ASSET', onFocus);
    return () => { eventEmitter.off('FOCUS_RIG_ASSET', onFocus); };
  }, [api, eventEmitter]);

  useEffect(() => {
    if (!api) return;
    const onReset = () => {
      // The open tab's mode only: every other mode keeps the arrangement it was left in. In Options mode the Options
      // panels' sections, docked inside them, go back to their tabs too.
      clearLayoutFor(editorMode);
      if (editorMode === 'options') resetOptionsDocks();
      withProgrammaticLayout(() => {
        buildDefaultLayout(api);
        // buildDefaultLayout adds EVERY panel and the mode has not changed, so the effect above will not
        // fire: reset must re-apply the restriction itself.
        assertRenderers(api);
        applyRestriction(api);
        openOnPalette(api);
        if (editorMode === 'options') sizeOptionsRail(api);
        if (editorMode === 'script') sizeScriptScene(api);
        sizeWorkspace(api, editorMode);
        syncAgentPanel(api, agentWantedRef.current);
        restoreBottomTab(api);
        relayout(api);
      });
    };
    eventEmitter.on('RESET_DOCK_LAYOUT', onReset);
    return () => { eventEmitter.off('RESET_DOCK_LAYOUT', onReset); };
  }, [api, eventEmitter, editorMode, applyRestriction, restoreBottomTab, withProgrammaticLayout]);

  // `data-editor-mode` lets the dock's skin tint a mode's chrome: Sequencer mode's headers turn orange, so it is
  // never mistaken for Scene mode, which it otherwise looks just like (app-kit styles/dockview.css).
  return (
    <div className="flex-1 min-h-0 relative" data-editor-mode={editorMode}>
      <DockviewReact
        components={dockComponents}
        defaultTabComponent={PanelTab}
        theme={cleoTheme}
        onReady={onReady}
      />
      {/* Drop targets while a panel is on the move, a floating window's move included (app-kit DockGuides). */}
      <DockGuides api={api} />
    </div>
  );
}
