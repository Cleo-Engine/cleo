import { Logger, Material, type CustomMaterial } from 'cleo'
import { newCustomMaterial } from '@cleo/app-kit/materials/customMaterials'
import { useAssetLibrary } from '../AssetLibraryContext'
import { buildMaterialAsset, type MaterialAsset } from '../../utils/materials'
import { compileShader } from '../../utils/compileShader'
import { placeAssetsIn } from '../../utils/vfsPlacements'
import { effectShader, type ScreenEffect } from './effects'

/** `base`, or `base 2`, `base 3`... while another material has the name. */
function freeName(base: string, materials: readonly MaterialAsset[]): string {
  const taken = new Set(materials.map(m => m.name.toLowerCase()))
  let name = base
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = `${base} ${i}`
  return name
}

/** Making the Screen materials the Post-Processing section adds: a ready-made effect, or a shader to write. */
export function useScreenEffects() {
  const { materials, addMaterial } = useAssetLibrary()

  const file = (material: Material, name: string): MaterialAsset => {
    const asset = buildMaterialAsset(material, freeName(name, materials), '')
    placeAssetsIn('/Materials', 'material', [asset.id])   // before it joins the library: the explorer files it there
    addMaterial(asset)
    return asset
  }

  return {
    /**
     * A material of the project's own from a ready-made effect, compiled for both backends. `rows`: the camera's
     * reference height, for the effects that count rows of art. Null, with the reason in the console, when it could
     * not be made.
     */
    createEffect: async (effect: ScreenEffect, rows?: number): Promise<MaterialAsset | null> => {
      try {
        const { json, warning } = await compileShader(null, effectShader(effect, rows))
        if (warning) Logger.warn(`${effect.label}: ${warning}`, 'Studio')
        return file(Material.parse(json), effect.label)
      } catch (e) {
        Logger.error(`${effect.label} could not be added: ${e instanceof Error ? e.message : String(e)}`, 'Studio')
        return null
      }
    },
    /** A Screen material holding the starting shader, to write from. */
    createShader: (): MaterialAsset => file(newCustomMaterial(null, 'screen') as CustomMaterial, 'Screen Shader'),
  }
}
