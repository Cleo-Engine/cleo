// Bringing files into the Creator library: a rigged model as a Character, a video as a motion's reference,
// a `.motion.json` as a motion. One set of routines for every way in -- the Assets explorer's + Add and
// Import, a file dropped on the Motion Creator's viewport, its toolbar's menus and its start card -- so each
// shows the same progress, says the same thing when it works, and explains the same way when it does not.
//
// Each import ends by asking the Motion Creator to open what it made (core/creatorOpen.ts): a character
// becomes the subject, a video the open motion's reference.

import { jobCard } from '@cleo/app-kit/feedback/jobCard';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { listCreatorAssets, newCreatorAssetId } from '@cleo/app-kit/creatorLibrary';
import { makeCharacterMaterials } from '../motion/characterMaterials';
import { classifyImport, isModelFile, type ImportKind } from './importKinds';
import { importCharacter } from '../motion/characterImport';
import { parseRiggedDescriptors, type RiggedParse } from './riggedImport';
import { importTask } from './importTask';
import { detectWrinkleMaps, reviewImport } from '../motion/import/importReview';
import { askReview } from '../motion/import/reviewStore';
import { importVideo } from '../motion/reference/videoImport';
import { motionFromFile } from '../motion/motionDoc';
import { createCreatorAsset } from './useCreatorAsset';
import { requestOpen } from './creatorOpen';

export { IMPORT_ACCEPT, classifyImport, type ImportKind } from './importKinds';

/** The folders under /Characters that hold a character, for the review to offer. */
async function characterFolders(): Promise<string[]> {
  const folders = new Set<string>();
  for (const a of await listCreatorAssets()) if (a.kind === 'character' && !a.deleted && a.folder) folders.add(a.folder);
  return [...folders].sort((a, b) => a.localeCompare(b));
}

/**
 * A model (with its .bin and textures): read, reviewed (motion/import/CharacterImportReview.tsx: its name and folder,
 * clips, materials, missing images), then a Character in /Characters, opened in the Motion Creator -- to pose when it
 * is rigged, to rig (Rig mode) when it is static.
 */
export async function addCharacterFiles(files: File[]): Promise<string | null> {
  if (!files.some(f => isModelFile(f.name))) { toast.info('Pick a .fbx, .glb or .gltf file (with its .bin and textures, if it has them).'); return null; }
  const model = files.find(f => isModelFile(f.name))!;
  const upload = files.filter(f => !/\.json$/i.test(f.name));
  // Its card in the progress popup, as Studio's model import: nothing covers the app while it runs.
  const task = importTask(`Adding ${model.name}`);
  task.begin('Reading the model', model.name);
  let parsed: RiggedParse;
  try {
    parsed = await parseRiggedDescriptors(upload);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    const hint = /\.gltf$/i.test(model.name) && !files.some(f => /\.bin$/i.test(f.name))
      ? ' A .gltf needs its .bin (and textures) dropped with it, or use a .glb.' : '';
    task.failed(msg + hint);
    toast.error(msg + hint, { title: 'Could not add the character' });
    return null;
  }
  const review = reviewImport(parsed.parsed, upload.map(f => f.name), model.name, parsed.recovered);
  const meshes = `${review.meshes} mesh${review.meshes === 1 ? '' : 'es'}`;
  task.done('Reading the model', review.rigged ? `${review.bones} bones, ${meshes}` : `${meshes}, to rig`);
  task.begin('Waiting for you');
  const choice = await askReview(review, await characterFolders());
  if (!choice) { task.cancelled(); return null; }
  try {
    const stored = [...upload, ...choice.extra];
    // Its materials first, as Material assets made for it, so its first revision already names them.
    const characterId = newCreatorAssetId('character');
    let materials: Record<string, string> | undefined;
    if (choice.makeMaterials && review.materials.length) {
      task.begin('Making materials');
      materials = await makeCharacterMaterials(characterId, choice.name, parsed, stored);
      task.done('Making materials', `${Object.keys(materials).length} in /Materials`);
    } else task.skip('Making materials', 'None made');
    task.begin('Saving to the library');
    const { id, name, clips, rigging } = await importCharacter(stored, {
      parsed, name: choice.name, folder: choice.folder, hiddenClips: choice.hiddenClips, id: characterId, materials,
      // Wrinkle maps among the files (an image picked for a missing map counts too).
      wrinkles: detectWrinkleMaps(stored.map(f => f.name)),
    });
    const where = choice.folder ? `/Characters/${choice.folder}` : '/Characters';
    task.done('Saving to the library', where);
    task.awaitStage(id);
    if (rigging) toast.success(`${name} is in ${where}. It has no skeleton yet: the Rig tab gives it one, and its weights.`);
    else toast.success(`${name} is in ${where}${clips ? ` with ${clips} clip${clips === 1 ? '' : 's'}` : ''}: pose it by its joints.`);
    requestOpen('character', id);
    return id;
  } catch (e) {
    task.failed(String((e as Error)?.message ?? e));
    return null;
  }
}

/** A video: a reference clip in /Video, linked to the open motion. */
export async function addVideoFile(file: File): Promise<string | null> {
  // A card in the progress popup, not a screen over the app.
  const card = jobCard({ title: `Adding ${file.name}`, indeterminate: true });
  try {
    const { id, name } = await importVideo(file);
    card.done(name);
    toast.success(`${name} is in /Video, over the viewport: scrub to a frame and pose the figure onto it.`);
    requestOpen('video', id);
    return id;
  } catch (e) {
    card.failed(String((e as Error)?.message ?? e));
    toast.error(String((e as Error)?.message ?? e), { title: 'Could not add the video' });
    return null;
  }
}

/** `.motion.json` files (the Motion Creator's sidecars): each a new motion asset, the last one opened. */
export async function addMotionFiles(files: File[]): Promise<string | null> {
  let last: string | null = null;
  for (const file of files) {
    try {
      const doc = motionFromFile(JSON.parse(await file.text()));
      if (!doc) throw new Error('Not a motion: expected a .motion.json the Motion Creator wrote.');
      last = await createCreatorAsset('motion', file.name.replace(/\.motion\.json$|\.json$/i, '') || doc.name, doc);
    } catch (e) {
      toast.error(String((e as Error)?.message ?? e), { title: `Could not import ${file.name}` });
    }
  }
  if (!last) return null;
  toast.success('Imported into /Motion. The Motion Creator opens it.');
  requestOpen('motion', last);
  return last;
}

/** Any files, each to where it goes (see `classifyImport`); a set that goes nowhere is explained. */
export async function importFiles(files: File[]): Promise<{ kind: ImportKind; id: string } | null> {
  const c = classifyImport(files);
  if (!c.kind) { toast.info(c.reason); return null; }
  const id = c.kind === 'video' ? await addVideoFile(files[0])
    : c.kind === 'motion' ? await addMotionFiles(files)
    : await addCharacterFiles(files);
  return id ? { kind: c.kind, id } : null;
}
