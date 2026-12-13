// What a file is to the Creator, by its name alone: a rigged model, a video or a motion. Kept apart from the
// importers (core/creatorImports.ts), which load the engine, so the viewport's drop check and its tests stay light.

/** The files a model import reads: one model file (rigged, or static to rig here) and what it references. */
export const RIGGED_ACCEPT = '.fbx,.glb,.gltf,.obj,.mtl,.bin,.png,.jpg,.jpeg,.tga';

export const isModelFile = (name: string) => /\.(fbx|glb|gltf|obj)$/i.test(name);

/** File extensions the video picker offers (what browsers can usually decode once demuxed). */
export const VIDEO_ACCEPT = '.mp4,.m4v,.mov,.webm,.mkv,video/*';

export const isVideoFile = (name: string) => /\.(mp4|m4v|mov|webm|mkv)$/i.test(name);

/** Every file the Creator takes in, for a file picker. */
export const IMPORT_ACCEPT = `${RIGGED_ACCEPT},.json,${VIDEO_ACCEPT}`;

/** What a set of files would be imported as, or null with the reason it would not. */
export type ImportKind = 'character' | 'video' | 'motion';
export function classifyImport(files: readonly File[]): { kind: ImportKind } | { kind: null; reason: string } {
  if (!files.length) return { kind: null, reason: 'No files.' };
  const videos = files.filter(f => isVideoFile(f.name));
  if (videos.length) {
    return videos.length === 1 && files.length === 1 ? { kind: 'video' }
      : { kind: null, reason: 'Drop one video at a time, on its own.' };
  }
  if (files.every(f => /\.json$/i.test(f.name))) return { kind: 'motion' };
  if (files.some(f => isModelFile(f.name))) return { kind: 'character' };
  if (files.some(f => /\.(stl|ply|usdz?|blend|dae|3ds|max|ma|mb)$/i.test(f.name))) {
    return { kind: null, reason: 'That format is not read here: export the model as .glb (or .fbx) and drop that.' };
  }
  return { kind: null, reason: 'Drop a model (.glb, .gltf with its .bin and textures, .fbx, or .obj with its .mtl; rigged, or not yet) or a video (.mp4, .mov, .webm).' };
}
