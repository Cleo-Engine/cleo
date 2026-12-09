import { Material, clamp } from 'cleo'
import type { MaterialMapSlot } from './types'

// A PBR material from a source's texture set: one texture id per map (already registered), and the real-world
// size one repeat covers, when the source knows it.
//
//  - `orm` (occlusion, roughness, metalness packed in R, G, B, as glTF and Poly Haven's `arm` pack them) fills all
//    three source slots with the one texture, which the engine's packer reads as already packed (texturePacker.ts).
//    Separate maps fill their own slots.
//  - With a size, the material projects instead of reading the mesh's uv (`box`, one repeat per `size` metres,
//    UvConfig in the engine): dropped on a primitive whose uv runs 0..1 per face whatever its size, a 2 m plank
//    texture still shows at 2 m. Without one it keeps the mesh's uv.
//  - A height map becomes parallax (displacementMap, read from red, white high), its depth a small fraction of
//    one repeat: relief that reads at a glance without swimming.
//  - An emissive map glows at its own colour (emissive factor 1, which the map scales); an opacity map is a cutout
//    mask (read from red, cut at 0.5: a leaf, a grate, a lace curtain).

export type MaterialMapIds = Partial<Record<MaterialMapSlot, string>>

/** The relief depth for a repeat `width` metres across: 2% of it, kept between 5 mm and 5 cm. */
export function reliefDepth(width: number | undefined): number {
  return clamp(0.02 * (width && width > 0 ? width : 1), 0.005, 0.05)
}

export function materialFromMaps(maps: MaterialMapIds, sizeMetres?: readonly [number, number]): Material {
  const orm = maps.orm
  const width = sizeMetres?.[0]
  return Material.PBR({
    baseColor: [1, 1, 1],
    // The maps decide: a factor of 1 passes the metalness map through, and with none a surface is not metal.
    metallic: orm || maps.metallic ? 1 : 0,
    roughness: 1,
    // glTF's rule, as every import: the factors (1 here) scale the maps.
    factorsScaleMaps: true,
    textures: {
      baseColorTexture: maps.baseColor,
      normalMap: maps.normal,
      roughnessMap: orm ?? maps.roughness,
      metallicMap: orm ?? maps.metallic,
      occlusionMap: orm ?? maps.occlusion,
      displacementMap: maps.displacement,
      emissiveMap: maps.emissive,
      mask: maps.opacity,
    },
    ...(maps.emissive ? { emissiveFactor: [1, 1, 1] } : {}),
    ...(maps.displacement ? { displacementScale: reliefDepth(width), depthSpace: 'world' as const, invertHeight: false } : {}),
    ...(width && width > 0 ? { uvProjection: 'box' as const, uvWorldSize: width } : {}),
  })
}
