import { toast } from '@cleo/app-kit/feedback/toastStore';
import { importTask } from './importTask';
import { listCreatorAssets, moveCreatorAsset, newCreatorAssetId, studioProjectModel, type StudioModelRecord } from '@cleo/app-kit/creatorLibrary';
import { pickStudioModel } from '../app/studioModelPickStore';
import { importCharacter } from '../motion/characterImport';
import { materialFolderOf } from '../motion/characterMaterials';
import { reviewImport } from '../motion/import/importReview';
import { askReview } from '../motion/import/reviewStore';
import { materialAssetFiles, materialToAsset, type MaterialAssetDoc } from './materialAsset';
import { studioModelGlb } from '@cleo/app-kit/gltf/modelGlb';
import { parseRiggedDescriptors, type RiggedParse } from './riggedImport';
import { requestOpen } from './creatorOpen';
import { createCreatorAsset } from './useCreatorAsset';

// Motion ▸ Assets ▸ + Add ▸ From a Studio project…: a model of a linked Studio project becomes a Character without
// its files being imported again. Its stored subtree is written as a .glb (app-kit gltf/modelGlb.ts) -- the Character's
// own file from then on -- and goes through the same review as an upload; its materials become Material assets as
// Studio has them. The Character remembers where it came from (CharacterDoc.studioSource), so when the model changes
// in Studio it offers to update (motion/ui/useStudioSource.ts), and Studio's sync never sends the model back to the
// project it came from (studio features/creator/creatorSync.ts).

/** Where a Character made from a Studio model came from, and the model as it was then (its stamp). */
export interface StudioSource {
  projectId: string;
  modelId: string;
  stamp: string;
}

/** A texture's bytes, by Studio's texture id. */
type TextureBytes = Map<string, { bytes: Uint8Array; mime: string; name?: string; config?: Record<string, unknown> }>;

/** The file a stored name makes (no path parts, nothing a file system refuses). */
const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Model';

/** A Studio model as the Character's file (`<name>.glb`), its parse, and its materials as Studio has them. */
export async function studioModelFile(rec: StudioModelRecord, fileName?: string) {
  const textures: TextureBytes = new Map();
  for (const t of rec.textures) {
    textures.set(t.id, { bytes: new Uint8Array(await t.blob.arrayBuffer()), mime: t.mime, ...(t.name ? { name: t.name } : {}), ...(t.config ? { config: t.config } : {}) });
  }
  const { glb, materials } = studioModelGlb({
    nodeJson: rec.nodeJson, materials: rec.materials, clips: rec.clips,
    textures: [...textures].map(([id, t]) => ({ id, bytes: t.bytes, mime: t.mime })),
  });
  const file = new File([glb as BlobPart], fileName ?? `${fileSafe(rec.summary.name)}.glb`, { type: 'model/gltf-binary' });
  const parsed: RiggedParse = await parseRiggedDescriptors([file]);
  return { file, parsed, materials, textures };
}

/**
 * The model's materials as Material assets, exactly as Studio has them (its library materials, maps and all),
 * filed under /Materials/<character>. Returns material name -> asset id. Their sidecar names the project, so Studio's
 * sync leaves them out of the project they came from.
 */
export async function makeStudioMaterials(characterId: string, characterName: string, projectId: string,
                                          materials: { name: string; material: Record<string, unknown> }[], textures: TextureBytes): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const folder = materialFolderOf(characterName);
  for (const { name, material } of materials) {
    if (name in out) continue;
    // Each map by a readable key (Studio's texture name, else its id): the key names the image file.
    const keyOf = new Map<string, string>();
    const slots = { ...((material.textures as Record<string, string | null>) ?? {}) };
    for (const [slot, id] of Object.entries(slots)) {
      if (!id || !textures.has(id)) { slots[slot] = null; continue; }
      const key = textures.get(id)!.name ?? id;
      keyOf.set(key, id);
      slots[slot] = key;
    }
    const { json, images } = materialToAsset({ ...material, textures: slots }, key => {
      const t = textures.get(keyOf.get(key) ?? key);
      return t ? { bytes: t.bytes, mime: t.mime, ...(t.config ? { config: t.config } : {}) } : null;
    });
    const doc: MaterialAssetDoc = { ...json, source: { characterId, materialName: name } };
    const id = await createCreatorAsset('material', name, doc, materialAssetFiles(name, json, images, { studioProject: projectId }));
    await moveCreatorAsset(id, folder);
    out[name] = id;
  }
  return out;
}

async function characterFolders(): Promise<string[]> {
  const folders = new Set<string>();
  for (const a of await listCreatorAssets()) if (a.kind === 'character' && !a.deleted && a.folder) folders.add(a.folder);
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/** Pick a model of a linked Studio project, review it, and make it a Character (opened in the Motion Creator). */
export async function addStudioModel(): Promise<string | null> {
  const pick = await pickStudioModel();
  if (!pick) return null;
  // Its card in the progress popup, as an upload's (core/importTask.ts): nothing covers the app while it runs.
  const task = importTask(`Adding a model from ${pick.projectName}`);
  task.begin('Reading the model', pick.projectName);
  let made: Awaited<ReturnType<typeof studioModelFile>>;
  let rec: StudioModelRecord | null;
  try {
    rec = await studioProjectModel(pick.projectId, pick.modelId);
    if (!rec) throw new Error('The model is not in the project any more.');
    made = await studioModelFile(rec);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    task.failed(msg);
    toast.error(msg, { title: 'Could not read the model from Studio' });
    return null;
  }
  const { file, parsed, materials, textures } = made;
  const review = { ...reviewImport(parsed.parsed, [file.name], file.name, parsed.recovered), name: rec.summary.name };
  task.done('Reading the model', rec.summary.name);
  task.begin('Waiting for you');
  const choice = await askReview(review, await characterFolders());
  if (!choice) { task.cancelled(); return null; }
  try {
    const characterId = newCreatorAssetId('character');
    let mapped: Record<string, string> | undefined;
    if (choice.makeMaterials && materials.length) {
      task.begin('Making materials');
      mapped = await makeStudioMaterials(characterId, choice.name, pick.projectId, materials, textures);
      task.done('Making materials', `${Object.keys(mapped).length} in /Materials`);
    } else task.skip('Making materials', 'None made');
    task.begin('Saving to the library');
    const { id, name, clips, rigging } = await importCharacter([file], {
      parsed, name: choice.name, folder: choice.folder, hiddenClips: choice.hiddenClips, id: characterId, materials: mapped,
      studioSource: { projectId: pick.projectId, modelId: pick.modelId, stamp: rec.summary.stamp },
    });
    const where = choice.folder ? `/Characters/${choice.folder}` : '/Characters';
    task.done('Saving to the library', where);
    task.awaitStage(id);
    if (rigging) toast.success(`${name} is in ${where}, from ${pick.projectName}. It has no skeleton yet: the Rig tab gives it one, and its weights.`);
    else toast.success(`${name} is in ${where}, from ${pick.projectName}${clips ? `, with ${clips} clip${clips === 1 ? '' : 's'}` : ''}: pose it by its joints.`);
    requestOpen('character', id);
    return id;
  } catch (e) {
    task.failed(String((e as Error)?.message ?? e));
    return null;
  }
}
