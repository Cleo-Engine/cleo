// A Character: a model uploaded to the Creator library (Assets ▸ + Add ▸ Character…), rigged or rigged here, the
// subject the Motion Creator can animate instead of the mannequin.
//
// Its uploaded files are kept as the asset's PRIVATE files (only the Creator reads them back). The document
// says what the user made of them: which of the file's clips to keep and what to call them. What
// Studio gets (the public files, followed by the Creator sync):
//
//   <name>.anim.json       every kept clip, renamed, with the skeleton they play on (an `.anim` asset each)
//   <name>.character.json  the sidecar
//
// Its poses are library Pose assets of their own (poseAsset.ts) that name the character. A character saved
// before those existed kept a pose library in its document (`poses`): opening it moves each pose into a
// Pose asset, once, and empties the list.

import { sidecar, type ExportFile } from '../core/generator';
import { newId, normaliseMotion, type MotionPose } from './motionDoc';
import type { MotionRig } from './motionRig';
import { fileStem, storedSkin, type ExportSkin } from './exportMotion';
import type { Animation } from 'cleo/animation/animatedModel';
import { parseFaceWrinkles, type FaceWrinklesDef } from 'cleo/animation/face/faceDef';
import { normaliseRig, type CharacterRig } from './rig/rigDoc';

export interface CharacterClip {
  id: string;
  /** The clip's name in the uploaded file. */
  source: string;
  /** What it is called here and in Studio. */
  name: string;
  /** Kept out of what Studio gets. */
  hidden?: boolean;
}

export interface CharacterDoc {
  name: string;
  /** The uploaded files' names (the asset's private files). */
  sourceFiles: string[];
  clips: CharacterClip[];
  /** Legacy: the pose library a character kept before Pose assets. Moved into Pose assets on open. */
  poses: MotionPose[];
  /**
   * The humanoid's bones the user showed by hand (Show me the figure), slot -> bone name: what neither the
   * names nor the skeleton's shape gave away. They win over both (motionRig.ts `buildRig`).
   */
  slots?: Record<string, string>;
  /**
   * Present when the uploaded model was STATIC and is rigged here (rig/rigDoc.ts): the skeleton made for it and
   * how its weights were made. Its weights are the private file RIG_WEIGHTS_FILE.
   */
  rig?: CharacterRig;
  /**
   * Its Material assets (/Materials), by the file's name for the material they replace: what its parts wear on the
   * stage and in Studio. A name with no entry (or whose asset is gone) wears the file's own material.
   */
  materials?: Record<string, string>;
  /**
   * Its face (the Face tab): wrinkle maps over the Standard face its morphs make. In `wrinkles`, `normal` and `mask`
   * are files of the character (kept with its upload, or written beside it: faceMapName), and `base` is the name
   * of the file's material whose normal map they go over.
   */
  face?: { wrinkles?: FaceWrinklesDef };
  /**
   * Made from a model of a linked Studio project (Assets ▸ + Add ▸ From a Studio project…): which, and the model as
   * it was then (its stamp). It offers to update when the model changes in Studio, and Studio's sync never sends
   * its model back to that project.
   */
  studioSource?: { projectId: string; modelId: string; stamp: string };
}

/**
 * A name for a face map the character keeps beside its files (a wrinkle map uploaded or made here): `face.<name>`,
 * never one of `taken` (its uploaded files share the asset's file store).
 */
export function faceMapName(name: string, taken: readonly string[]): string {
  const clean = name.replace(/[^\w.\- ]+/g, '_').trim() || 'map.png';
  const dot = clean.lastIndexOf('.');
  const stem = dot > 0 ? clean.slice(0, dot) : clean, ext = dot > 0 ? clean.slice(dot) : '.png';
  const used = new Set(taken.map(n => n.toLowerCase()));
  let out = `face.${stem}${ext}`;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `face.${stem} (${i})${ext}`;
  return out;
}

export function newCharacter(name: string, sourceFiles: string[], animations: { name: string }[]): CharacterDoc {
  const seen = new Set<string>();
  const clips = animations.filter(a => a.name && !seen.has(a.name) && (seen.add(a.name), true))
    .map(a => ({ id: newId(), source: a.name, name: a.name }));
  return { name, sourceFiles, clips, poses: [] };
}

