import type { GltfImageSource, GltfParseResult } from 'cleo/graphics/utils/gltfLoader';
import type { AssimpTextureSlots } from 'cleo/graphics/utils/assimpLoader';

// What the import review (CharacterImportReview.tsx) shows of a model before anything is stored: what it is
// (rigged, or static to rig here), its skeleton, clips and morphs, its materials and the maps each one draws, the
// images the file names but the upload lacks, and the wrinkle maps found among the files by name. Pure: it reads
// the parse (core/riggedImport.ts `parseRiggedDescriptors`) and the file names, so it is tested on its own.

/** One map of a material, as the review lists it. */
export interface ReviewSlot {
  /** The material slot (`baseColorTexture`, `normalMap`...). */
  slot: string;
  /** How the review names it: "Base colour", "Normal"... */
  label: string;
  /** The image it draws: a file's name, or what the model calls an image kept inside it. */
  image: string;
  /** The model names the image, and the upload does not have it. */
  missing: boolean;
}

export interface ReviewMaterial {
  name: string;
  slots: ReviewSlot[];
}

export interface ImportReview {
  /** The model file's name, and the name it is given (the file's, without its extension). */
  fileName: string;
  name: string;
  /** A mesh is bound to a skeleton: posed at once. Else static, rigged here (Rig mode). */
  rigged: boolean;
  bones: number;
  meshes: number;
  /** The clips the file carries, by name. */
  clips: string[];
  /** The face's shapes (morph targets) across the meshes, counted once per name. */
  morphs: number;
  materials: ReviewMaterial[];
  /** Images the model names that are neither in the upload nor inside the model. */
  missing: string[];
  /** Wrinkle maps found among the uploaded images by name (see `detectWrinkleMaps`). */
  wrinkles: WrinkleFiles;
}

export interface WrinkleFiles {
  /** The wrinkled normal map. */
  normal?: string;
  /** The region mask (its red, green, blue and alpha mark four regions). */
  mask?: string;
}

const SLOT_LABEL: Record<string, string> = {
  baseColorTexture: 'Base colour', metallicRoughnessTexture: 'Metal / rough', normalMap: 'Normal', occlusionMap: 'Occlusion',
  emissiveMap: 'Emission', mask: 'Opacity', specularMap: 'Specular', metallicMap: 'Metallic', roughnessMap: 'Roughness',
};
const SLOT_ORDER = Object.keys(SLOT_LABEL);

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const IMAGE = /\.(png|jpe?g|tga|bmp|webp|tiff?|dds)$/i;

/**
 * Wrinkle maps among the uploaded files, by name: an image whose name says wrinkle and normal (`nrm`, `nor`, `_n`)
 * is the wrinkled normal map; one that says wrinkle and mask (or region, or `_m`) the region mask. A wrinkle image
 * that says neither is taken as the normal map when there is only one.
 */
export function detectWrinkleMaps(fileNames: readonly string[]): WrinkleFiles {
  const images = fileNames.filter(n => IMAGE.test(n) && /wrinkle/i.test(baseName(n)));
  const words = (n: string) => baseName(n).replace(IMAGE, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const isNormal = (n: string) => words(n).some(w => /^(normal|normals|nrm|nor|nml|n)$/.test(w));
  const isMask = (n: string) => words(n).some(w => /^(mask|masks|region|regions|msk|m)$/.test(w));
  const normal = images.find(n => isNormal(n) && !isMask(n)) ?? (images.length === 1 && !isMask(images[0]) ? images[0] : undefined);
  const mask = images.find(n => isMask(n) && n !== normal);
  return { ...(normal ? { normal } : {}), ...(mask ? { mask } : {}) };
}

/** What an image of the parse is called, and whether the upload lacks it. */
function imageLabel(parse: GltfParseResult, index: number, files: ReadonlySet<string>): { image: string; missing: boolean } {
  const img: GltfImageSource | undefined = parse.images[index];
  const named = parse.imageNames?.[index];
  if (!img) return { image: named ?? `image ${index + 1}`, missing: true };
  switch (img.kind) {
    case 'file': return { image: baseName(img.fileName), missing: false };
    case 'bytes': return { image: img.name ?? named ?? 'inside the model', missing: false };
    case 'dataUri': return { image: named ?? 'inside the model', missing: false };
    case 'path': return { image: baseName(img.uri), missing: !files.has(baseName(img.uri).toLowerCase()) };
    default: return { image: img.uri ? baseName(img.uri) : (named ?? 'an image'), missing: !(img.uri && files.has(baseName(img.uri).toLowerCase())) };
  }
}

/** The review of a parsed model and the files it came with. `recovered`: the maps an .fbx's own reader found. */
export function reviewImport(parse: GltfParseResult, fileNames: readonly string[], fileName: string,
                             recovered?: readonly AssimpTextureSlots[]): ImportReview {
  const files = new Set(fileNames.map(n => baseName(n).toLowerCase()));
  const embedded = new Set((parse.embedded ?? []).map(e => baseName(e.name).toLowerCase()));
  const used = new Set<number>();
  for (const m of parse.meshes) used.add(m.materialIndex);
  const materials: ReviewMaterial[] = [];
  const missing = new Set<string>();
  parse.materials.forEach((m, i) => {
    if (!used.has(i)) return;
    const slots: ReviewSlot[] = [];
    for (const slot of SLOT_ORDER) {
      const index = (m.textures as Record<string, number | undefined>)[slot];
      if (index === undefined) continue;
      const { image, missing: lacks } = imageLabel(parse, index, files);
      slots.push({ slot, label: SLOT_LABEL[slot], image, missing: lacks });
      if (lacks) missing.add(image);
    }
    // The maps an .fbx names that its conversion did not wire up: found among the upload, inside the model, or missing.
    for (const [slot, name] of Object.entries(recovered?.[i] ?? {})) {
      if (!name || slots.some(s => s.slot === slot)) continue;
      const key = baseName(name).toLowerCase();
      const lacks = !files.has(key) && !embedded.has(key);
      slots.push({ slot, label: SLOT_LABEL[slot] ?? slot, image: baseName(name), missing: lacks });
      if (lacks) missing.add(baseName(name));
    }
    materials.push({ name: m.name || `Material ${materials.length + 1}`, slots });
  });
  const morphNames = new Set<string>();
  for (const mesh of parse.meshes) for (const n of mesh.morph?.targets.names ?? []) morphNames.add(n);
  const skin = parse.skins.find(Boolean);
  return {
    fileName,
    name: fileName.replace(/\.[^.]+$/, '') || 'Character',
    rigged: parse.meshes.some(m => !!m.jointIndices && !!m.jointWeights),
    bones: skin?.joints.length ?? 0,
    meshes: parse.meshes.length,
    clips: [...new Set(parse.animations.map(a => a.name).filter(Boolean))],
    morphs: morphNames.size,
    materials,
    missing: [...missing],
    wrinkles: detectWrinkleMaps(fileNames),
  };
}

/**
 * Supplied images matched to what is missing, by file name (case aside): the files to add, and how many of those
 * given matched nothing.
 */
export function matchMissing(missing: readonly string[], supplied: readonly File[]): { files: File[]; ignored: number } {
  const wanted = new Set(missing.map(n => n.toLowerCase()));
  const files = supplied.filter(f => wanted.has(baseName(f.name).toLowerCase()));
  return { files, ignored: supplied.length - files.length };
}
