import { Material, applyFoliageSurface, applyInteraction, applyMaterialExtras, applyWind, setFoliage } from '../material';
import type { GltfMaterialDescriptor } from './gltfLoader';
import { basicColorOf } from './importMaterialRules';

/**
 * The live Material a parsed material description becomes, its texture slots already resolved to texture ids. The
 * one place every import route builds its materials, so a glTF, an FBX and an OBJ that say the same thing come out
 * the same. PBR, or Basic for a description the import rules made unlit.
 */
export function materialFromDescriptor(d: GltfMaterialDescriptor, textures: Record<string, string | undefined>): Material {
    const config = {
        side: d.doubleSided ? 'double' as const : 'front' as const,
        transparent: d.transparent,
        ...(d.translucentShadow ? { translucentShadow: true } : {}),
        ...(d.alphaFromTexture ? { alphaFromTexture: true } : {}),
        ...(d.opacityFromMask ? { opacityFromMask: true } : {}),
        ...(d.depthWrite ? { depthWrite: true } : {}),
    };
    if (d.shading === 'basic') {
        const basic = Material.Basic({
            color: basicColorOf(d),
            opacity: d.opacity,
            texture: textures.baseColorTexture,
            alphaCutoff: d.alphaCutoff || undefined,
            mask: textures.mask,
        }, config);
        if (d.materialExtras) applyMaterialExtras(basic, d.materialExtras);
        return basic;
    }
    const material = Material.PBR({
        baseColor: d.baseColor,
        metallic: d.metallic,
        roughness: d.roughness,
        ...(d.reflectance !== undefined ? { reflectance: d.reflectance } : {}),
        ...(d.factorsScaleMaps ? { factorsScaleMaps: true } : {}),
        opacity: d.opacity,
        // Undefined, not 0, when a recovered mask should pick up its 0.5 default (applyMask); 0 otherwise.
        alphaCutoff: d.alphaCutoff ?? 0,
        translucency: d.translucency ?? 0,
        translucencyTint: d.translucencyTint,
        emissiveFactor: d.emissiveFactor,
        emissiveIntensity: d.emissiveIntensity ?? 1,
        textures
    }, config);
    if (d.wind) applyWind(material, d.wind);
    if (d.interaction) applyInteraction(material, d.interaction);
    if (d.foliage) { setFoliage(material, true); applyFoliageSurface(material, d.foliage); }
    if (d.materialExtras) applyMaterialExtras(material, d.materialExtras);
    return material;
}
