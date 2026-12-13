import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { Material, TextureManager } from 'cleo';
import { creatorChannel, getCreatorAsset, isAssetMessage, listCreatorAssets, moveCreatorAsset, type CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { createCreatorAsset, writeCreatorAsset } from '../../core/useCreatorAsset';
import { materialAssetFiles, materialToAsset, readMaterialAsset, type MaterialAssetDoc } from '../../core/materialAsset';
import { loadMaterialAsset, materialFolderOf, pageTextureBytes } from '../characterMaterials';
import type { CharacterDoc } from '../character';
import type { MotionStage } from './motionStage';

// The character's Material assets on the stage, and the Material tab's edits of them:
// - every part whose file material the character maps (CharacterDoc.materials) wears that asset, loaded live, the
//   same object on every part that names it; the rest wear the file's own;
// - an asset written elsewhere (another window, a rename) is loaded again; one written by an edit here is not;
// - an edit is written a moment after it stops (the asset's JSON and its maps, core/materialAsset.ts).

/** One worn material: the asset and the live material its parts share. */
export interface WornMaterial {
  assetId: string;
  material: Material;
}

const SAVE_DEBOUNCE_MS = 400;

export interface CharacterMaterials {
  /** File material name -> what the character's parts with it wear. */
  worn: ReadonlyMap<string, WornMaterial>;
  /** Every Material asset in the library. */
  library: CreatorAssetMeta[];
  /** Write an edited material to its asset (debounced). */
  edited: (assetId: string, material: Material) => void;
  /** A new Material asset from `material` (a part's file material, a fresh one), filed under the character's folder. */
  create: (name: string, material: Material, characterName?: string) => Promise<string | null>;
  /** The material of an asset, loaded for editing (a swatch when no part wears it). */
  load: (assetId: string) => Promise<Material | null>;
}

export function useCharacterMaterials(stageRef: MutableRefObject<MotionStage | null>, character: CharacterDoc | null,
                                      dressTick: number): CharacterMaterials {
  const [worn, setWorn] = useState<ReadonlyMap<string, WornMaterial>>(new Map());
  const [library, setLibrary] = useState<CreatorAssetMeta[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  // Revisions this window wrote: their channel messages are this window's own edits, already on the stage.
  const written = useRef(new Map<string, number>());
  const mapKey = JSON.stringify(character?.materials ?? {});
  const mapped = useRef(new Set<string>());
  mapped.current = new Set(Object.values(character?.materials ?? {}));

  const refreshLibrary = useCallback(async () => {
    setLibrary((await listCreatorAssets()).filter(a => a.kind === 'material' && !a.deleted).sort((a, b) => a.name.localeCompare(b.name)));
  }, []);
  useEffect(() => {
    void refreshLibrary();
    return creatorChannel().subscribe(msg => {
      if (!isAssetMessage(msg)) return;
      void refreshLibrary();
      if (mapped.current.has(msg.id) && written.current.get(msg.id) !== msg.revision) setReloadTick(t => t + 1);
    });
  }, [refreshLibrary]);

  // Dress the character whenever it is (re)loaded, its map changes, or a mapped asset changed elsewhere.
  useEffect(() => {
    const s = stageRef.current;
    if (!s) return;
    let alive = true;
    void (async () => {
      const next = new Map<string, WornMaterial>();
      for (const [name, assetId] of Object.entries(character?.materials ?? {})) {
        const loaded = await loadMaterialAsset(assetId);
        if (loaded) next.set(name, { assetId, material: loaded.material });
      }
      if (!alive) return;
      s.wear(new Map([...next].map(([name, w]) => [name, w.material])));
      setWorn(next);
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dressTick, mapKey, reloadTick]);

  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const save = async (assetId: string, material: Material) => {
    const meta = await getCreatorAsset(assetId);
    if (!meta || meta.deleted) return;
    const prev = readMaterialAsset(meta.doc) as MaterialAssetDoc | null;
    const { json, images } = materialToAsset(material.serialize(), pageTextureBytes);
    const doc: MaterialAssetDoc = { ...json, ...(prev?.source ? { source: prev.source } : {}) };
    try {
      const out = await writeCreatorAsset({ id: assetId, kind: 'material', name: meta.name, doc, files: materialAssetFiles(meta.name, json, images) });
      if (out) written.current.set(assetId, out.revision);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not save the material' });
    }
  };
  const edited = (assetId: string, material: Material) => {
    const t = timers.current.get(assetId);
    if (t) clearTimeout(t);
    timers.current.set(assetId, setTimeout(() => { timers.current.delete(assetId); void save(assetId, material); }, SAVE_DEBOUNCE_MS));
  };
  // Leaving writes what is pending.
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);

  const create = async (name: string, material: Material, characterName?: string): Promise<string | null> => {
    try {
      const { json, images } = materialToAsset(material.serialize(), pageTextureBytes);
      const id = await createCreatorAsset('material', name, json, materialAssetFiles(name, json, images));
      if (characterName) await moveCreatorAsset(id, materialFolderOf(characterName));
      await refreshLibrary();
      return id;
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: 'Could not make the material' });
      return null;
    }
  };

  const load = async (assetId: string) => (await loadMaterialAsset(assetId))?.material ?? null;

  return { worn, library, edited, create, load };
}

/**
 * The Creator's texture upload for the material editor: the image registered (bytes kept) under an id the Material
 * asset's next write files it by. Resolves to the id, or null when the file could not be read.
 */
export async function uploadMaterialImage(file: File): Promise<string | null> {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = `creator.upload/${Date.now().toString(36)}/${file.name}`;
    return TextureManager.Instance.addTextureFromBytes(bytes, file.type || 'image/png', { wrapping: 'repeat' }, id) ?? null;
  } catch {
    return null;
  }
}
