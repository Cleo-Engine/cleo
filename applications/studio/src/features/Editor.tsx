import { useEffect } from "react";
import { InputSystem, isTextEntryEvent } from "cleo";
import MenuBar from "./MenuBar";
import TabBar from "./TabBar";
import WorkspaceBar from "./characterAnimation/WorkspaceBar";
import DockLayout from "./layout/DockLayout";
import MotionPreference from "./options/MotionPreference";
import ModelImportModal from "./models/ModelImportModal";
import ImageImportModal from "./sprites/ImageImportModal";
import AudioImportModal from "./sound/AudioImportModal";
import ProgressWindow from "@cleo/app-kit/feedback/ProgressWindow";
import BackgroundWorkReporter from "./backgroundWork/BackgroundWorkReporter";
import StudioStatusBar from "./statusBar/StudioStatusBar";
import AnimationImportModal from "./animation/AnimationImportModal";
import NewAnimatorDialog from './characterAnimation/NewAnimatorDialog';
import RigPickerModal from "./animation/RigPickerModal";
import UnsavedSceneModal from "./dialogs/UnsavedSceneModal";
import SourceSignInModal from "./assetSources/SourceSignInModal";
import { StateMachineProvider } from "./animation/StateMachineContext";
import { AnimationFieldProvider } from "./animationField/AnimationFieldContext";
import { TilesetProvider } from "./tileset/TilesetContext";
import { TextureProvider } from "./texture/TextureContext";
import { SoundProvider } from "./sound/SoundContext";
import { AiEditorProvider } from './ai/AiEditorContext';
import { SurfaceEditorProvider } from './surfaces/SurfaceEditorContext';
import { FaceEditorProvider } from './faces/FaceEditorContext';
import { MusicEditorProvider } from './music/MusicEditorContext';
import { DialogueEditorProvider } from './dialogue/DialogueEditorContext';
import { SpriteAnimProvider } from './spriteAnimation/SpriteAnimContext';
import { RigProvider } from './rig/RigContext';
import { ClipProvider } from './clip/ClipContext';
import { ParticleEditorProvider } from './particles/ParticleEditorContext';
import { SpriteEffectEditorProvider } from './spriteEffects/SpriteEffectEditorContext';
import { MotionDatabaseProvider } from './motionDatabase/MotionDatabaseContext';
import { SequenceEditorProvider } from './sequencer/SequenceEditorContext';
import RenderMovieHost from './sequencer/movie/RenderMovieHost';
import { HistoryProvider, useHistory } from "./HistoryContext";
import DimensionSwitchModal from "./dialogs/DimensionSwitchModal";
import { useDocument } from "./DocumentContext";
import { useAssetLibrary } from "./AssetLibraryContext";
import { groupTabStrip } from "../utils/animationWorkspace";
import { AddonHost, AddonSlot } from "./addons/AddonHost";

// Ctrl/Cmd+S saves the active tab, Ctrl/Cmd+Shift+S saves everything. Bound on the window (capture phase)
// so it fires wherever focus is — including inside the Monaco script editor, which handles Ctrl+S itself
// and would otherwise swallow it.
function useSaveShortcuts() {
  const { saveActiveTab, saveAll, saveTabs, tabs, activeTabId, dirtyTabs } = useDocument();
  const { rigs, animations, animationFields, motionDatabases } = useAssetLibrary();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 's' || !(e.ctrlKey || e.metaKey)) return;
      // An application playing owns the keyboard (its input system cancels the browser's Ctrl+S too): not a save.
      if (InputSystem.instance.preventDefault) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) { void saveAll(); return; }
      // Inside a Character Animation workspace the document is the whole workspace, so Save covers every
      // unsaved part of it — the same as its Save button.
      const ws = groupTabStrip(tabs, { rigs, animations, animationFields, motionDatabases })
        .find(en => en.type === 'workspace' && en.memberIds.includes(activeTabId));
      const dirty = ws?.type === 'workspace' ? ws.memberIds.filter(id => dirtyTabs[id]) : [];
      if (ws?.type === 'workspace' && dirty.length) void saveTabs(dirty, `Saving ${ws.title}`);
      else void saveActiveTab();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [saveActiveTab, saveAll, saveTabs, tabs, activeTabId, dirtyTabs, rigs, animations, animationFields]);
}

