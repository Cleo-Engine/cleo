import EventEmitter from '@cleo/app-kit/utils/eventEmitter';
import { Logger, Scene, ModelNode, Model, Geometry, Material, SpriteEffectNode, CleoEngine, markEditorOwned, spriteEffectSystem } from 'cleo';
import { cryptoRandomId } from '../../utils/ids';
import { draftKey, getDraft } from '../recovery/sessionDrafts';
import { buildParticleSystemAsset, type ParticleSystemAsset } from '../../utils/particleSystems';
import {
  SPRITE_EFFECT_PREVIEW_NODE_NAME, buildSpriteEffectAsset, reembedSpriteEffects, toRuntimeEffect, type SpriteEffectAsset,
} from '../../utils/spriteEffects';
import { createAssetEditScene } from '../demoScene/createAssetEditScene';
import { addPreviewLights } from '../demoScene/createModelPreviewScene';
import { SCENE_TAB_ID } from '../engineContextTypes';
import type { EditorTab } from '../engineContextTypes';

type TabRuntime = { scene: Scene; rootId: string };

const GROUND_SIZE = 12;
// The Studio camera's fixed [30,-135,0] rotation looks down -normalize([1,1,1]) (see makeEditorCamera).
const DIAG = 1 / Math.sqrt(3);

/**
 * The sprite effect editor slice, in the shape of `useParticleSystemEditor`: the tab's staging scene (a ground the
 * effect stands on and casts its shadow onto, the preview lights) with ONE editor-owned SpriteEffectNode playing the
 * working copy, which SpriteEffectEditorProvider owns; opening, minting, linking and saving.
 */
