// A World's surfaces as a LANDSCAPE MATERIAL: what the preview paints the landscape with, and what a publish writes
// beside the terrain (`world_material.json` and the maps it names) for Studio to build the same landscape material
// from (app-kit landscape/landscapeMaterial.ts, the one builder both use). Each surface is a generated kind or the
// user's own maps, tinted, repeated every `tiling` metres.

import {
  LANDSCAPE_MAP_KEYS, LANDSCAPE_SURFACE_DEFAULTS, type LandscapeMapKey, type LandscapeMaterialFile, type LandscapeSurfaceDesc,
} from '@cleo/app-kit/landscape/landscapeMaterial';
import type { ExportFile } from '../../core/generator';
import { requestSurface } from '../../surfaces/surfaceClient';
import type { SurfaceKind } from '../../surfaces/kinds';
import type { WorldDoc } from '../worldDoc';
import type { SurfaceLayer } from './surfaceDoc';
import { publishedRule, seaMetresOf } from './liveRule';

/** The size the generated kinds are made at, for the preview and for a publish alike. */
export const SURFACE_MAP_SIZE = 512;

/** The surfaces a landscape material is made of: the base, then every enabled one above it. */
export function materialSurfaces(doc: Pick<WorldDoc, 'surfaces'>): SurfaceLayer[] {
  return doc.surfaces.filter((s, i) => i === 0 || s.enabled);
}

/** Whether foliage grows on it: as set, else on grass and forest floor. */
export function surfaceAllowsFoliage(s: SurfaceLayer): boolean {
  return s.preview.allowFoliage ?? (s.preview.kind === 'grass' || s.preview.kind === 'forest');
}

/**
 * A surface for the landscape-material builder, with the texture ids its maps are drawn from. `index` is its place in
 * the document's stack (0 the base): a live surface above the base carries its rule (`seaMetres` the world's sea level).
 */
export function surfaceDesc(s: SurfaceLayer, textures: Partial<Record<LandscapeMapKey, string | null>>, index: number, seaMetres = 0): LandscapeSurfaceDesc {
  const rule = publishedRule(s, index, seaMetres);
  return {
    id: s.id, name: s.name, tint: [...s.preview.tint], tiling: s.preview.tiling, heightBlend: s.preview.heightBlend,
    normalStrength: s.preview.normalStrength ?? LANDSCAPE_SURFACE_DEFAULTS.normalStrength,
    antiTiling: s.preview.antiTiling ?? LANDSCAPE_SURFACE_DEFAULTS.antiTiling,
    allowFoliage: surfaceAllowsFoliage(s), textures, ...(rule ? { rule } : {}),
  };
}

/** The private file a surface's own map is kept in: `surfmap_<surfaceId>_<map>.<ext>`. */
export function surfaceMapFileName(surfaceId: string, key: LandscapeMapKey, sourceName: string): string {
  const ext = (/\.(png|jpe?g|webp)$/i.exec(sourceName)?.[1] ?? 'png').toLowerCase();
  return `surfmap_${surfaceId}_${key}.${ext}`;
}

/** The surface and map a private file holds, or null when it is not a surface map. */
export function parseSurfaceMapFileName(name: string): { surfaceId: string; key: LandscapeMapKey } | null {
  const m = /^surfmap_(.+)_(albedo|normal|orm|height)\.(png|jpe?g|webp)$/i.exec(name);
  return m ? { surfaceId: m[1], key: m[2].toLowerCase() as LandscapeMapKey } : null;
}

const mime = (name: string) => (/\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.webp$/i.test(name) ? 'image/webp' : 'image/png');

type MaterialDoc = Pick<WorldDoc, 'surfaces'> & Partial<Pick<WorldDoc, 'settings'>>;

/** What decides the published material: every enabled surface's name, look and live rule. Not the terrain. */
export function materialKey(doc: MaterialDoc): string {
  const sea = seaMetresOf(doc);
  return JSON.stringify(materialSurfaces(doc).map(s => [s.id, s.name, s.preview, publishedRule(s, doc.surfaces.indexOf(s), sea)]));
}

/**
 * The files a publish writes for the surfaces' landscape material: each generated kind's maps once
 * (`world_surf_<kind>_<map>.png`), each user map (`world_surfmap_<surfaceId>_<map>.<ext>`), and `world_material.json`
 * naming them per surface. `userMaps` holds the private files' bytes by name.
 */
export async function materialFiles(doc: MaterialDoc, userMaps: ReadonlyMap<string, Uint8Array>): Promise<ExportFile[]> {
  const surfaces = materialSurfaces(doc);
  const files: ExportFile[] = [];
  const kinds = new Map<SurfaceKind, Partial<Record<LandscapeMapKey, string>>>();
  const entries: LandscapeMaterialFile['surfaces'] = [];
  for (const s of surfaces) {
    const maps: Partial<Record<LandscapeMapKey, string>> = {};
    const own = s.preview.maps ?? {};
    const needsKind = LANDSCAPE_MAP_KEYS.some(k => !own[k] || !userMaps.has(own[k]!));
    if (needsKind && !kinds.has(s.preview.kind)) {
      const png = await requestSurface(s.preview.kind, SURFACE_MAP_SIZE, 1);
      const named: Partial<Record<LandscapeMapKey, string>> = {};
      for (const k of LANDSCAPE_MAP_KEYS) {
        const name = `world_surf_${s.preview.kind}_${k}.png`;
        files.push({ name, mime: 'image/png', bytes: png[k] });
        named[k] = name;
      }
      kinds.set(s.preview.kind, named);
    }
    for (const k of LANDSCAPE_MAP_KEYS) {
      const privateName = own[k];
      const bytes = privateName ? userMaps.get(privateName) : undefined;
      if (privateName && bytes) {
        const name = `world_${privateName}`;
        files.push({ name, mime: mime(privateName), bytes });
        maps[k] = name;
      } else maps[k] = kinds.get(s.preview.kind)?.[k];
    }
    const { textures: _none, ...desc } = surfaceDesc(s, {}, doc.surfaces.indexOf(s), seaMetresOf(doc));
    entries.push({ ...desc, kind: s.preview.kind, maps });
  }
  const json: LandscapeMaterialFile = { format: 'cleo-landscape-material', version: 1, surfaces: entries };
  files.push({ name: 'world_material.json', mime: 'application/json', bytes: new TextEncoder().encode(JSON.stringify(json, null, 2)) });
  return files;
}
