// Assets ▸ + Add ▸ Character…: an uploaded model becomes a Character in the Creator library.
//
// The file is read for its skeleton and clips only (no GPU work: the Motion Creator draws it when it opens
// the character), the originals are kept as the asset's private files, and the first revision already
// carries the files Studio imports -- every clip the file had, and an empty pose library.
//
// A STATIC model (no mesh bound to a skeleton) becomes a Character to rig: its document carries a pending rig
// (rig/rigDoc.ts) and nothing goes to Studio until it is bound -- the Motion Creator opens it in Rig mode.

import { hashChunks, moveCreatorAsset, newCreatorAssetId, putCreatorAsset, type CreatorFile } from '@cleo/app-kit/creatorLibrary';
import { hasSkinnedMesh, isModelFile, parseRiggedDescriptors, riggedSkeleton, type RiggedParse } from '../core/riggedImport';
import type { ExportFile } from '../core/generator';
import { exportCharacter, newCharacter, type CharacterDoc } from './character';
import { buildRig } from './motionRig';
import { newRig } from './rig/rigDoc';
import { DEFAULT_WRINKLE_REGIONS } from 'cleo/animation/face/faceDef';

const toFile = (f: ExportFile): CreatorFile => ({ name: f.name, mime: f.mime, blob: new Blob([f.bytes as BlobPart], { type: f.mime }) });

/** The sidecar among export files, parsed. */
export function sidecarOf(files: ExportFile[]): Record<string, unknown> | null {
  for (const f of files) {
    if (!f.name.endsWith('.json')) continue;
    try { const j = JSON.parse(new TextDecoder().decode(f.bytes)); if (j && typeof j === 'object' && 'generator' in j) return j; } catch { /* not it */ }
  }
  return null;
}

/** What the import review settled (motion/import/reviewStore.ts), and the file read already. */
export interface CharacterImportOptions {
  /** The file as the review read it: not read a second time. */
  parsed?: RiggedParse;
  name?: string;
  /** The folder under /Characters ('' or absent: its root). */
  folder?: string;
  /** Clips (by their name in the file) kept out of what Studio gets. */
  hiddenClips?: readonly string[];
  /** The id to store it under (its Material assets were made for it first). A new one when absent. */
  id?: string;
  /** Its Material assets, by the file's material names (characterMaterials.ts). */
  materials?: Record<string, string>;
  /** Wrinkle maps found among the files (import/importReview.ts `detectWrinkleMaps`): its face creases with them. */
  wrinkles?: { normal?: string; mask?: string };
  /** The Studio model it was made from (core/studioModelImport.ts). */
  studioSource?: { projectId: string; modelId: string; stamp: string };
}

/**
 * Read the files and store them as a new Character. Returns its library id, how many clips it had, and whether it
 * is a static model to rig.
 */
export async function importCharacter(files: File[], options: CharacterImportOptions = {}): Promise<{ id: string; name: string; clips: number; rigging: boolean }> {
  const main = files.find(f => isModelFile(f.name));
  if (!main) throw new Error('Pick a .fbx, .glb or .gltf file (with its .bin and textures, if it has them).');
  const parsed = options.parsed ?? await parseRiggedDescriptors(files);
  const name = options.name?.trim() || main.name.replace(/\.[^.]+$/, '') || 'Character';
  const rigging = !hasSkinnedMesh(parsed);
  if (rigging && !parsed.parsed.meshes.length) throw new Error(`${main.name} has no meshes to rig.`);
  let doc: CharacterDoc, out: ExportFile[];
  if (rigging) {
    doc = { ...newCharacter(name, files.map(f => f.name), []), rig: newRig(), ...(options.materials ? { materials: options.materials } : {}),
            ...(options.studioSource ? { studioSource: options.studioSource } : {}) };
    out = [];
  } else {
    const { skin, animations } = riggedSkeleton(parsed, main.name);
    doc = newCharacter(name, files.map(f => f.name), animations);
    const hidden = new Set(options.hiddenClips ?? []);
    if (hidden.size) doc = { ...doc, clips: doc.clips.map(c => (hidden.has(c.source) ? { ...c, hidden: true } : c)) };
    if (options.materials) doc = { ...doc, materials: options.materials };
    if (options.studioSource) doc = { ...doc, studioSource: options.studioSource };
    const w = options.wrinkles;
    if (w?.normal && files.some(f => f.name === w.normal)) {
      const mask = w.mask && files.some(f => f.name === w.mask) ? w.mask : undefined;
      doc = { ...doc, face: { wrinkles: { normal: w.normal, ...(mask ? { mask } : {}), regions: DEFAULT_WRINKLE_REGIONS.map(r => [...r]) } } };
    }
    out = exportCharacter(doc, buildRig(skin as any), skin as any, animations, { source: files.map(f => f.name) });
  }
  // The upload is stored as it came (the files themselves, no copy). A new asset needs no hash of its megabytes: its
  // files are named in the hash by name and size, which is what tells one upload from another.
  const privateFiles: CreatorFile[] = files.map(f => ({ name: f.name, mime: f.type || 'application/octet-stream', blob: f }));
  const id = options.id ?? newCreatorAssetId('character');
  const enc = new TextEncoder();
  const docJson = enc.encode(JSON.stringify(doc));
  await putCreatorAsset({
    id, kind: 'character', name, doc, sidecar: sidecarOf(out),
    files: out.map(toFile), privateFiles,
    contentHash: hashChunks([docJson, ...out.map(f => f.bytes), ...files.map(f => enc.encode(`${f.name}:${f.size}`))]),
  });
  if (options.folder) await moveCreatorAsset(id, options.folder);
  return { id, name, clips: doc.clips.length, rigging };
}