export function normaliseCharacter(raw: Partial<CharacterDoc> | null | undefined): CharacterDoc {
  const d = raw ?? {};
  const clips = (Array.isArray(d.clips) ? d.clips : []).filter(c => c && typeof c.source === 'string').map(c => ({
    id: typeof c.id === 'string' ? c.id : newId(), source: c.source,
    name: typeof c.name === 'string' && c.name.trim() ? c.name : c.source, ...(c.hidden ? { hidden: true } : {}),
  }));
  // Poses are motion poses: the motion normaliser cleans them (it also adds a rest pose when there are
  // none, which a character's library does not want).
  const poses = Array.isArray(d.poses) && d.poses.length ? normaliseMotion({ poses: d.poses }).poses : [];
  const slots = d.slots && typeof d.slots === 'object'
    ? Object.fromEntries(Object.entries(d.slots).filter(([k, v]) => typeof k === 'string' && typeof v === 'string' && v)) : {};
  return {
    name: typeof d.name === 'string' && d.name.trim() ? d.name : 'Character',
    sourceFiles: Array.isArray(d.sourceFiles) ? d.sourceFiles.filter(f => typeof f === 'string') : [],
    clips, poses, ...(Object.keys(slots).length ? { slots } : {}),
    ...(d.rig ? { rig: normaliseRig(d.rig) } : {}),
    ...(d.materials && typeof d.materials === 'object'
      ? { materials: Object.fromEntries(Object.entries(d.materials).filter(([k, v]) => k && typeof v === 'string')) } : {}),
    ...(() => { const wrinkles = parseFaceWrinkles(d.face?.wrinkles); return wrinkles ? { face: { wrinkles } } : {}; })(),
    ...(d.studioSource && typeof d.studioSource.projectId === 'string' && typeof d.studioSource.modelId === 'string'
      ? { studioSource: { projectId: d.studioSource.projectId, modelId: d.studioSource.modelId, stamp: String(d.studioSource.stamp ?? '') } } : {}),
  };
}

/**
 * The model file of a character rigged here (rig/skinnedGlb.ts), beside its other public files. Never one of its
 * uploaded files' names: an asset's public and private files share one store, and the upload would be overwritten.
 */
export function characterModelName(doc: Pick<CharacterDoc, 'name'> & { sourceFiles?: string[] }): string {
  const taken = new Set((doc.sourceFiles ?? []).map(n => n.toLowerCase()));
  const stem = `${fileStem(doc.name, 'character')}.rigged`;
  let name = `${stem}.glb`;
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${stem}${i}.glb`;
  return name;
}

/** Where a character's model comes from, for Studio to import it: one of the two. */
export interface CharacterModelSource {
  /** The skinned .glb a character rigged here ships beside its public files (written by the caller). */
  model?: string;
  /** The files an uploaded character came as (its private files, read by Studio's sync by name). */
  source?: string[];
}

/**
 * The public files for Studio (see the header). The sidecar names the model (`from`) and the Creator materials its
 * parts wear (`materials`: the file's material name -> a Material asset), so Studio imports the model wearing them.
 */
export function exportCharacter(doc: CharacterDoc, _rig: MotionRig, skin: ExportSkin, animations: Animation[], from: CharacterModelSource = {}): ExportFile[] {
  const stem = fileStem(doc.name, 'character');
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const byName = new Map(animations.map(a => [a.name, a]));
  const clips = doc.clips.filter(c => !c.hidden && byName.has(c.source)).map(c => {
    const a = byName.get(c.source)!;
    return { name: c.name, samplers: a.samplers, channels: a.channels, ...(a.events?.length ? { events: a.events } : {}) };
  });
  const out: ExportFile[] = [
    { name: `${stem}.anim.json`, mime: 'application/json', bytes: enc({ clips, sourceSkin: storedSkin(skin), rigName: doc.name }) },
  ];
  const json = sidecar('character', { name: doc.name, clips: doc.clips }, 0, {
    name: doc.name, anim: `${stem}.anim.json`, clips: clips.map(c => c.name),
    ...(from.model ? { model: from.model } : from.source?.length ? { source: from.source } : {}),
    ...(doc.materials && Object.keys(doc.materials).length ? { materials: doc.materials } : {}),
    ...(doc.face?.wrinkles ? { face: { wrinkles: doc.face.wrinkles } } : {}),
    ...(doc.studioSource ? { studioSource: { projectId: doc.studioSource.projectId, modelId: doc.studioSource.modelId } } : {}),
  });
  out.push({ ...json, name: `${stem}.character.json` });
  return out;
}
