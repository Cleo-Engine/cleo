import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { DEFAULT_WRINKLE_REGIONS, Material, STANDARD_FACE_ID, TextureManager, faceLibrary } from 'cleo';
import type { FaceWrinklesDef } from 'cleo';
import type { AnimatedModel } from 'cleo/animation/animatedModel';
import { bakeWrinkleMask, flatNormalPixels, generateWrinkleCreases, wrinkleRegionMorphs, type WrinkleBakeMesh } from 'cleo/animation/face/wrinkleBake';
import { getCreatorFiles } from '@cleo/app-kit/creatorLibrary';
import { jobCard } from '@cleo/app-kit/feedback/jobCard';
import { toast } from '@cleo/app-kit/feedback/toastStore';
import type { WrinkleChoice } from '@cleo/app-kit/materials/editor/WrinklesFields';
import type { ExportFile } from '../../core/generator';
import { faceMapName, type CharacterDoc } from '../character';
import { decodeImagePixels, encodePng, imageMime, isImageName } from '../face/wrinkleImages';
import type { MotionStage } from './motionStage';

// The character's wrinkles on the stage (CharacterDoc.face): its wrinkle map and region mask registered as textures,
// a face that is the Standard one (made from its morphs) plus them, which the stage's Face node then plays, so the
// skin creases as the face moves (engine graphics/systems/wrinkleMaps.ts). Also what the Face tab's Wrinkles section
// does: pick or upload the maps, bake the region mask from the morphs, generate creases where there is no wrinkle map.
//
// Maps uploaded or made here are kept as the character's own files (`face.<name>`, faceMapName): sent with its next
// publish (`files`), then kept by name (`keepFiles`), so Studio's sync reads them with the rest.

type StagePart = MotionStage['parts'][number];

const morphsOf = (p: StagePart) => (p.node.model as AnimatedModel).morphTargets ?? null;

/**
 * The parts the wrinkles go over: those wearing the material `base` names, else the largest part with face shapes
 * and those sharing its material. Only parts with morphs (the face moves nothing else).
 */
export function wrinkleTargets(parts: readonly StagePart[], base: string | undefined): StagePart[] {
  const withMorphs = parts.filter(p => !!morphsOf(p));
  if (base) return withMorphs.filter(p => p.materialName === base);
  const largest = withMorphs.reduce<StagePart | null>((a, p) => (!a || p.node.model.geometry.vertexCount > a.node.model.geometry.vertexCount ? p : a), null);
  if (!largest) return [];
  return largest.materialName ? withMorphs.filter(p => p.materialName === largest.materialName) : [largest];
}

export interface CharacterWrinkles {
  wrinkles: FaceWrinklesDef | undefined;
  /** The character has face shapes to wrinkle with. */
  canWrinkle: boolean;
  images: WrinkleChoice[];
  over: WrinkleChoice[];
  set: (next: FaceWrinklesDef | undefined, label: string) => void;
  upload: (slot: 'normal' | 'mask', file: File) => void;
  /** Bake the region mask from the face shapes ('regions'), or make the wrinkled map too ('creases'). */
  make: (what: 'regions' | 'creases') => Promise<void>;
  busy: boolean;
  /** For the character's publish: maps made this session (their bytes), and the rest it keeps by name. */
  files: () => ExportFile[];
  keepFiles: () => string[];
  /** Bumped when a map is made or uploaded (the publish runs again). */
  version: number;
}

/**
 * `dressed`: what the parts wear now (useCharacterMaterials' `worn`): a new value once they are dressed, so the
 * wrinkles find the normal map of what the head wears, not of what it wore before.
 */
