// Bringing files into the Creator library: a rigged model as a Character, a video as a motion's reference,
// a `.motion.json` as a motion. One set of routines for every way in -- the Assets explorer's + Add and
// Import, a file dropped on the Motion Creator's viewport, its toolbar's menus and its start card -- so each
// shows the same progress, says the same thing when it works, and explains the same way when it does not.
//
// Each import ends by asking the Motion Creator to open what it made (core/creatorOpen.ts): a character
// becomes the subject, a video the open motion's reference.

import { beginLoad } from '@cleo/app-kit/feedback/loadingStore';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import { classifyImport, isModelFile, type ImportKind } from './importKinds';
import { importCharacter } from '../motion/characterImport';
import { importVideo } from '../motion/reference/videoImport';
import { motionFromFile } from '../motion/motionDoc';
import { createCreatorAsset } from './useCreatorAsset';
import { requestOpen } from './creatorOpen';

export { IMPORT_ACCEPT, classifyImport, type ImportKind } from './importKinds';

/**
 * A model (with its .bin and textures): a Character in /Characters, opened in the Motion Creator -- to pose when
 * it is rigged, to rig (Rig mode) when it is static.
 */
export async function addCharacterFiles(files: File[]): Promise<string | null> {
  if (!files.some(f => isModelFile(f.name))) { toast.info('Pick a .fbx, .glb or .gltf file (with its .bin and textures, if it has them).'); return null; }
  const model = files.find(f => isModelFile(f.name))!;
  const load = beginLoad('Adding a character', [{ id: 'read', label: 'Reading the model' }], 'overlay', { showAfterMs: 120 });
  const step = load.step('read').start(model.name);
  try {
    const { id, name, clips, rigging } = await importCharacter(files.filter(f => !/\.json$/i.test(f.name)));
    step.done(name);
    if (rigging) toast.success(`${name} is in /Characters. It has no skeleton yet: the Rig tab gives it one, and its weights.`);
    else toast.success(`${name} is in /Characters${clips ? ` with ${clips} clip${clips === 1 ? '' : 's'}` : ''}: pose it by its joints.`);
    requestOpen('character', id);
    return id;
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    step.fail(msg);
    const hint = /\.gltf$/i.test(model.name) && !files.some(f => /\.bin$/i.test(f.name))
      ? ' A .gltf needs its .bin (and textures) dropped with it, or use a .glb.' : '';
    toast.error(msg + hint, { title: 'Could not add the character' });
    return null;
  } finally {
    load.finish();
  }
}

/** A video: a reference clip in /Video, linked to the open motion. */
export async function addVideoFile(file: File): Promise<string | null> {
  const load = beginLoad('Adding a reference video', [{ id: 'read', label: 'Reading the video' }], 'overlay', { showAfterMs: 120 });
  const step = load.step('read').start(file.name);
  try {
    const { id, name } = await importVideo(file);
    step.done(name);
    toast.success(`${name} is in /Video, over the viewport: scrub to a frame and pose the figure onto it.`);
    requestOpen('video', id);
    return id;
  } catch (e) {
    step.fail(String((e as Error)?.message ?? e));
    toast.error(String((e as Error)?.message ?? e), { title: 'Could not add the video' });
    return null;
  } finally {
    load.finish();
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
