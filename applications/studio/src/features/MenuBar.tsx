import { useEffect, useReducer, useRef, useState } from "react";
import { GIZMO_HIDDEN_MODES } from './viewport/viewportClick';
import type { EditorMode } from './engineContextTypes';
import { Logger, isDefaultInputMap, isDefaultAudioProjectSettings } from "cleo";
import { isDefaultProjectSettings, resolveAppId, resolveSaveFolder, publishGraphicsOf, twoDOf } from "./options/projectSettings";
import { gameIconFiles, type GameIconFiles } from "./publish/gameIcons";
import { splashFiles, type SplashFiles } from "./publish/splashFiles";
import { useCleoEngine, KIND_LABEL } from "./EngineContext";
import { useVfs } from "./assets/VfsContext";
import { buildMultiSceneGameData, PublishCanceledError } from "./publish/buildMultiSceneGameData";
import { readBackendPreference } from '@cleo/app-kit/renderer/backendPreference';
import { publishWeb, publishDesktop, isDesktop } from "./publish/publishClient";
import { collectPublishedAssetIds, creditsText, sourceCredits } from "./assetSources/credits";
import FolderStatusChip from "./projectFolder/FolderStatusChip";
import { openFolderDialog, openProjectInCodeEditor, showProjectFolder } from "./projectFolder/folderActions";
import { folderSession } from "./projectFolder/folderSession";
import { LocationModal } from "./projectFolder/LocationField";
import { installBundleToFolder } from "./projectFolder/openFolder";
import { AgentToggleSlot } from "./addons/AddonHost";
import AddonsModal from "./addons/AddonsModal";
import { importBundleJob } from "../workers/workerClient";
import { exportBundle } from "../utils/bundleExport";
import { applyBundleReplace, applyBundleMerge, applyBundleAsNewProject, IMPORT_WRITE_STEPS } from "../utils/bundleImport";
import { beginLoad, useLoad, type LoadStepSpec } from "@cleo/app-kit/feedback/loadingStore";
import { confirmDiscard, reloadDiscarding } from "./unloadGuard";
import { flushRecovery } from "./recovery/recoveryJournal";
import type { BundleData } from "../utils/bundle";
import ImportBundleModal from "./dialogs/ImportBundleModal";
import { startTask } from "@cleo/app-kit/feedback/progressStore";
import Topbar from "@cleo/app-kit/ui/Topbar";
import ModeSelector from "./ModeSelector";
import { UndoGlyph, RedoGlyph } from "./UndoButtons";
import { useHistory } from "./HistoryContext";
import { useSceneNodeActions } from "./sceneInspector/useSceneNodeActions";
import { actionTargets, selectSet } from "./sceneInspector/panelSelection";
import { canStepSelection, stepSelection } from "./sceneInspector/selectionHistory";
import { chordLabel, matchesKey, useKeyBindings } from "./keymap/studioKeymap";
import CommandPalette, { commandsFromMenu, type PaletteCommand } from "./commandPalette/CommandPalette";
import { modeToolCommands } from "./commandPalette/modeToolCommands";
import { ADD_CATEGORIES, ADD_ITEMS, addItemCategory, addItemTo, offeredIn } from "./sceneInspector/addCatalog";
import { noteAdded } from "./sceneInspector/addPrefs";
import { placeAtViewCentre } from "./viewportPlacement";
import { useSelection } from "./SelectionContext";
import { editorPrefsStore, useEditorPrefs } from "./options/editorPrefs";
import { setOptionsPage } from "@cleo/app-kit/ui/OptionsShell";
import { isTextEntryEvent } from "cleo";
import { shortcutsFor } from './docs/shortcutSections';
import { ACTIVE_TINT, AboutDialog, AppMenuBar, BookIcon, Button, LogoButton, MenuItem, ShortcutsDialog, UpdateButton, UpdateIcon, UpdateStatusLine, WhatsThisIcon, cn, type MenuSpec } from "@cleo/app-kit/ui";
import { checkForUpdates, getUpdaterBridge, productVersion, setUpdatePanelOpen, useUpdaterState } from "@cleo/app-kit/platform/desktopUpdater";
import { toast } from "@cleo/app-kit/feedback/toastStore";
import { restartToUpdate } from "./updates/restartToUpdate";
import { openDocumentation } from "@cleo/app-kit/docs/viewer/DocsViewerHost";
import { startWhatsThis } from "@cleo/app-kit/docs/whatsThis";
import {
  SaveIcon, ImportIcon, ExportIcon, PublishIcon, ChevronDownIcon,
  SpinnerIcon, LayoutIcon, ReloadIcon,
  PlayGlyph, SimulateGlyph, PauseGlyph, StopGlyph, RestartGlyph, PlayWindowIcon, PlayEditorIcon,
  FrameIcon, DeleteIcon, KeyboardIcon, InfoIcon, WebIcon, DesktopIcon, InstallerIcon, FeaturesIcon, AddonsIcon,
  SavedViewsIcon, ScreenshotIcon, OpenFolderIcon, RevealFolderIcon, CodeEditorIcon, ArchiveIcon,
} from "./topbarIcons";
import { ModelIcon } from "./sceneInspector/nodeIcons";
import {
  SCREENSHOT_SIZES, screenshotBlocked, screenshotSizeFor, setScreenshotHeight, takeHighFidelityScreenshot,
  useScreenshotHeight, useScreenshotRunning,
} from "./viewport/highFidelityScreenshot";
import { clearBookmarks, listBookmarks, recallView, saveView, subscribeBookmarks, viewScopeKey } from "./viewport/cameraBookmarks";
import ProjectFeaturesModal from "./projectFeatures/ProjectFeaturesModal";
import { featureOfAddItem, featureOfMode, useProjectFeatures } from "./projectFeatures/featureUi";
import { copyLockApplies } from "../utils/copyEditing";
import FeatureCheckModal from "./projectFeatures/FeatureCheckModal";
import PublishSettingsModal from "./publish/PublishSettingsModal";
import type { PublishTarget } from "./publish/publishChecks";
import MultiplayerModal from "./playWindow/MultiplayerModal";
import type { FeatureUsage } from "./publish/featureUsage";
import { iconFor } from "./assets/assetKinds";
import { useFrameSelected } from "./viewport/useFrameSelected";
import { APP_CHANGELOG, VERSION_LABEL } from "../version";
import { useWindowPlay, windowPlay } from "./playWindow/windowPlay";
import { scriptDebugger, useScriptDebugger } from "./scriptDebugger/debugSession";
import { releaseVsCode, useVsCodeDebug } from "./scriptDebugger/vscodeAttach";
import { scriptLocationLabel, scriptSourceUrl } from "cleo";
import { usePlayTarget, writePlayTarget } from "./playWindow/playTarget";
import { playBlockedReason } from "./playWindow/playGate";
import ProjectsModal from "./projects/ProjectsModal";
import { useProjectName } from "./projects/useProjectName";
import { exportSceneAsGlb } from './export/exportActions';

// One playback control. Same shape as ModeSelector's Segment / the viewport's gizmo toggle — a 25px
// segment in a bordered, rounded group.
interface TransportProps {
  title: string;
  disabled: boolean;
  active?: boolean;
  accent: string;     // hover color when idle
  activeClass: string; // fill when this is the current state
  onClick: () => void;
  /**
   * One half of a pair drawn as a single segment, `[ Play ▾ ]`: no divider, fill or dimming of its own.
   * The pair's frame draws those for both halves, and the two still click apart.
   */
  paired?: boolean;
  /** Extra classes: a paired half's width and where its mark sits. */
  className?: string;
  children: React.ReactNode;
}
function Transport({ title, disabled, active, accent, activeClass, onClick, paired, className, children }: TransportProps) {
  return (
    <Button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'w-[30px] h-[25px] p-0 rounded-none border-0 border-r border-fg/10 last:border-r-0 disabled:opacity-40',
        paired && 'bg-transparent border-r-0 disabled:opacity-100 disabled:hover:bg-transparent',
        active ? activeClass : cn('text-muted', accent),
        className,
      )}
    >
      {children}
    </Button>
  );
}