export function useSpriteEffectEditor(deps: {
  instanceRef: React.MutableRefObject<CleoEngine | null>;
  spriteEffectsRef: React.MutableRefObject<SpriteEffectAsset[]>;
  tabRuntimeRef: React.MutableRefObject<Map<string, TabRuntime>>;
  editorSceneRef: React.MutableRefObject<Scene>;
  dirtyArmedRef: React.MutableRefObject<boolean>;
  eventEmitter: React.MutableRefObject<EventEmitter>;
  tabsRef: React.MutableRefObject<EditorTab[]>;
  setTabs: React.Dispatch<React.SetStateAction<EditorTab[]>>;
  setActiveTab: (id: string) => void;
  commitTab: (tab: EditorTab, adoptTabId?: string) => void;
  withoutDirty: <T,>(fn: () => T) => T;
  markTabDirty: (id: string, reason?: string) => void;
  clearTabDirty: (id: string) => void;
  addSpriteEffect: (e: SpriteEffectAsset) => void;
  updateSpriteEffect: (id: string, e: SpriteEffectAsset) => void;
  addParticleSystem: (p: ParticleSystemAsset) => void;
  particleSystemsRef: React.MutableRefObject<ParticleSystemAsset[]>;
}) {
  const {
    instanceRef, spriteEffectsRef, tabRuntimeRef, editorSceneRef, dirtyArmedRef, eventEmitter, tabsRef, setTabs, setActiveTab,
    commitTab, withoutDirty, markTabDirty, clearTabDirty, addSpriteEffect, updateSpriteEffect, addParticleSystem, particleSystemsRef,
  } = deps;

  const buildPreviewScene = (asset: SpriteEffectAsset): { scene: Scene; node: SpriteEffectNode } => {
    const scene = new Scene();
    scene.spawnRulesEnabled = false;
    // The tab is meaningless with the effect frozen: the viewport's "preview particles" toggle never applies here.
    scene.particlePreview = true;
    void createAssetEditScene(scene, withoutDirty);
    addPreviewLights(scene);
    // Real, opaque, shadow-receiving ground: a plume's shadow and a stain need something to land on.
    const thickness = 0.02, sink = 0.01;
    const ground = new ModelNode('__editor__ground',
      new Model(Geometry.Cube(GROUND_SIZE, thickness, GROUND_SIZE),
        Material.PBR({ baseColor: [0.32, 0.33, 0.38], roughness: 0.9 }, { castShadow: false })));
    ground.setPosition([0, -thickness / 2 - sink, 0]);
    scene.addNode(ground);
    // Unlinked on purpose: the provider pushes its unsaved working copy here (see the particle tab's note).
    const node = markEditorOwned(new SpriteEffectNode(SPRITE_EFFECT_PREVIEW_NODE_NAME, { effect: toRuntimeEffect(asset), autoplay: true }));
    withoutDirty(() => scene.addNode(node));
    const cam = scene.activeCamera;
    if (cam) {
      const size = Math.max(0.5, asset.effect.size ?? 1);
      const look = size * 0.5, d = Math.max(3, size * 2.6) * DIAG;
      cam.setPosition([d, look + d, d]);
    }
    scene.root.updateTransforms();
    return { scene, node };
  };

  /** Open (or focus) a sprite effect's tab, minting a new asset when called with no id. */
  const enterSpriteEffectEditor = (id?: string | null, adoptTabId?: string) => {
    if (!instanceRef.current) return;
    let asset = id ? spriteEffectsRef.current.find(e => e.id === id) : undefined;
    if (!id) {
      asset = buildSpriteEffectAsset();
      addSpriteEffect(asset);
      spriteEffectsRef.current = [...spriteEffectsRef.current, asset];
    }
    if (!asset) { Logger.error('Sprite effect not found', 'Studio'); return; }
    if (!adoptTabId && id) {
      const existing = tabsRef.current.find(t => t.kind === 'spriteEffect' && t.spriteEffectId === id);
      if (existing) { setActiveTab(existing.id); return; }
    }
    dirtyArmedRef.current = false;
    // The preview plays the tab's unsaved working copy when it has one (brought back after a crash).
    const draft = getDraft<{ effect: SpriteEffectAsset['effect'] }>(draftKey('spriteEffect', asset.id));
    const { scene, node } = buildPreviewScene(draft ? { ...asset, effect: draft.effect } : asset);
    scene.start();
    if (!node.isPlaying) node.play();
    const tabId = adoptTabId ?? cryptoRandomId();
    tabRuntimeRef.current.set(tabId, { scene, rootId: node.id });
    commitTab({ id: tabId, kind: 'spriteEffect', title: asset.name, spriteEffectId: asset.id }, adoptTabId);
    eventEmitter.current.emit('TEXTURES_CHANGED');
  };

  /** Copy a library effect onto a node and record the link; null unlinks and leaves the copy playing. */
  const linkSpriteEffectToNode = (node: SpriteEffectNode, id: string | null) => {
    if (!id) { node.spriteEffectId = null; return; }
    const asset = spriteEffectsRef.current.find(e => e.id === id);
    if (!asset) { Logger.warn('Sprite effect not found', 'Studio'); return; }
    node.setEffect(toRuntimeEffect(asset));
    node.spriteEffectId = id;
    if (!node.name || node.name === 'Sprite Effect') node.name = asset.name;
  };

  /** Persist an edited effect and push it into every node already holding a copy, in every live scene. */
  const saveSpriteEffect = (asset: SpriteEffectAsset) => {
    updateSpriteEffect(asset.id, asset);
    const assets = spriteEffectsRef.current.map(e => (e.id === asset.id ? asset : e));
    spriteEffectsRef.current = assets;
    let count = 0;
    const touched = (tabId: string, scene: Scene) => {
      const n = reembedSpriteEffects(scene, assets);
      if (n) { count += n; markTabDirty(tabId, 'sprite-effect-reembed'); }
    };
    touched(SCENE_TAB_ID, editorSceneRef.current);
    for (const [tabId, rt] of tabRuntimeRef.current) touched(tabId, rt.scene);
    if (count) eventEmitter.current.emit('SCENE_CHANGED');
    const open = tabsRef.current.find(t => t.kind === 'spriteEffect' && t.spriteEffectId === asset.id);
    if (open) {
      clearTabDirty(open.id);
      if (open.title !== asset.name) setTabs(prev => prev.map(t => (t.id === open.id ? { ...t, title: asset.name } : t)));
    }
    Logger.info(`Sprite effect "${asset.name}" saved${count ? ` (updated ${count} node${count === 1 ? '' : 's'})` : ''}`, 'Studio');
  };

  /**
   * A new particle system drawing the effect's flipbook as soft rising puffs, for a fire made of many flames or a
   * cloud of many plumes: the effect's one particle becomes an emitter's many, the look carried across.
   */
  const particleSystemFromSpriteEffect = (asset: SpriteEffectAsset): ParticleSystemAsset => {
    const one = spriteEffectSystem(toRuntimeEffect(asset)).emitters[0].render;
    const ps = buildParticleSystemAsset(`${asset.name} Particles`);
    const render = ps.system.emitters[0].render;
    Object.assign(render, {
      ...one,
      // Many particles: each draws the flipbook over its own life, from its own frame, turned its own way.
      flipbook: { ...one.flipbook, mode: 'life', randomStart: false },
      ...(one.views ? { views: { ...one.views, randomYaw: 180 } } : {}),
    });
    addParticleSystem(ps);
    particleSystemsRef.current = [...particleSystemsRef.current, ps];
    return ps;
  };

  return { enterSpriteEffectEditor, linkSpriteEffectToNode, saveSpriteEffect, particleSystemFromSpriteEffect };
}