export function useCharacterWrinkles(stageRef: MutableRefObject<MotionStage | null>, character: CharacterDoc | null, characterId: string | null,
                                     charFiles: File[] | null, dressTick: number, dressed: unknown,
                                     setCharacter: (next: CharacterDoc, label: string) => void): CharacterWrinkles {
  const wrinkles = character?.face?.wrinkles;
  // Maps made or uploaded this session, by file name, for the character they were made for.
  const session = useRef<{ id: string | null; files: Map<string, ExportFile> }>({ id: null, files: new Map() });
  if (session.current.id !== characterId) session.current = { id: characterId, files: new Map() };
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const applied = useRef<{ faceId: string; textures: string[]; flattened: { material: Material; id: string }[] } | null>(null);
  const serial = useRef(0);

  const takenNames = useCallback(() => [...(charFiles ?? []).map(f => f.name), ...session.current.files.keys()], [charFiles]);

  const release = useCallback(() => {
    const a = applied.current;
    if (!a) return;
    applied.current = null;
    const stage = stageRef.current;
    if (stage?.faceNode && stage.faceNode.asset === a.faceId) stage.faceNode.asset = null;
    faceLibrary.remove(a.faceId);
    for (const f of a.flattened) if (f.material.textures.get('normalMap') === f.id) f.material.textures.delete('normalMap');
    // A frame later: the face lets go of the maps first.
    requestAnimationFrame(() => { for (const id of a.textures) TextureManager.Instance.removeTexture(id); });
  }, [stageRef]);

  /** A map's bytes: made here this session, kept with the upload, or stored beside the character. */
  const bytesOf = useCallback(async (name: string): Promise<{ bytes: Uint8Array; mime: string } | null> => {
    const made = session.current.files.get(name);
    if (made) return { bytes: made.bytes, mime: made.mime };
    const upload = charFiles?.find(f => f.name === name);
    if (upload) return { bytes: new Uint8Array(await upload.arrayBuffer()), mime: upload.type || imageMime(name) };
    if (!characterId) return null;
    const [stored] = await getCreatorFiles(characterId, [name]);
    return stored ? { bytes: new Uint8Array(await stored.blob.arrayBuffer()), mime: stored.mime || imageMime(name) } : null;
  }, [charFiles, characterId]);

  // On the stage: whenever the wrinkles, a map or the character shown changes.
  const key = wrinkles ? JSON.stringify(wrinkles) : '';
  useEffect(() => {
    const stage = stageRef.current;
    const w = character?.face?.wrinkles;
    if (!stage?.faceNode || !characterId || !w) { release(); return; }
    let cancelled = false;
    const tm = TextureManager.Instance;
    const made: string[] = [];
    void (async () => {
      const n = ++serial.current;
      const register = async (name: string | undefined) => {
        if (!name) return undefined;
        const src = await bytesOf(name);
        if (!src || cancelled) return undefined;
        const id = `creator.face.${characterId}/${n}/${name}`;
        tm.addTextureFromBytes(src.bytes, src.mime, { colorSpace: 'linear', wrapping: 'repeat' } as any, id);
        made.push(id);
        return id;
      };
      const normal = await register(w.normal);
      const mask = await register(w.mask);
      if (cancelled) { for (const id of made) tm.removeTexture(id); return; }
      if (!normal) { release(); for (const id of made) tm.removeTexture(id); return; }
      // The parts it goes over; one without a normal map gets a flat one the wrinkle map's size, or nothing would blend.
      const targets = wrinkleTargets(stage.parts, w.base);
      const flattened: { material: Material; id: string }[] = [];
      const lacking = targets.map(p => p.node.model.material).filter(m => m.constructor === Material && !m.textures.get('normalMap'));
      if (lacking.length) {
        await tm.whenLoaded();
        if (cancelled) { for (const id of made) tm.removeTexture(id); return; }
        const size = tm.getTexture(normal);
        const width = size?.width || 1024, height = size?.height || 1024;
        const id = `creator.face.${characterId}/${n}/flat`;
        tm.addTextureFromBytes(await encodePng({ pixels: flatNormalPixels(width, height), width, height }), 'image/png', { colorSpace: 'linear', wrapping: 'repeat' } as any, id);
        made.push(id);
        for (const m of new Set(lacking)) { m.textures.set('normalMap', id); flattened.push({ material: m, id }); }
      }
      if (cancelled) { for (const id of made) tm.removeTexture(id); return; }
      const base = w.base ? targets[0]?.node.model.material.textures.get('normalMap') ?? undefined : undefined;
      // The previous maps go once these are on.
      const previous = applied.current;
      applied.current = null;
      if (previous) {
        for (const f of previous.flattened) if (!flattened.some(x => x.material === f.material) && f.material.textures.get('normalMap') === f.id) f.material.textures.delete('normalMap');
        requestAnimationFrame(() => { for (const id of previous.textures) tm.removeTexture(id); });
      }
      const faceId = `creator-face:${characterId}`;
      faceLibrary.upsert({
        version: 2, id: faceId, name: `${character?.name ?? 'Character'} Face`, extends: STANDARD_FACE_ID, controls: {},
        wrinkles: { normal, ...(mask ? { mask } : {}), ...(base ? { base } : {}), regions: w.regions, ...(w.strength !== undefined ? { strength: w.strength } : {}) },
      });
      if (stage.faceNode) stage.faceNode.asset = faceId;
      applied.current = { faceId, textures: made, flattened };
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, characterId, dressTick, dressed, version, charFiles]);

  useEffect(() => () => release(), [release]);

  const parts = stageRef.current?.parts ?? [];
  const canWrinkle = parts.some(p => !!morphsOf(p));
  const images = useMemo<WrinkleChoice[]>(() => {
    const names = new Set<string>();
    for (const f of charFiles ?? []) if (isImageName(f.name)) names.add(f.name);
    for (const n of session.current.files.keys()) names.add(n);
    if (wrinkles?.normal) names.add(wrinkles.normal);
    if (wrinkles?.mask) names.add(wrinkles.mask);
    return [...names].map(value => ({ value, label: value }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [charFiles, key, version]);
  const over = useMemo<WrinkleChoice[]>(() => {
    const names = new Set<string>();
    for (const p of parts) if (morphsOf(p) && p.materialName) names.add(p.materialName);
    return [...names].map(value => ({ value, label: value }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dressTick, characterId]);

  const set = useCallback((next: FaceWrinklesDef | undefined, label: string) => {
    if (!character) return;
    const { face: _old, ...rest } = character;
    setCharacter(next ? { ...rest, face: { ...character.face, wrinkles: next } } : rest, label);
  }, [character, setCharacter]);

  const upload = useCallback((slot: 'normal' | 'mask', file: File) => {
    if (!character) return;
    void (async () => {
      const name = faceMapName(file.name, takenNames());
      session.current.files.set(name, { name, mime: file.type || imageMime(file.name), bytes: new Uint8Array(await file.arrayBuffer()) });
      setVersion(v => v + 1);
      const w = character.face?.wrinkles;
      if (slot === 'normal') set({ ...(w ?? { regions: DEFAULT_WRINKLE_REGIONS.map(r => [...r]) }), normal: name }, 'Wrinkle map');
      else if (w) set({ ...w, mask: name }, 'Wrinkle regions');
    })();
  }, [character, set, takenNames]);

  const make = useCallback(async (what: 'regions' | 'creases') => {
    const stage = stageRef.current;
    if (!stage || !character) return;
    const w = character.face?.wrinkles;
    const targets = wrinkleTargets(stage.parts, w?.base);
    if (!targets.length) { toast.error('This character has no face shapes to wrinkle with.'); return; }
    const card = jobCard({ title: what === 'regions' ? 'Baking the wrinkle regions' : 'Making the wrinkles', indeterminate: true });
    setBusy(true);
    try {
      const morphNames = [...new Set(stage.parts.flatMap(p => morphsOf(p)?.names ?? []))];
      const face = faceLibrary.resolve(STANDARD_FACE_ID, morphNames)?.def;
      if (!face) throw new Error('No face could be made from this character’s face shapes.');
      const regions = wrinkleRegionMorphs(face, w?.regions ?? DEFAULT_WRINKLE_REGIONS);
      if (!regions.some(r => r.size)) throw new Error('None of the face shapes crease a region (their names are not ones the face knows).');
      const meshes: WrinkleBakeMesh[] = targets.map(p => {
        const g = p.node.model.geometry;
        return { positions: g.positions, uvs: g.uvs, indices: g.indices, morphs: morphsOf(p)! };
      });
      // The size and the base: the head's own normal map (not a flat one the stage gave it), else 1024 square.
      const flat = applied.current?.flattened.map(f => f.id) ?? [];
      const baseId = targets.map(p => p.node.model.material.textures.get('normalMap')).find(id => id && !flat.includes(id));
      const src = baseId ? TextureManager.Instance.getSource(baseId) : null;
      const base = src ? await decodeImagePixels(src.bytes, src.mime) : null;
      const size = { width: base?.width ?? 1024, height: base?.height ?? 1024 };
      // A frame for the card to show before the work holds the page.
      await new Promise(r => requestAnimationFrame(() => r(null)));
      // A map made again keeps its name (and replaces the file); never an uploaded file's.
      const uploaded = (charFiles ?? []).map(f => f.name);
      const keep = (stem: string, pixels: Uint8Array) => encodePng({ pixels, ...size }).then(bytes => {
        const name = faceMapName(`${stem}.png`, [...uploaded, ...[...session.current.files.keys()].filter(n => n !== `face.${stem}.png`)]);
        session.current.files.set(name, { name, mime: 'image/png', bytes });
        return name;
      });
      let next: FaceWrinklesDef;
      const targetMaterial = targets[0].materialName;
      if (what === 'regions') {
        if (!w) throw new Error('Pick or make a wrinkle map first.');
        next = { ...w, mask: await keep('wrinkle-regions', bakeWrinkleMask(meshes, regions, size)) };
      } else {
        const normal = await keep('wrinkles', generateWrinkleCreases(meshes, regions, { ...size, ...(base ? { base: base.pixels } : {}) }));
        const mask = w?.mask ?? await keep('wrinkle-regions', bakeWrinkleMask(meshes, regions, size));
        next = { ...(w ?? { regions: DEFAULT_WRINKLE_REGIONS.map(r => [...r]) }), normal, mask, ...(targetMaterial && !w?.base ? { base: targetMaterial } : {}) };
      }
      setVersion(v => v + 1);
      set(next, what === 'regions' ? 'Bake wrinkle regions' : 'Make wrinkles');
      card.done();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      card.failed(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  }, [character, charFiles, set, stageRef]);

  const files = useCallback(() => {
    const used = new Set([wrinkles?.normal, wrinkles?.mask].filter(Boolean) as string[]);
    return [...session.current.files.values()].filter(f => used.has(f.name));
  }, [wrinkles?.normal, wrinkles?.mask]);
  const keepFiles = useCallback(() => {
    const uploaded = new Set((charFiles ?? []).map(f => f.name));
    return [wrinkles?.normal, wrinkles?.mask].filter((n): n is string => !!n && !uploaded.has(n) && !session.current.files.has(n));
  }, [charFiles, wrinkles?.normal, wrinkles?.mask]);

  return { wrinkles, canWrinkle, images, over, set, upload, make, busy, files, keepFiles, version };
}