/**
 * Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z (or Ctrl+Y) redoes. NOT capture-phase, unlike useSaveShortcuts:
 * undo must leave text fields and the code editor alone so typing keeps its own history.
 */
function useUndoShortcuts() {
  const { undo, redo } = useHistory();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      if (isTextEntryEvent(e)) return;
      if (InputSystem.instance.preventDefault) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo();
      else undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo]);
}

/**
 * The shell's contents. Split out from `Editor` because it sits INSIDE HistoryProvider, and a component
 * cannot consume a context it provides itself.
 */
function Shell() {
  useSaveShortcuts();
  useUndoShortcuts();
  return (
    <AddonHost>
    <div className="flex flex-col h-full w-full overflow-hidden">
      <MenuBar />
      <div className="flex flex-col flex-1 min-w-0 min-h-0">
      {/* Each authoring session wraps the whole dock so its panels keep the working copy wherever the
          user drags them. Only one is ever live at a time — each keys off the active tab. */}
      <StateMachineProvider>
        <AnimationFieldProvider>
          <TilesetProvider>
            <TextureProvider>
              <SoundProvider>
                <AiEditorProvider>
                  <RigProvider><ClipProvider><ParticleEditorProvider><SpriteEffectEditorProvider><MotionDatabaseProvider><SequenceEditorProvider><SurfaceEditorProvider><MusicEditorProvider><DialogueEditorProvider><SpriteAnimProvider><FaceEditorProvider>
                  <MotionPreference />
                  <TabBar />
                  {/* A skeleton's animation editors read as one document: its part switcher and Save. */}
                  <WorkspaceBar />
                  <DockLayout />
                  <RenderMovieHost />
                  </FaceEditorProvider></SpriteAnimProvider></DialogueEditorProvider></MusicEditorProvider></SurfaceEditorProvider></SequenceEditorProvider></MotionDatabaseProvider></SpriteEffectEditorProvider></ParticleEditorProvider></ClipProvider></RigProvider>
                </AiEditorProvider>
              </SoundProvider>
            </TextureProvider>
          </TilesetProvider>
        </AnimationFieldProvider>
      </StateMachineProvider>
      </div>
      {/* The bottom bar: errors and warnings, the application running, the selection, the agents, the save, the progress
          cards minimized into it and the notices raised lately. Up in every mode and in Play. */}
      <StudioStatusBar />
      {/* Global mesh-import review modal — overlays all of Studio while an import awaits the user. */}
      <ModelImportModal />
      {/* ...and its 2D sibling: what an image becomes (texture, sprite, sheet), how it is cut and sized. */}
      <ImageImportModal />
      <AudioImportModal />
      {/* Studio's one progress surface — import, publish, export, save, thumbnail refresh, bakes all report
          here. A floating card stack, not a modal, so it can stay up underneath the review modal. A card can be
          minimized into the bottom bar's Tasks item. */}
      <ProgressWindow />
      {/* ...and the engine's own background work: shader builds, GI captures, light probe bakes. */}
      <BackgroundWorkReporter />
      {/* Global animation-import review modal (compatibility vs the skeleton). */}
      <RigPickerModal />
      <AnimationImportModal />
      {/* A new animator from a starting point: the workspace's "+ New animator…", its Overview, a character's Set up. */}
      <NewAnimatorDialog />
      {/* Save/Discard/Cancel prompt when unsaved edits would be lost (scene switch, or closing a tab). */}
      <UnsavedSceneModal />
      {/* An asset source's sign-in, asked for by a download that needs the user's account (Sketchfab). */}
      <SourceSignInModal />
      {/* Warns when switching a scene's dimension would strand the other dimension's authoring. */}
      <DimensionSwitchModal />
      {/* The addons' background services: the MCP server addon's link to a Cleo MCP server (applications/mcp),
          where an AI agent's commands run. Render nothing. */}
      <AddonSlot name="background" />
    </div>
    </AddonHost>
  );
}

// Editor shell: a plain flex column of MenuBar (30px), the document TabBar (30px), the Dockview workspace and
// the status bar (22px, StudioStatusBar). All panel geometry — sidebars, the bottom panel group, floating groups,
// per-mode visibility and layout persistence — lives in DockLayout; the viewport and its overlays are dock panels there.
export default function Editor() {
  return (
    <HistoryProvider>
      <Shell />
    </HistoryProvider>
  );
}
