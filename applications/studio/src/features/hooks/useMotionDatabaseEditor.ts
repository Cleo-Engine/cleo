import EventEmitter from '@cleo/app-kit/utils/eventEmitter';
import { Logger, Node, Scene, CleoEngine, markEditorOwned } from 'cleo';
import { cryptoRandomId } from '../../utils/ids';
import { MaterialAsset } from '../../utils/materials';
import { AnimationAsset } from '../../utils/animationAssets';
import { ModelAsset, instantiateModelAsset } from '../../utils/models';
import { firstSkinnedModelNode } from '../../utils/animationFields';
import { buildMotionDatabaseAsset, type MotionDatabaseAsset } from '../../utils/motionDatabases';
import { createAssetEditScene } from '../demoScene/createAssetEditScene';
import { createCharacterPreviewScene } from '../demoScene/createAnimationEditorScene';
import type { EditorTab } from '../engineContextTypes';

type TabRuntime = { scene: Scene; rootId: string };

/**
 * The Motion Database editor slice: opening a database's tab (a throwaway scene with a character on its rig, which
 * the tab's panel drives), making one for a rig, and saving one. Like the blend-space slice it owns no state: the
 * database being authored lives in MotionDatabaseProvider, and what plays it (machines that embed a copy) is
 * re-embedded by the library change itself (EngineProvider's live re-embed).
 */
export function useMotionDatabaseEditor(deps: {
  instanceRef: React.MutableRefObject<CleoEngine | null>;
  motionDatabasesRef: React.MutableRefObject<MotionDatabaseAsset[]>;
  modelsRef: React.MutableRefObject<ModelAsset[]>;
  materialsRef: React.MutableRefObject<MaterialAsset[]>;
  animationsRef: React.MutableRefObject<AnimationAsset[]>;
  tabRuntimeRef: React.MutableRefObject<Map<string, TabRuntime>>;
  dirtyArmedRef: React.MutableRefObject<boolean>;
  eventEmitter: React.MutableRefObject<EventEmitter>;
  tabs: EditorTab[];
  setActiveTab: (id: string) => void;
  commitTab: (tab: EditorTab, adoptTabId?: string) => void;
  withoutDirty: <T,>(fn: () => T) => T;
  addMotionDatabase: (d: MotionDatabaseAsset) => void;
  updateMotionDatabase: (id: string, d: MotionDatabaseAsset) => void;
}) {
  const {
    instanceRef, motionDatabasesRef, modelsRef, materialsRef, animationsRef, tabRuntimeRef, dirtyArmedRef, eventEmitter,
    tabs, setActiveTab, commitTab, withoutDirty, addMotionDatabase, updateMotionDatabase,
  } = deps;

  /** Open (or focus) a motion database's tab: the character of its rig on a ground, for the panel to drive. */
  const enterMotionDatabaseEditor = (id?: string | null, adoptTabId?: string) => {
    if (!instanceRef.current || !id) return;
    const asset = motionDatabasesRef.current.find(d => d.id === id);
    if (!asset) { Logger.error('Motion database not found', 'Studio'); return; }
    if (!adoptTabId) {
      const existing = tabs.find(t => t.kind === 'motionDatabase' && t.motionDatabaseId === id);
      if (existing) { setActiveTab(existing.id); return; }
    }
    // A database belongs to a RIG; it is watched on a character built on that rig, as a blend space is.
    const model = asset.rigId ? modelsRef.current.find(m => m.rigId === asset.rigId) : undefined;
    if (!model) {
      Logger.error(`"${asset.name}" is written for a rig no character uses: link the rig to a model to drive it`, 'Studio');
      return;
    }
    const wasArmed = dirtyArmedRef.current;
    dirtyArmedRef.current = false;
    const scene = new Scene();
    // The panel steps the animator itself (its Drive loop), so the scene's own update leaves it alone.
    scene.animationsEnabled = false;
    scene.spawnRulesEnabled = false;
    void createAssetEditScene(scene, withoutDirty);
    // Editor-owned, like every preview holder: this tab saves the database, never scene content.
    const holder = markEditorOwned(new Node(asset.name));
    scene.addNode(holder);
    withoutDirty(() => instantiateModelAsset(model, holder, materialsRef.current, modelsRef.current, animationsRef.current));
    scene.root.updateTransforms();
    const skinned = firstSkinnedModelNode(holder);
    if (!skinned) {
      Logger.error(`"${model.name}" has no skeleton: a motion database needs a skinned character`, 'Studio');
      dirtyArmedRef.current = wasArmed;
      return;
    }
    createCharacterPreviewScene(scene, holder, { silently: withoutDirty, environment: false });
    scene.start();
    skinned.animator?.showBindPose();
    const tabId = adoptTabId ?? cryptoRandomId();
    tabRuntimeRef.current.set(tabId, { scene, rootId: holder.id });
    commitTab({ id: tabId, kind: 'motionDatabase', title: asset.name, motionDatabaseId: id }, adoptTabId);
    eventEmitter.current.emit('TEXTURES_CHANGED');
  };

  /** A new, empty database for a rig, opened. Returns its id. */
  const createMotionDatabaseForRig = (rigId: string, name = 'Motion Database'): string | null => {
    if (!rigId) return null;
    const asset = buildMotionDatabaseAsset(name, rigId);
    addMotionDatabase(asset);
    // The library update lands next commit; the open reads the asset through the ref, seeded here.
    motionDatabasesRef.current = [...motionDatabasesRef.current, asset];
    enterMotionDatabaseEditor(asset.id);
    return asset.id;
  };

  /** Write an edited database to the library. The machines embedding it follow through the library change. */
  const saveMotionDatabase = (asset: MotionDatabaseAsset) => {
    updateMotionDatabase(asset.id, asset);
    motionDatabasesRef.current = motionDatabasesRef.current.map(d => (d.id === asset.id ? asset : d));
    Logger.info(`Motion database "${asset.name}" saved`, 'Studio');
  };

  return { enterMotionDatabaseEditor, createMotionDatabaseForRig, saveMotionDatabase };
}