/** Studio's logo (public/brand, tools/brandIcons.mjs), on the menu bar's projects button. */
const LOGO = `${import.meta.env.BASE_URL}brand/logo.png`;

export default function MenuBar() {
  const { instance, editorScene, setEditorMode, scripts, scriptAssets, startPlay, startSimulate, stopPlay, pausePlay, buildWindowPlayData, editorMode, editingTemplate, saveActiveTab, saveAll, dirtyTabs, activeTab, savingState, eventEmitter: eventEmitter, sceneList, mainSceneId, openSceneId, materials, terrainMaterials, templates, models, animationFields, animations, rigs, tilesets, aiBrains, particleSystems, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, animControllers, boneMasks, poseAssets, audioSources, soundSamples, images, textures, spriteEffects, videoAssets, sceneDimension, viewDimension, inputMap, audioSettings, scriptPaths, projectSettings, setProjectSettings, createScene, selectedNode, isPlayMode, isSceneReady } = useCleoEngine();
  const history = useHistory();
  // What the project's features allow (Project ▸ Features): the palette offers no mode or node of one left out.
  const features = useProjectFeatures();
  // View ▸ Frame Selected, and the F key (installed here, once).
  const { canFrame, frameSelected, canFrameAll, frameEverything } = useFrameSelected(true);
  // View ▸ Saved Views: the camera views kept with Ctrl+1..9 for the open scene or template (viewport/cameraBookmarks).
  const [, bumpViews] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribeBookmarks(bumpViews), []);
  const viewScope = viewScopeKey(editingTemplate, activeTab.id, openSceneId);
  const canViews = !!viewScope && !isPlayMode && (editorMode === 'scene' || editorMode === 'template');
  const keptViews = viewScope ? listBookmarks(viewScope) : [];
  // View ▸ High-Fidelity Screenshot (viewport/highFidelityScreenshot.ts): the pane being edited, at the size picked.
  // Scene mode only: the scene tab's, or a template tab's ('template' is its Scene mode).
  const screenshotHeight = useScreenshotHeight();
  const screenshotRunning = useScreenshotRunning();
  const screenshotMode = editorMode === 'scene' || editorMode === 'template';
  const screenshotWhy = !screenshotMode ? 'Only in Scene mode'
    : screenshotRunning ? 'A screenshot is being taken'
    : screenshotBlocked({ engine: instance, scene: editorScene, isPlayMode });
  const screenshotDims = (height: number) => screenshotSizeFor(instance, editorScene, height);
  const shotSize = screenshotDims(screenshotHeight);
  const takeScreenshot = () => {
    if (!instance || !screenshotMode) return;
    const sceneName = activeTab.kind === 'scene' ? sceneList.find(s => s.id === openSceneId)?.name ?? activeTab.title : activeTab.title;
    void takeHighFidelityScreenshot({ engine: instance, scene: editorScene, name: sceneName, height: screenshotHeight, isPlayMode });
  };
  // Edit's node rows (Duplicate, Copy, Paste, Group, Swap with parent), and their shortcuts away from the Scene panel
  // (which takes its own, on its own selection): in the viewport, or with nothing focused.
  const nodeActions = useSceneNodeActions();
  const nodeActionsRef = useRef(nodeActions);
  nodeActionsRef.current = nodeActions;
  const selectedRef = useRef(selectedNode);
  selectedRef.current = selectedNode;
  // The menus' shortcut labels follow Options ▸ Studio ▸ Keyboard.
  useKeyBindings();
  const { setGizmoMode, setGizmoSpace } = useSelection();
  const prefs = useEditorPrefs();
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Previous (-1) or next (+1) selection, skipping ones whose nodes are gone. */
  const stepSelectionRef = useRef((_direction: -1 | 1) => {});
  stepSelectionRef.current = (direction) => {
    if (isPlayMode) return;
    stepSelection(direction, id => !!editorScene?.getNodeById(id), entry => selectSet(eventEmitter, entry.ids, entry.primary));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // The command palette answers anywhere but in a field (the code editor keeps its own).
      if (!isTextEntryEvent(e) && matchesKey(e, 'commandPalette')) { e.preventDefault(); setPaletteOpen(true); return; }
      const active = document.activeElement as HTMLElement | null;
      // A click in the viewport leaves the keyboard with its dock panel's focusable wrapper (dockview's render
      // overlay), which holds the viewport's [data-node-shortcuts] root: that counts as the viewport.
      const free = !active || active === document.body || !!active.closest('[data-node-shortcuts]')
        || (active.classList.contains('dv-render-overlay') && !!active.querySelector('[data-node-shortcuts]'));
      if (!free) return;
      if (!isTextEntryEvent(e) && (matchesKey(e, 'selectionBack') || matchesKey(e, 'selectionForward'))) {
        e.preventDefault();
        stepSelectionRef.current(matchesKey(e, 'selectionBack') ? -1 : 1);
        return;
      }
      nodeActionsRef.current.handleShortcut(e, actionTargets(selectedRef.current));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const importInput = useRef<HTMLInputElement>(null);
  const [helpDialog, setHelpDialog] = useState<'shortcuts' | 'about' | null>(null);
  const updater = useUpdaterState();
  // Help ▸ Check for Updates…: an update opens the Update button's panel; up to date or a failure says so.
  const onCheckForUpdates = async () => {
    try {
      const s = await checkForUpdates();
      if (s.status === 'available' || s.status === 'downloading' || s.status === 'ready') setUpdatePanelOpen(true);
      else if (s.status === 'error') toast.error(`Could not check for updates${s.error ? `: ${s.error}` : ''}`);
      else if (s.status === 'idle') toast.success(`Cleo Engine v${productVersion(s.current)} is up to date`);
    } catch (e: any) {
      toast.error(`Could not check for updates: ${e?.message ?? e}`);
    }
  };
  // Project ▸ Features, and Publish's question when the application uses one the project leaves out.
  const [showFeatures, setShowFeatures] = useState(false);
  const [showAddons, setShowAddons] = useState(false);
  const [featureCheck, setFeatureCheck] = useState<{ uses: FeatureUsage; answer: (enable: string[] | null) => void } | null>(null);
  const { vfs } = useVfs();
  // A parsed bundle awaiting the user's Replace/Merge choice (ImportBundleModal).
  const [pendingBundle, setPendingBundle] = useState<BundleData | null>(null);
  // Current renderer look (post/SSAO/motion-blur/clear color) — embedded in exports/publishes so the
  // standalone application reproduces what Studio is showing instead of falling back to renderer defaults.
  const renderSettings = () => instance?.renderer.getRenderSettings();
  // Import/export/publish are project-level and stay tied to the scene: they act on the whole project, so a
  // library tab (template, (terrain-)material, mesh, script) has nothing for them to operate on.
  const libEdit = editingTemplate || editorMode === 'material' || editorMode === 'terrainMaterial'
    || editorMode === 'model' || editorMode === 'script';
  const saving = savingState === 'saving';
  // Save targets whatever the active tab edits; Save All sweeps the rest. An animation tab has no asset —
  // "saving" it applies the machine onto the source node, which is what its own Apply State Machine button does.
  const activeDirty = !!dirtyTabs[activeTab.id];
  const dirtyCount = Object.values(dirtyTabs).filter(Boolean).length;
  const saveTitle = activeTab.kind === 'stateMachine'
    ? 'Apply the state machine to the source model (Ctrl+S)'
    : `Save this ${KIND_LABEL[activeTab.kind].toLowerCase()} (Ctrl+S)`;
  const [playState, setPlayState] = useState<'playing' | 'simulating' | 'paused' | 'stopped'>('stopped');
  // Which kind of session is running (or paused): Play and Simulate are exclusive, and a paused session
  // resumes through its own button.
  const [sessionKind, setSessionKind] = useState<'play' | 'simulate' | null>(null);
  const [showProjects, setShowProjects] = useState(false);
  // The open project's name: re-read when the projects modal closes, pushed on a rename from Options.
  const projectName = useProjectName(showProjects);
  const [publishing, setPublishing] = useState<string | null>(null);
  const desktop = isDesktop();
  // Play in window: where Play runs (per machine), and the window session when there is one.
  const playTarget = usePlayTarget();
  const windowSession = useWindowPlay();
  const debugSession = useScriptDebugger();
  const vscodeDebug = useVsCodeDebug();
  const [showTargets, setShowTargets] = useState(false);
  const [showMultiplayer, setShowMultiplayer] = useState(false);
  const targetsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handlePlayState = (state: 'play' | 'simulate' | 'pause' | 'stop') => {
      if (state === 'play') { setPlayState('playing'); setSessionKind('play'); }
      if (state === 'simulate') { setPlayState('simulating'); setSessionKind('simulate'); }
      if (state === 'pause') setPlayState('paused');
      if (state === 'stop') { setPlayState('stopped'); setSessionKind(null); }
    }
    eventEmitter.on('SET_PLAY_STATE', handlePlayState);
    return () => { eventEmitter.off('SET_PLAY_STATE', handlePlayState) };
  }, [eventEmitter]);
  
  // The two project-I/O buttons both operate on the whole workspace as one portable .zip.
  const projectMeta = () => ({ version: 2 as const, mainSceneId, openSceneId, scenes: sceneList });
  // The input map travels only when it differs from the default — see BundleLibraries.inputMap.
  // The image and texture records travel too, so names, settings and pack specs survive (bundle.ts).
  // Videos travel with their files (each a scan payload of kind 'video', read from the scan store by exportBundle).
  const libraries = () => ({ materials, terrainMaterials, templates, models, scripts: scriptAssets, animationFields, animations, rigs, tilesets, aiBrains, particleSystems, spriteEffects, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets, animControllers, boneMasks, poseAssets, audioSources, soundSamples, images, textures, videoAssets,
    inputMap: isDefaultInputMap(inputMap) ? null : inputMap,
    projectSettings: isDefaultProjectSettings(projectSettings) ? null : projectSettings,
    audioSettings: isDefaultAudioProjectSettings(audioSettings) ? null : audioSettings });

  // Export the entire project — every scene, all asset libraries, the folder layout (VFS) and texture
  // payloads — as project.cleoproj.zip: a full, portable replica of the workspace. Assembled off-thread.
  const onExport = async () => {
    const task = startTask({ title: 'Exporting project', steps: ['Gathering & zipping'] });
    try {
      task.setStep(0, { status: 'running', detail: 'Bundling scenes, assets and textures' });
      await exportBundle({ kind: 'project', meta: projectMeta(), libraries: libraries(), vfs, projectName });
      task.setStep(0, { status: 'done', detail: 'Downloaded the project bundle' });
    } catch (e: any) {
      task.setStep(0, { status: 'failed', error: String(e?.message ?? e) });
      Logger.error(`Project export failed: ${e?.message ?? e}`, 'Studio');
    } finally { task.finish(); }
  };

  // Import a project .zip: parse it (off-thread), then park the Replace/Merge decision on the user
  // (ImportBundleModal). Reads both project bundles and legacy asset packs.
  const onImport = async (filelist: FileList | null) => {
    if (!filelist || !filelist.length) return;
    const file = filelist[0];
    // Reading is its own short load: it ends at the Replace/Merge question, and the writes the answer
    // starts are a second one (`applyImport`).
    const load = beginLoad(`Reading ${file.name}`, [
      { id: 'unpack', label: `Unpacking (${(file.size / (1024 * 1024)).toFixed(1)} MB)`, weight: 1 },
    ], 'fullscreen', { showAfterMs: 150 });
    try {
      load.step('unpack').start('off-thread');
      const bundle = await importBundleJob(file);
      load.step('unpack').done();
      setPendingBundle(bundle);
    } catch (err) {
      Logger.error('Failed to read project bundle: ' + err, 'Studio');
    } finally {
      load.finish();
    }
  };

  // Run the chosen import under the full loading screen. Every mode ends in a reload, after which the
  // startup splash carries the finished steps on; a declined confirm or a failure closes it again.
  const applyImport = async (title: string, steps: LoadStepSpec[], confirm: string | null,
                             apply: () => Promise<boolean>) => {
    // The unsaved-work question first: the loading screen would sit on top of its dialog.
    if (confirm && !(await confirmDiscard(confirm))) return;
    const load = beginLoad(title, steps);
    let leaving = false;
    try {
      leaving = await apply();
      if (leaving) setPendingBundle(null);
    } catch (err) {
      Logger.error(`Import failed: ${err}`, 'Studio');
    } finally {
      if (!leaving) load.finish();
    }
  };
  const bundleName = (b: NonNullable<typeof pendingBundle>) => b.manifest.projectName || 'project';
  // The desktop: an imported project becomes a folder, so "New project" first asks where it goes.
  const folderProject = !!folderSession();
  const [zipTarget, setZipTarget] = useState<BundleData | null>(null);

  // Close the Play target menu when clicking outside it.
  useEffect(() => {
    if (!showTargets) return;
    const onDocClick = (e: MouseEvent) => {
      if (targetsRef.current && !targetsRef.current.contains(e.target as Node)) setShowTargets(false);
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [showTargets]);

  // Publish targets embed all assets: buildGameData with useCache=false so textures serialize to base64.
  // Split into two reported phases: serializing the scene (embedding every texture), then the build itself
  // (script obfuscation, asset packing, zipping), which runs in the project worker.
  const runPublish = async (
    title: string,
    ship: (data: any, icons: GameIconFiles | null, splash: SplashFiles, onProgress: (detail: string) => void, credits: string) => Promise<string>,
  ) => {
    setPublishing(title);
    const task = startTask({ title, steps: ['Serializing scene', 'Building & writing files'] });
    try {
      if (!editorScene) throw new Error('No scene to publish');

      // Who the application is (Options ▸ Project ▸ Published application). A project from before it had an app id of
      // its own keeps the one its installers were always given, frozen now so that renaming the application later
      // cannot change it.
      const appId = resolveAppId(projectSettings, projectName);
      if (!projectSettings.identity.appId)
        setProjectSettings(prev => (prev.identity.appId ? prev : { ...prev, identity: { ...prev.identity, appId } }));
      const game = { name: gameName || 'Cleo Game', version: projectSettings.identity.version, appId };
      // The graphics API the application runs on (Options ▸ Project ▸ Published application): "same as Studio" is the
      // one this Studio was set to run on (Options ▸ Engine ▸ Renderer), as it is now.
      const chosen = publishGraphicsOf(projectSettings.publish);
      const graphicsBackend = chosen === 'editor' ? readBackendPreference() : chosen;

      task.setStep(0, { status: 'running', detail: 'Embedding textures' });
      let data: any;
      try {
        // Multi-scene application data: the open scene from the live editor (unsaved edits included), every other
        // scene loaded + re-resolved against the current libraries, textures embedded once. Scripts can
        // switch scenes at runtime via App.loadScene.
        data = await buildMultiSceneGameData({
          mainSceneId, openSceneId, scenes: sceneList,
          liveScene: editorScene, liveScripts: scripts,
          // `rigs` is load-bearing: publish flattens each shipped animation's rig back into `sourceSkin`,
          // and without the table here every animation carrying only a `rigId` ships unretargetable.
          // Controllers, masks, poses and fields re-embed state machines in every scene that ships (see
          // `reembedMachine`); `poseAssets` also carries clip pose offsets into the published application.
          // `particleSystems` lets the resync refresh a CLOSED scene's embedded effects before it ships —
          // the application itself needs no library, the copies ride inside the scenes. `sequences` does the same for
          // a closed scene's cinematics.
          libs: { materials, models, templates, terrainMaterials, scripts: scriptAssets, tilesets, aiBrains, animations, rigs,
            animControllers, boneMasks, poseAssets, animationFields, particleSystems, spriteEffects, sequences, surfaces, faces, musicAssets, dialogueAssets, spriteAnimAssets },
          scriptAssets,
          // Script modules: each script's project path, so the build ships what the scripts import.
          scriptPaths,
          liveDimension: sceneDimension,
          settings: renderSettings(),
          // Written once at the top level of the build, never inside a scene: bindings are project-wide.
          input: inputMap,
          audio: audioSettings,
          // Engine runtime + window options (Options ▸ Engine / Project ▸ General), into `config`.
          projectSettings,
          // What this session drew, so the published application can build those pipelines up front. The more of
          // the application was played (Play or Simulate) before publishing, the more of them there are.
          pipelines: instance?.renderer.pipelineRecipes(),
          game,
          graphicsBackend,
          // The application uses a feature the project leaves out (Project ▸ Features): ask. Turning one back on is
          // for good, as if done in Project ▸ Features.
          onDisabledFeatureUse: uses => new Promise<string[] | null>(resolve => {
            setFeatureCheck({ uses, answer: enable => {
              setFeatureCheck(null);
              if (enable?.length) setProjectSettings(prev => ({ ...prev, features: { ...prev.features, disabled: prev.features.disabled.filter(id => !enable.includes(id)) } }));
              resolve(enable);
            } });
          }),
        });
      } catch (e: any) {
        task.setStep(0, { status: 'failed', error: String(e?.message ?? e) });
        throw e;
      }
      task.setStep(0, { status: 'done' });

      task.setStep(1, { status: 'running', detail: 'Obfuscating scripts, packing assets' });
      let message: string;
      try {
        // The application's icon, made from its image (gameIcons.ts): none keeps the default one.
        const icon = await gameIconFiles(projectSettings.identity.icon, textures);
        for (const warning of icon.warnings) Logger.warn(warning, 'Publish');
        // The splash the page opens with (Options ▸ Project ▸ Published application ▸ Splash and loading): the
        // application's name and version in Cleo's look, or the project's, and the images it shows.
        const splash = await splashFiles(projectSettings, game, textures);
        for (const warning of splash.warnings) Logger.warn(warning, 'Publish');
        // CREDITS.txt: who made the downloaded assets the built application names, and their licenses
        // (assetSources/credits.ts). Read from the application data itself, before the packer turns it into game.bin.
        const libs = { models, materials, textures };
        const credits = creditsText(sourceCredits(libs, collectPublishedAssetIds(data, libs)), game);
        // The build says what it is on (compressing textures can take a while the first time), under this step.
        message = await ship(data, icon.files, splash.files, detail => task.setStep(1, { status: 'running', detail }), credits);
      } catch (e: any) {
        task.setStep(1, { status: 'failed', error: String(e?.message ?? e) });
        throw e;
      }
      task.setStep(1, { status: 'done', detail: message });
      Logger.info(message, 'Publish');
    } catch (e: any) {
      if (e instanceof PublishCanceledError) Logger.info('Publish canceled', 'Publish');
      else Logger.error(`Publish failed: ${e?.message || e}`, 'Publish');
    } finally {
      task.finish();
      setPublishing(null);
    }
  };

  // The application's name: Options ▸ Project ▸ Published application ▸ Title, else the project name. A native publish
  // saves into a folder of this name; the browser download is a slug of it.
  const gameName = projectSettings.publish.title.trim() || projectName.trim();
  const publishTo = (target: PublishTarget) => target === 'web'
    ? runPublish('Publishing web build',
      (data, icons, splash, onProgress, credits) => publishWeb(data, gameName || undefined, { icons, splash, onProgress, credits }))
    : runPublish(target === 'installer' ? 'Publishing desktop installer' : 'Publishing desktop build',
      (data, icons, splash, onProgress, credits) => publishDesktop(data, {
        installer: target === 'installer', name: gameName || undefined, window: projectSettings.publish,
        savesFolder: resolveSaveFolder(projectSettings, projectName),
        appId: data.game?.appId, version: data.game?.version,
      }, { icons, splash, onProgress, credits }));

  // Every publish opens on its settings first (publish/PublishSettingsModal.tsx): the Published application options,
  // checked, for the developer to accept or stop. Accepting builds from the NEXT render (publishGo), so the build reads
  // the settings as the window left them (a title typed there names the application), not as they were when the menu
  // was clicked.
  const [publishAsk, setPublishAsk] = useState<PublishTarget | null>(null);
  const [publishGo, setPublishGo] = useState<PublishTarget | null>(null);
  useEffect(() => {
    if (!publishGo) return;
    setPublishGo(null);
    void publishTo(publishGo);
  }, [publishGo]); // eslint-disable-line react-hooks/exhaustive-deps -- this render's publishTo is the point
  // The agent's project {section:"publish", build} opens the same window, for the user to accept or stop.
  useEffect(() => {
    const onAgent = (e: Event) => {
      const target = (e as CustomEvent<{ target: PublishTarget }>).detail?.target;
      if (target === 'web' || target === 'desktop' || target === 'installer') setPublishAsk(target);
    };
    window.addEventListener('cleo:agent-publish', onAgent);
    return () => window.removeEventListener('cleo:agent-publish', onAgent);
  }, []);
  const onPublishWeb = () => setPublishAsk('web');
  const onPublishDesktop = (installer: boolean) => setPublishAsk(installer ? 'installer' : 'desktop');

  // Play in window. The window opens inside this click (a web popup needs its user activation) and the
  // build follows; pressed while a window application runs, Play resumes it or brings its window forward.
  const windowActive = windowSession.active;
  const windowSize = () => ({
    width: projectSettings.publish.width, height: projectSettings.publish.height,
    title: projectSettings.publish.title.trim() || projectName.trim() || 'Cleo Game',
  });
  // Stopped in the script debugger (a breakpoint, an exception): Play continues it.
  const debugStopped = windowActive && debugSession.phase === 'paused';
  const debugFrame = debugSession.paused?.frames[debugSession.selectedFrame];
  // Or stopped in VS Code's (Debug scripts with ▸ VS Code): Play lets it go, as VS Code's Continue does.
  const vscodeStopped = windowActive && !!windowSession.sessionId && vscodeDebug.stopped.includes(windowSession.sessionId);
  // Until the project (or a scene, an import) has opened, Studio's scene is not the project's yet: a new
  // application would play the empty boot scene. Only STARTING one waits (playGate.ts); a running application is never
  // held.
  const load = useLoad();
  const openingReason = playBlockedReason({ sceneReady: isSceneReady, openSceneId, load });
  const startBlocked = !!openingReason && !windowActive && playState === 'stopped';
  const onPlay = () => {
    if (debugStopped) { scriptDebugger().resume(); return; }
    if (vscodeStopped && windowSession.sessionId) { void releaseVsCode(windowSession.sessionId); return; }
    if (startBlocked) return;
    if (windowActive) {
      if (windowSession.status === 'paused') windowPlay().resume();
      else windowPlay().start(buildWindowPlayData, windowSize());
      return;
    }
    // A session in Studio (a paused one resumes through here) keeps Studio's Play, whatever the target.
    if (playTarget === 'window' && playState === 'stopped') windowPlay().start(buildWindowPlayData, windowSize());
    else startPlay();
  };

  const onSimulate = () => { if (!startBlocked) startSimulate(); };

  const onStop = () => { if (windowActive || windowSession.status === 'failed') windowPlay().stop(); else stopPlay(); };

  const onPause = () => { if (windowActive) windowPlay().pause(); else pausePlay(); };

  const onRestart = () => { if (!openingReason) windowPlay().restart(buildWindowPlayData); };

  const inEditorSession = playState !== 'stopped';
  // Play's own state, which its segment (Play and the target chevron) draws for both halves.
  const playLit = windowActive ? windowSession.status === 'running' : playState === 'playing';
  const playDisabled = startBlocked || (windowActive ? false : (playState === 'playing' || sessionKind === 'simulate'));
  const targetDisabled = windowActive || inEditorSession;
  const windowBusy = windowSession.status === 'building' || windowSession.status === 'starting' || windowSession.rebuilding;
  const windowLabel =
    vscodeStopped ? 'Stopped in VS Code'
    : debugStopped ? `Stopped · ${debugFrame?.moduleId ? scriptLocationLabel({ url: scriptSourceUrl(debugFrame.moduleId), line: debugFrame.line }) : 'engine code'}`
    : windowSession.rebuilding ? 'Rebuilding…'
    : windowSession.status === 'building' ? 'Building…'
    : windowSession.status === 'starting' ? 'Starting…'
    : windowSession.status === 'paused' ? `Paused${windowSession.scene ? ` · ${windowSession.scene}` : ''}`
    : windowSession.status === 'running' ? `In window${windowSession.scene ? ` · ${windowSession.scene}` : ''}`
    : windowSession.status === 'failed' ? 'Failed'
    : '';


  // View ▸ Reload Studio. The unsaved work is kept and comes back with the page (features/recovery), so nothing is
  // asked; with recovery off it is asked in Studio's own dialog. Either way reloaded with the page's guard stood
  // down, so the desktop shell's unload confirm does not ask again.
  const reloadStudio = async () => {
    if (await flushRecovery() || await confirmDiscard('Reloading Studio')) reloadDiscarding();
  };

  const stopped = playState === 'stopped';
  const menus: MenuSpec[] = [
    {
      id: 'file', label: 'File', items: [
        { kind: 'item', label: 'Save', icon: <SaveIcon />, shortcut: 'Ctrl+S', title: saveTitle,
          disabled: saving || !activeDirty, onSelect: () => void saveActiveTab() },
        { kind: 'item', label: `Save All${dirtyCount > 0 ? ` (${dirtyCount})` : ''}`, icon: <SaveIcon />, shortcut: 'Ctrl+Shift+S',
          title: 'Save every asset with unsaved changes', disabled: saving || dirtyCount === 0, onSelect: () => void saveAll() },
        { kind: 'separator' },
        { kind: 'item', label: 'New 3D Scene', icon: <img src={iconFor('scene')} className='h-3.5 w-3.5' alt='' draggable={false} />,
          title: 'Create a new 3D scene asset: a sun to light it, the free-fly view', disabled: !stopped, onSelect: () => void createScene(undefined, '3D') },
        // A 2D project's scene: a Camera 2D at the project's pixels per unit, drawn as 2D from the first frame.
        ...(features.isOn('world2d') ? [{ kind: 'item' as const, label: 'New 2D Scene', icon: <img src={iconFor('scene')} className='h-3.5 w-3.5' alt='' draggable={false} />,
          title: "Create a new 2D scene asset: a Camera 2D at the project's pixels per unit, the 2D view", disabled: !stopped, onSelect: () => void createScene(undefined, '2D') }] : []),
      ],
    },
    {
      id: 'edit', label: 'Edit', items: [
        { kind: 'item', label: history.canUndo && history.undoLabel ? `Undo ${history.undoLabel}` : 'Undo', icon: <UndoGlyph />,
          shortcut: 'Ctrl+Z', disabled: !history.canUndo || isPlayMode, onSelect: history.undo },
        { kind: 'item', label: history.canRedo && history.redoLabel ? `Redo ${history.redoLabel}` : 'Redo', icon: <RedoGlyph />,
          shortcut: 'Ctrl+Shift+Z', disabled: !history.canRedo || isPlayMode, onSelect: history.redo },
        { kind: 'separator' },
        ...nodeActions.editMenuEntries(),
        { kind: 'separator' },
        { kind: 'item', label: 'Delete', icon: <DeleteIcon />, shortcut: chordLabel('delete'), title: 'Delete the selected node',
          disabled: !selectedNode || isPlayMode, onSelect: () => eventEmitter.emit('DELETE_SELECTED') },
        { kind: 'separator' },
        { kind: 'item', label: 'Previous Selection', shortcut: chordLabel('selectionBack'), title: 'Select again what was selected before',
          disabled: isPlayMode || !canStepSelection(-1), onSelect: () => stepSelectionRef.current(-1) },
        { kind: 'item', label: 'Next Selection', shortcut: chordLabel('selectionForward'), title: 'Forward again, after Previous Selection',
          disabled: isPlayMode || !canStepSelection(1), onSelect: () => stepSelectionRef.current(1) },
      ],
    },
    {
      id: 'view', label: 'View', items: [
        { kind: 'item', label: 'Command Palette…', shortcut: chordLabel('commandPalette'),
          title: 'Find any command, action or node to add by typing part of its name', onSelect: () => setPaletteOpen(true) },
        { kind: 'separator' },
        { kind: 'item', label: 'Frame Selected', icon: <FrameIcon />, shortcut: chordLabel('frame'),
          title: 'Bring the selected node to the middle of the view being edited, keeping the camera\'s direction',
          disabled: !canFrame, onSelect: frameSelected },
        { kind: 'item', label: 'Frame All', icon: <FrameIcon />, shortcut: chordLabel('frameAll'),
          title: 'Bring everything in the scene into the view being edited, keeping the camera\'s direction',
          disabled: !canFrameAll, onSelect: frameEverything },
        { kind: 'submenu', label: 'Saved Views', icon: <SavedViewsIcon />, disabled: !canViews,
          title: canViews ? 'The Studio camera views kept for this scene or template' : 'Open a scene or template, and stop playing',
          items: [
            ...(keptViews.length
              ? keptViews.map(n => ({
                kind: 'item' as const, label: `View ${n}`, shortcut: String(n),
                title: `Glide the Studio camera to view ${n}`, onSelect: () => { recallView(instance, viewScope, n); },
              }))
              : [{ kind: 'item' as const, label: 'No saved views', disabled: true,
                title: 'Ctrl+1..9 in the viewport keeps the camera\'s view under that digit', onSelect: () => {} }]),
            { kind: 'separator' as const },
            { kind: 'submenu' as const, label: 'Save Current View', title: 'Keep the Studio camera\'s view under a digit',
              items: [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({
                kind: 'item' as const, label: `View ${n}`, shortcut: `Ctrl+${n}`, checked: keptViews.includes(n),
                title: keptViews.includes(n) ? `Keep this view as view ${n}, in place of the one kept there` : `Keep this view as view ${n}`,
                onSelect: () => { saveView(instance, viewScope, n); },
              })) },
            { kind: 'item' as const, label: 'Clear Saved Views', danger: true, disabled: !keptViews.length,
              title: 'Forget every view kept for this scene or template',
              onSelect: () => { if (viewScope) clearBookmarks(viewScope); } },
          ] },
        { kind: 'separator' },
        { kind: 'item', label: `High-Fidelity Screenshot (${shotSize.width} × ${shotSize.height})`, icon: <ScreenshotIcon />,
          title: screenshotWhy ?? 'Render the view being edited at the highest quality the renderer has, every effect at its most rays and steps, and save it as a PNG',
          disabled: !!screenshotWhy, onSelect: takeScreenshot },
        { kind: 'submenu', label: 'Screenshot Size', icon: <ScreenshotIcon />, disabled: !screenshotMode,
          title: screenshotMode ? "How large High-Fidelity Screenshot renders, in the view's own shape" : 'Only in Scene mode',
          items: SCREENSHOT_SIZES.map(s => {
            const dims = screenshotDims(s.height);
            return {
              kind: 'item' as const, label: `${s.label} (${dims.width} × ${dims.height})`, checked: s.height === screenshotHeight,
              disabled: !dims.fits,
              title: dims.fits ? `Take screenshots at ${dims.width} × ${dims.height}` : 'Larger than this GPU can render in one picture',
              onSelect: () => setScreenshotHeight(s.height),
            };
          }) },
        { kind: 'separator' },
        { kind: 'item', label: 'Reset Layout', icon: <LayoutIcon />,
          title: 'Restore the default panel layout of the mode being edited. Every other mode keeps its own',
          disabled: !stopped, onSelect: () => eventEmitter.emit('RESET_DOCK_LAYOUT') },
        // The desktop app has no Ctrl+R (app-kit/desktop/main.js): a stray press threw the page away. A browser
        // has its own reload, so the item is the desktop's.
        ...(desktop ? [
          { kind: 'separator' as const },
          { kind: 'item' as const, label: 'Reload Studio', icon: <ReloadIcon />,
            title: 'Reload Studio and reopen this project. Unsaved changes come back with it, still unsaved',
            onSelect: () => void reloadStudio() },
        ] : []),
      ],
    },
    {
      id: 'project', label: 'Project', items: [
        // A folder project: the folder is the project; these reach it from here.
        ...(folderProject ? [
          { kind: 'item' as const, label: 'Open Folder…', icon: <OpenFolderIcon />, title: 'Open a project folder (one holding project.cleo): a clone, a copy from another machine',
            disabled: !stopped, onSelect: () => void openFolderDialog() },
          { kind: 'item' as const, label: 'Show Project Folder', icon: <RevealFolderIcon />, title: 'Show this project\'s folder in the file manager',
            onSelect: () => void showProjectFolder() },
          { kind: 'item' as const, label: 'Open in Code Editor', icon: <CodeEditorIcon />, title: 'Open this project\'s folder in VS Code (or the editor chosen in Options ▸ Studio ▸ Scripts)',
            onSelect: () => void openProjectInCodeEditor() },
          { kind: 'separator' as const },
        ] : []),
        { kind: 'submenu', label: 'Import', icon: <ImportIcon />, title: 'Bring a project into Studio', disabled: libEdit, items: [
          { kind: 'item', label: 'Project (.zip)…', icon: <ArchiveIcon />, title: 'Import a project .zip: a new project, or replace or merge this one',
            onSelect: () => importInput.current?.click() },
        ] },
        // Disabled only when nothing in it can run: the command palette skips a disabled submenu's items.
        { kind: 'submenu', label: 'Export', icon: <ExportIcon />, title: 'Write the project or the open scene out of Studio',
          disabled: libEdit && !editorScene, items: [
          { kind: 'item', label: 'Project (.zip)', icon: <ArchiveIcon />, title: 'Export the whole project (scenes, assets, textures) to a .zip',
            disabled: libEdit, onSelect: () => void onExport() },
          { kind: 'item', label: 'Scene as glTF…', icon: <span className='inline-block w-3.5 h-3.5'><ModelIcon /></span>, title: 'Save the open scene as a .glb, for another tool to open',
            disabled: !editorScene, onSelect: () => { if (editorScene) void exportSceneAsGlb(editorScene, sceneList.find(s => s.id === openSceneId)?.name ?? activeTab.title, materials) } },
        ] },
        { kind: 'separator' },
        { kind: 'item', label: 'Features…', icon: <FeaturesIcon />, title: "Choose the engine features this project's applications ship with: presets for 2D, 3D and more",
          disabled: !stopped, onSelect: () => setShowFeatures(true) },
        { kind: 'item', label: 'Addons…', icon: <AddonsIcon />, title: 'Turn editor addons on or off for this project, such as the AI agents of the Agent window',
          disabled: !stopped, onSelect: () => setShowAddons(true) },
        { kind: 'separator' },
        { kind: 'submenu', label: 'Publish', icon: <PublishIcon />, title: 'Publish an optimized build of your application',
          disabled: !!publishing || libEdit, items: [
            { kind: 'item', label: 'Web (HTML)', icon: <WebIcon />,
              title: desktop ? 'Write index.html, game.js, game.bin and its packs to a folder' : 'Download a .zip of the application',
              onSelect: () => void onPublishWeb() },
            { kind: 'item', label: 'Desktop (Electron)', icon: <DesktopIcon />, disabled: !desktop,
              title: desktop ? 'Runnable Electron application folder' : 'Only available in the desktop app',
              onSelect: () => void onPublishDesktop(false) },
            ...(desktop ? [{ kind: 'item' as const, label: 'Desktop installer', icon: <InstallerIcon />,
              title: 'Package a native installer (electron-builder)', onSelect: () => void onPublishDesktop(true) }] : []),
          ] },
      ],
    },
    {
      id: 'help', label: 'Help', items: [
        { kind: 'item', label: 'Documentation', icon: <span className='inline-block w-3.5 h-3.5'><BookIcon /></span>, shortcut: 'F1',
          onSelect: openDocumentation },
        { kind: 'item', label: "What's This?", icon: <span className='inline-block w-3.5 h-3.5'><WhatsThisIcon /></span>, shortcut: 'Shift+F1',
          onSelect: startWhatsThis },
        { kind: 'separator' },
        { kind: 'item', label: 'Keyboard Shortcuts…', icon: <KeyboardIcon />, onSelect: () => setHelpDialog('shortcuts') },
        // Desktop Studio updates itself (app-kit/desktop/desktopUpdater.js); a check otherwise runs a little
        // after launch and every few hours. Disabled in a build that does not update (unpackaged, a Linux non-AppImage).
        ...(getUpdaterBridge() ? [{ kind: 'item' as const, label: 'Check for Updates…', icon: <span className='inline-block w-3.5 h-3.5'><UpdateIcon /></span>,
          title: updater.status === 'disabled' ? 'This build does not update itself (a development build, or not an installed copy)' : 'Look for a newer Cleo Engine on GitHub now',
          disabled: updater.status === 'disabled' || updater.status === 'checking', onSelect: () => void onCheckForUpdates() }] : []),
        { kind: 'item', label: 'About Cleo Engine…', icon: <InfoIcon />, onSelect: () => setHelpDialog('about') },
      ],
    },
  ];

  /** What the command palette offers, built as it opens: the menus, the selection's actions, the Add catalog, switches. */
  const paletteCommands = (): PaletteCommand[] => {
    const out: PaletteCommand[] = [];
    for (const m of menus) out.push(...commandsFromMenu(m.label, m.items));
    // The selected node first: it is the one the menu's rows act on alone (and what Align lines the others up with).
    const targets = actionTargets(selectedNode);
    const ordered = selectedNode ? [selectedNode, ...targets.filter(id => id !== selectedNode)] : targets;
    if (ordered.length && !isPlayMode) out.push(...commandsFromMenu('Selection', nodeActions.nodeEntries(ordered)));
    const editing = !isPlayMode && (editorMode === 'scene' || editorMode === 'template');
    const root = nodeActions.treeRoot;
    if (editing && root && editorScene) {
      const selected = selectedNode ? editorScene.getNodeById(selectedNode) : null;
      const parent = selected ?? root;
      // What the Add palette offers in this view: no 3D-only node in the 2D view, nor 2D-only in the 3D one.
      for (const item of ADD_ITEMS) {
        if (!features.isOn(featureOfAddItem(item.id)) || !offeredIn(item, viewDimension)) continue;
        const category = ADD_CATEGORIES.find(c => c.value === addItemCategory(item, viewDimension))?.label ?? 'Add';
        out.push({
          id: `add/${item.id}`, label: item.label, path: `Add ▸ ${category}`,
          title: `A new ${item.label} under "${parent === root ? 'the root' : parent.name}"`,
          run: () => {
            void addItemTo(item, parent, { editorScene, eventEmitter, treeRoot: root, copiesLock: copyLockApplies(editorMode, editingTemplate),
                                           dimension: viewDimension, twoD: twoDOf(projectSettings) })
              .then(node => { noteAdded(item.id); if (parent === root) placeAtViewCentre(node, parent, item); })
              .catch(err => console.error(err));
          },
        });
      }
    }
    const gizmo = 'Gizmo';
    // Only where the viewport shows the gizmo's toolbar: in UI, landscape or options mode they would act on nothing.
    if (!GIZMO_HIDDEN_MODES.includes(editorMode)) out.push(
      { id: 'g/move', label: 'Move', path: gizmo, shortcut: chordLabel('gizmoMove'), run: () => setGizmoMode('position') },
      { id: 'g/rotate', label: 'Rotate', path: gizmo, shortcut: chordLabel('gizmoRotate'), run: () => setGizmoMode('rotation') },
      { id: 'g/scale', label: 'Scale', path: gizmo, shortcut: chordLabel('gizmoScale'), run: () => setGizmoMode('scale') },
      { id: 'g/world', label: 'World axes', path: gizmo, run: () => setGizmoSpace('world') },
      { id: 'g/local', label: "The node's own axes", path: gizmo, run: () => setGizmoSpace('local') },
      { id: 'g/pivot', label: prefs.gizmoPivot === 'center' ? 'Pivot on the last node clicked' : 'Pivot at the middle of the selection',
        path: gizmo, run: () => editorPrefsStore.set({ gizmoPivot: prefs.gizmoPivot === 'center' ? 'active' : 'center' }) },
      { id: 'g/surface', label: prefs.surfaceSnap ? 'Surface snap off' : 'Surface snap on', path: gizmo,
        title: "The Move gizmo's centre drops what it drags onto the surface under the pointer",
        run: () => editorPrefsStore.set({ surfaceSnap: !prefs.surfaceSnap }) },
    );
    if (activeTab.kind === 'scene' && !isPlayMode) {
      // The same modes the mode selector offers: Landscape or Tilemap by the scene's dimension, and none whose feature
      // the project leaves out.
      const modes: [EditorMode, string][] = [['scene', 'Scene'], sceneDimension === '2D' ? ['tilemap', 'Tilemap'] : ['landscape', 'Landscape'], ['ui', 'UI'], ['options', 'Options']];
      for (const [mode, label] of modes) {
        if (!features.isOn(featureOfMode(mode))) continue;
        out.push({ id: `mode/${mode}`, label, path: 'Mode', run: () => setEditorMode(mode) });
      }
      // Tilemap's or Landscape's tools, while that mode is open.
      out.push(...modeToolCommands(editorMode));
      out.push({ id: 'opt/keyboard', label: 'Keyboard shortcuts', path: 'Options ▸ Studio',
        title: 'Change the keys of Studio\'s shortcuts', run: () => {
          setOptionsPage('editor', 'keyboard');
          setEditorMode('options');
          // Once Options' panels are up: its Studio tab, on the Keyboard page.
          window.setTimeout(() => eventEmitter.emit('FOCUS_DOCK_PANEL', 'optionsEditor'), 300);
        } });
    }
    if (activeTab.kind === 'template' && !isPlayMode) {
      // A template tab's own modes, as its mode selector offers them.
      const modes: [EditorMode, string][] = [['scene', 'Scene'], ['ui', 'UI']];
      for (const [mode, label] of modes) {
        if (features.isOn(featureOfMode(mode))) out.push({ id: `mode/${mode}`, label, path: 'Mode', run: () => setEditorMode(mode) });
      }
    }
    return out;
  };

  return (
    <Topbar>
      <div className='flex items-center gap-1 h-full px-1.5 min-w-0'>
        {/* The projects: switch, create or delete them. Never gated by the active tab: which project you
            are in is not an editing mode. */}
        <LogoButton src={LOGO} title={`Projects${projectName ? ` (${projectName})` : ''}: switch, create or delete projects`}
                    onClick={() => setShowProjects(true)} />
        {showProjects && <ProjectsModal onClose={() => setShowProjects(false)} />}
        <AppMenuBar menus={menus} />
        {paletteOpen && <CommandPalette commands={paletteCommands()} onClose={() => setPaletteOpen(false)} />}
        {/* Read by Project ▸ Import ▸ Project (.zip)…: a file picker needs an input to open. */}
        <input ref={importInput} className="hidden" type='file' accept='.zip' id='load-project-file' name='file' onChange={(e) => { onImport(e.target.files); e.currentTarget.value = ''; }} />
        {/* The save's outcome, a publish under way and the agent link are the bottom bar's (StudioStatusBar). */}
        {/* A folder project's folder, only when it needs attention (changed on disk, unreadable files, a refused write). */}
        <FolderStatusChip />
        {/* The bundle is dropped only once the import commits. New project and Merge ask about
            unsaved work first (see bundleImport), and a declined confirm leaves this modal up so the
            choice can be made again rather than dumping the user back into Studio. A successful
            import reloads the page, so nothing here has to clean up after it. */}
        {pendingBundle && (
          <ImportBundleModal
            bundle={pendingBundle}
            onCancel={() => setPendingBundle(null)}
            newProjectOnly={folderProject}
            onNewProject={() => { if (folderProject) { setZipTarget(pendingBundle); setPendingBundle(null); return; } void applyImport(`Importing ${bundleName(pendingBundle)}`,
              [{ id: 'project', label: 'Creating project', weight: 1 }, ...IMPORT_WRITE_STEPS],
              'Switching to the imported project', () => applyBundleAsNewProject(pendingBundle, undefined, true)); }}
            onReplace={() => { void applyImport(`Importing ${bundleName(pendingBundle)}`, IMPORT_WRITE_STEPS,
              null, () => applyBundleReplace(pendingBundle)); }}
            onMerge={() => { void applyImport(`Merging ${bundleName(pendingBundle)}`, IMPORT_WRITE_STEPS,
              'Merging into this project', () => applyBundleMerge(pendingBundle, true)); }}
          />
        )}
        {zipTarget && (
          <LocationModal title={`Import ${bundleName(zipTarget)}`} name={bundleName(zipTarget)} confirmLabel='Import'
            onDone={result => {
              const bundle = zipTarget;
              setZipTarget(null);
              if (!result || !bundle) return;
              void applyImport(`Importing ${result.name}`, [], 'Switching to the imported project',
                () => installBundleToFolder(bundle, result.root, result.name, { gitInit: result.gitInit, npmInstall: result.npmInstall }));
            }} />
        )}
        {showFeatures && <ProjectFeaturesModal onClose={() => setShowFeatures(false)} />}
        {showAddons && <AddonsModal onClose={() => setShowAddons(false)} />}
        {publishAsk && <PublishSettingsModal target={publishAsk}
          onAnswer={ok => { const target = publishAsk; setPublishAsk(null); if (ok) setPublishGo(target); }} />}
        {featureCheck && <FeatureCheckModal uses={featureCheck.uses} onAnswer={featureCheck.answer} />}
        {showMultiplayer && <MultiplayerModal onClose={() => setShowMultiplayer(false)} build={buildWindowPlayData} size={windowSize} />}
        {helpDialog === 'shortcuts' && (
          // What is open decides the tables: the tab's or mode's own keys first, then those that work everywhere.
          <ShortcutsDialog {...shortcutsFor(editorMode)} onClose={() => setHelpDialog(null)} />
        )}
        {helpDialog === 'about' && (
          <AboutDialog appName='Cleo Engine' version={VERSION_LABEL} logo={LOGO}
                       lines={['The Cleo Studio, with Cleo Creator.']} changelog={APP_CHANGELOG}
                       footer={<UpdateStatusLine appName='Cleo Engine' />} onClose={() => setHelpDialog(null)} />
        )}
      </div>
      <div className='relative flex items-center h-full gap-1.5' ref={targetsRef}>
        <div className='flex items-center rounded-md overflow-hidden border border-fg/10 my-[2px]'>
          {/* Never gated by the active tab. Play runs the application scene from anywhere: startPlay switches to
              the scene tab itself, and Stop returns to the tab you pressed it from. Play in window builds
              from the scene tab's scene whichever tab is in front, and never leaves it. */}
          {/* Play and where it runs share one segment, [ Play ▾ | … ]: the chevron sits against the play
              mark, with no divider. They are still two buttons, so the mark plays and the chevron opens the
              menu. The frame carries Play's fill and dimming for both, so a running application lights the whole
              segment; a chevron that is fixed while Play is not dims only its own mark. */}
          <div className={cn('flex border-r border-fg/10', playLit ? 'bg-success' : 'bg-control', playDisabled && 'opacity-40')}>
            <Transport
              paired className='w-[22px] justify-end'
              title={startBlocked ? openingReason!
                : debugStopped ? 'Continue — the application is stopped in the script debugger (F8)'
                : vscodeStopped ? 'Continue — the application is stopped in VS Code'
                : windowActive
                ? (windowSession.status === 'paused' ? 'Resume the application in its window' : 'Bring the application window forward')
                : playTarget === 'window' && playState === 'stopped' ? 'Play in window — the application runs in a window and a process of its own' : 'Play'}
              disabled={playDisabled}
              active={playLit}
              activeClass='bg-success hover:bg-success text-fg'
              accent='hover:text-success' onClick={() => onPlay()}
            >
              {windowActive || (playTarget === 'window' && playState === 'stopped') ? <PlayWindowIcon /> : <PlayGlyph />}
            </Transport>
            {/* Where Play runs. Fixed while an application runs, either way. */}
            <Transport
              paired className={cn('w-[14px] justify-end [&>svg]:-ml-[2px]', !playDisabled && 'disabled:text-dim')}
              title='Where Play runs: in Studio, or in a window of its own'
              disabled={targetDisabled}
              active={showTargets} activeClass='bg-control-hover text-fg'
              accent='hover:text-fg' onClick={() => setShowTargets(v => !v)}
            >
              <ChevronDownIcon />
            </Transport>
          </div>
          {/* Play without control: physics, AI and scripts run on a throwaway copy, watched through the
              Studio camera. Stop puts the scene back exactly as it was. */}
          <Transport
            title={startBlocked ? openingReason! : 'Simulate — run physics, AI and scripts, viewed from the Studio camera'}
            disabled={startBlocked || windowActive || playState === 'simulating' || sessionKind === 'play'}
            active={playState === 'simulating'} activeClass={cn(ACTIVE_TINT, 'ring-0 bg-accent/40 hover:bg-accent/45')}
            accent='hover:text-primary' onClick={() => onSimulate()}
          >
            <SimulateGlyph />
          </Transport>
          <Transport
            title='Pause'
            disabled={windowActive ? (windowSession.status !== 'running' || debugStopped || vscodeStopped) : (playState === 'paused' || playState === 'stopped')}
            active={windowActive ? windowSession.status === 'paused' : playState === 'paused'}
            activeClass={cn(ACTIVE_TINT, 'ring-0 bg-accent/40 hover:bg-accent/45')}
            accent='hover:text-fg' onClick={() => onPause()}
          >
            <PauseGlyph />
          </Transport>
          <Transport
            title={windowActive ? 'Stop — close the application window' : 'Stop'}
            disabled={!windowActive && windowSession.status !== 'failed' && playState === 'stopped'}
            active={false} activeClass=''
            accent='hover:text-danger' onClick={() => onStop()}
          >
            <StopGlyph />
          </Transport>
          {/* Play in window only: rebuild from what Studio holds now, and reload the window. The application
              that is running keeps going until the new one is ready. */}
          {windowActive && (
            <Transport
              title={openingReason ?? 'Restart — rebuild the application from Studio and reload its window'}
              disabled={windowBusy || !!openingReason}
              active={false} activeClass=''
              accent='hover:text-success' onClick={() => onRestart()}
            >
              <RestartGlyph />
            </Transport>
          )}
        </div>
        {windowLabel && (
          <button
            type='button'
            className={cn('h-[25px] max-w-[220px] truncate rounded px-1.5 text-ui-xs flex items-center gap-1',
              windowSession.status === 'failed' ? 'text-danger-fg hover:bg-control'
                : debugStopped || vscodeStopped ? 'text-warning hover:bg-control'
                : 'text-muted hover:text-fg hover:bg-control')}
            title={windowSession.status === 'failed'
              ? `${windowSession.error ?? 'The application window failed.'} Click to dismiss.`
              : debugStopped ? 'The application is stopped in the script debugger. Click to show the line.'
              : vscodeStopped ? 'The application is stopped at a breakpoint in VS Code. Continue it there, or with Play.'
              : 'The application is running in its own window. Click to bring it forward.'}
            onClick={() => {
              if (windowSession.status === 'failed') windowPlay().stop();
              else if (debugStopped) scriptDebugger().selectFrame(debugSession.selectedFrame);
              else windowPlay().start(buildWindowPlayData, windowSize());
            }}
          >
            {windowBusy && <SpinnerIcon />}
            <span className='truncate'>{windowLabel}</span>
          </button>
        )}
        {showTargets && (
          <div className='absolute left-0 top-[29px] z-50 w-[260px] bg-surface-raised border border-control-hover rounded shadow-lg p-1 text-fg text-ui'>
            <MenuItem className='py-1.5' icon={<PlayEditorIcon />} active={playTarget === 'editor'}
              onClick={() => { writePlayTarget('editor'); setShowTargets(false); }}
              hint='In the viewport. Studio locks until you press Stop.'>
              <span className='font-semibold'>Play in Studio</span>
            </MenuItem>
            <MenuItem className='py-1.5' icon={<PlayWindowIcon />} active={playTarget === 'window'}
              onClick={() => { writePlayTarget('window'); setShowTargets(false); }}
              hint={desktop
                ? 'A window and a process of its own, built as Publish builds it. Keep editing; Restart picks it up.'
                : 'A pop-up window of its own, built as Publish builds it. Keep editing; Restart picks it up.'}>
              <span className='font-semibold'>Play in window</span>
            </MenuItem>
            <MenuItem className='py-1.5' icon={<PlayWindowIcon />}
              onClick={() => { setShowTargets(false); setShowMultiplayer(true); }}
              hint='Online, on this machine: a local host and a window per player, each with its own link and network.'>
              <span className='font-semibold'>Multiplayer…</span>
            </MenuItem>
          </div>
        )}
      </div>
      <ModeSelector />
      <div className='flex items-center h-full px-1.5 gap-1.5'>
        {/* The Agent window's button, while an agent addon (Claude Code, Codex) runs: it opens and closes the window. */}
        <AgentToggleSlot />
        {/* The last thing on the bar: a newer version found, downloading, or waiting for a restart (desktop). */}
        <UpdateButton appName='Cleo Engine' onInstall={restartToUpdate} />
      </div>
    </Topbar>
  )
}
