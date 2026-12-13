import { useState, useEffect, useMemo, useReducer } from 'react';
import { ModelNode, Material, CustomMaterial, TERRAIN_RELIEF_ENABLED, emissiveExposureWeightOf, setEmissiveExposureWeight,
         FOLIAGE_STARTER, applyFoliageSurface, applyInteraction, applyWind, foliageSurfaceOf, isFoliageMaterial,
         EXTRAS, extrasFor, extraFieldsFor, extraValues, isExtraOn, applyExtra, applyExtraPreset, setMaterialExtra, type ExtraId } from 'cleo';
import { useMaterialEditorHost } from './MaterialEditorHost';
import { newCustomMaterial } from '../customMaterials';
import Collapsable from '../../ui/Collapsable';
import TextureInspector from './TextureInspector';
import UvMappingSection from './UvMappingSection';
import { PropertyTable, PropertyRow, Field, Select, NumberInput, Slider, Toggle, ColorInput, Section, DocScope, MarkedValue, ICON_CATEGORY_TEXT } from '../../ui';
import { CutoutSection, FoliageSections, PbrPropertiesSection, type MaterialFieldValues, type MaterialPatch } from '../MaterialFields';
import { MaterialIcon, ExtrasIcon, FoliageIcon, SubsurfaceIcon, ClearcoatIcon, AnisotropyIcon, IridescenceIcon, WetnessIcon,
         CoverIcon, RimGlowIcon, DissolveIcon, RefractionIcon, DepthFadeIcon, FresnelOpacityIcon, DistanceFadeIcon,
         BackFacesIcon } from './materialIcons';
import { MaterialExtras, type ExtraValue } from '../MaterialExtras';
import { PBR_TEXTURE_SLOTS, TextureSlotFrame } from '../TextureSlots';

/** A colour as `#rrggbb`, black when absent. */
const vec3ToHex = (v: ArrayLike<number> | undefined): string => {
  if (!v || v.length < 3) return '#000000';
  const c = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0');
  return `#${c(v[0])}${c(v[1])}${c(v[2])}`;
};

/**
 * `submesh`: which of a merged model's materials to edit (the inspector's inline instance editor); the first by
 * default. `onEdit`: called for every edit instead of announcing it as an edit of the node (the inline editor stores
 * an instance asset rather than changing the node, see MaterialSlot).
 */
export default function MaterialEditor(props: {node: ModelNode; submesh?: number; onEdit?: () => void}) {
  if (!props.node.model) {
    return <div>No model available for this node.</div>;
  }

  const model = props.node.model;
  const slot = props.submesh ?? 0;
  // Read fresh each time: a switch to or from a custom shader swaps the slot's material object.
  const mat = (): Material => (slot > 0 ? model.materials[slot] : undefined) ?? model.material;
  const setMat = (m: Material) => { if (slot > 0 && slot < model.materials.length) model.materials[slot] = m; else model.material = m; };
  const material = mat();

  // A terrain paint layer, which mounts this Studio whole. HOISTED above `detectShaderType`, which
  // reads it: at its old position further down it is still in the temporal dead zone when the
  // `useState` below calls that function, which is a ReferenceError on every mount.
  //
  // It gates the Cel option, because terrain is DEFERRED-ONLY (Terrain._deriveLayerSurface switches on
  // TerrainBaseType) and cel is forward-only — a cel terrain layer would silently render as PBR.
  const isTerrain = (material as any).terrainMaterial === true
    || (material as any).foliageInclude !== undefined;

  // Foliage is not a shading model here any more: it is one of the material's EXTRAS (the Extras card below,
  // graphics/materialExtras.ts), the `material.foliage` flag on top of its shading.
  type ShaderType = 'basic' | 'blinn_phong' | 'pbr' | 'cel' | 'custom';
  // ORDER MATTERS. `basic` is the fallthrough, so every type that is not basic must be matched before
  // it: a 'cel' material read as basic would have `material.type` rewritten to 'basic' by the seeding
  // effect below, destroying it just by opening the inspector. `custom` stays first because a
  // `custom:<hash>` key is base36 and can itself contain the substring 'cel'.
  const detectShaderType = (m: Material): ShaderType => {
    const t = m.type as string;
    return t.startsWith('custom') ? 'custom'
      : (t.includes('blinn_phong') || t.includes('default')) ? 'blinn_phong'
      : t.includes('pbr') ? 'pbr'
      : (!isTerrain && t.includes('cel')) ? 'cel' : 'basic';
  };
  const isPbrLike = (t: ShaderType) => t === 'pbr';
  const [shaderType, setShaderType] = useState<ShaderType>(detectShaderType(material));

  const [diffuse, setDiffuse] = useState(vec3ToHex(material.properties.get('diffuse')));
  const [specular, setSpecular] = useState(vec3ToHex(material.properties.get('specular')));
  const [ambient, setAmbient] = useState(vec3ToHex(material.properties.get('ambient')));
  const [shininess, setShininess] = useState(material.properties.get('shininess') || 32);
  const [emission, setEmission] = useState(vec3ToHex(material.properties.get('emissive')));

  // PBR properties and Wind are drawn by the shared app-kit sections, which take values rather than
  // state: they read the live material each render, and a write bumps this to re-render.
  const [, bumpShared] = useReducer((n: number) => n + 1, 0);

  // Cel. `diffuse`/`specular`/`ambient`/`shininess`/`emissive` are shared with Blinn-Phong and already
  // have state above; only the toon-specific controls need their own.
  const [bands, setBands] = useState<number>(material.properties.get('bands') ?? 3);
  const [bandSoftness, setBandSoftness] = useState<number>(material.properties.get('bandSoftness') ?? 0.02);
  const [specularThreshold, setSpecularThreshold] = useState<number>(material.properties.get('specularThreshold') ?? 0.5);
  const [rimColor, setRimColor] = useState<string>(vec3ToHex(material.properties.get('rimColor') || [1,1,1]));
  const [rimPower, setRimPower] = useState<number>(material.properties.get('rimPower') ?? 4);
  const [rimStrength, setRimStrength] = useState<number>(material.properties.get('rimStrength') ?? 0.35);
  // Whether a ramp texture is assigned, which decides if the Bands slider means anything. TextureInspector
  // mutates `material.textures` in place and announces it only on the bus, so this has to follow the bus
  // rather than be read once at render — otherwise the control goes stale the moment a ramp is dropped in.
  const [hasRamp, setHasRamp] = useState<boolean>(!!material.textures.get('rampMap'));
  // Parallax occlusion depth; inert without a Height map.
  const [dispScale, setDispScale] = useState<number>(
    (material as any).displacementScale ?? material.properties.get('dispScale') ?? 0.05);
  // Which unit that depth is in. Terrain has its own (metres, baked) and never shows this control.
  const [depthInWorld, setDepthInWorld] = useState<boolean>(
    material.properties.get('depthInWorld') !== false);
  // World units spanned by one UV unit on THIS mesh. The number that decides whether a uv depth means
  // millimetres or metres, and the one thing that made parallax on an atlas-mapped scan unusable while
  // looking correct on every primitive: a tiling material puts one repeat inside a few centimetres, a
  // photogrammetry scan puts one repeat around the whole object (measured: 47.97 on a scanned branch).
  const worldPerUv = useMemo(
    () => (model.geometry ? model.geometry.worldPerUv() : 1),
    [model.geometry, (model.geometry as any)?.geometryVersion]);

  // Whether the Height map is really a DEPTH map (white = deep), the convention most downloaded PBR
  // packs ship. Nothing can detect this from the bytes, and the wrong answer inverts the relief.
  const [invertHeight, setInvertHeight] = useState<boolean>(
    !!((material as any).invertHeight ?? material.properties.get('invertHeight')));
  // Also discard where the march walks off its uv tile, so a FLAT face's outline follows the height
  // field. Curved surfaces need no switch: the march bends with them and discards on its own.
  const [clipSilhouette, setClipSilhouette] = useState<boolean>(!!material.properties.get('clipSilhouette'));
  // `isTerrain` is declared at the top of the component — a terrain layer marches its height map
  // exactly as a standard material does, so Depth and Invert apply, but Clip silhouette does not: that
  // test is against a 0..1 uv chart and terrain is tiled, so it has no border to clip to.
  // Cutout threshold, shared by every shader type. 0 means no cutout.
  const [alphaCutoff, setAlphaCutoff] = useState<number>(material.properties.get('alphaCutoff') ?? 0);
  const [defaultOpacity, setDefaultOpacity] = useState<number>(material.properties.get('opacity') ?? 1);

  const [basicColor, setBasicColor] = useState(
    vec3ToHex(material.properties.get('color') ?? [1,1,1])
  );
  const [basicOpacity, setBasicOpacity] = useState<number>(
    material.properties.get('opacity') ?? 1
  );

  const [options, setOptions] = useState<{ wireframe: boolean; transparent: boolean; side: 'front' | 'back' | 'double'; castShadow: boolean; probeable: boolean; receiveDecals: boolean; translucentShadow: boolean;
                                          alphaFromTexture: boolean; opacityFromMask: boolean; depthWrite: boolean }>(
  {
    wireframe: material.config.wireframe ?? false,
    transparent: material.config.transparent ?? false,
    side: material.config.side ?? 'front',
    castShadow: material.config.castShadow ?? false,
    probeable: material.config.probeable ?? true,
    receiveDecals: material.config.receiveDecals !== false,
    translucentShadow: material.config.translucentShadow === true,
    alphaFromTexture: material.config.alphaFromTexture === true,
    opacityFromMask: material.config.opacityFromMask === true,
    depthWrite: material.config.depthWrite === true,
  });

  useEffect(() => {
    setShaderType(detectShaderType(material));

    setDiffuse(vec3ToHex(material.properties.get('diffuse')));
    setSpecular(vec3ToHex(material.properties.get('specular')));
    setAmbient(vec3ToHex(material.properties.get('ambient')));
    setShininess(material.properties.get('shininess') || 32);
    setEmission(vec3ToHex(material.properties.get('emissive')));

    setDefaultOpacity(material.properties.get('opacity') ?? 1);

    setBasicColor(vec3ToHex(material.properties.get('color') ?? [1,1,1]));
    setBasicOpacity(material.properties.get('opacity') ?? 1);

    setOptions({
      wireframe: material.config.wireframe ?? false,
      transparent: material.config.transparent ?? false,
      side: material.config.side ?? 'front',
      castShadow: material.config.castShadow ?? false,
      probeable: material.config.probeable ?? true,
      receiveDecals: material.config.receiveDecals !== false,
      translucentShadow: material.config.translucentShadow === true,
      alphaFromTexture: material.config.alphaFromTexture === true,
      opacityFromMask: material.config.opacityFromMask === true,
      depthWrite: material.config.depthWrite === true,
    });

  }, [props.node])

  useEffect(() => {
    // Custom materials own their type key (a content hash) and properties; the instance swap to and from
    // CustomMaterial happens in handleShaderTypeChange.
    if (shaderType === 'custom') return;

    material.type = shaderType as any;
    // The extras this shading model cannot draw go off (Foliage among them): a Basic material keeps no
    // Subsurface, and nothing would ever offer to switch it back off.
    if (!isTerrain) {
      const offered = new Set<string>(extrasFor(shaderType).map(e => e.id));
      for (const spec of EXTRAS)
        if (!offered.has(spec.id) && isExtraOn(material, spec.id)) setMaterialExtra(material, spec.id, false);
    }

    if (shaderType === 'basic') {
      const carried = material.properties.get('color') || material.properties.get('baseColor') || material.properties.get('diffuse') || [1,1,1];
      material.properties.set('color', carried);
      if (material.properties.get('opacity') === undefined) material.properties.set('opacity', 1.0);
      if (material.properties.get('hasTexture') === undefined) material.properties.set('hasTexture', false);
    } else if (shaderType === 'blinn_phong') {
      // Carry the main color/emissive over from PBR/basic so the object keeps its look.
      const carried = material.properties.get('diffuse') || material.properties.get('baseColor') || material.properties.get('color') || [1,1,1];
      material.properties.set('diffuse', carried);
      if (!material.properties.get('specular')) material.properties.set('specular', [1,1,1]);
      if (!material.properties.get('ambient')) material.properties.set('ambient', carried);
      if (!material.properties.get('emissive')) material.properties.set('emissive', material.properties.get('emissiveFactor') || [0,0,0]);
      if (material.properties.get('shininess') === undefined) material.properties.set('shininess', 32.0);
      if (material.properties.get('opacity') === undefined) material.properties.set('opacity', 1.0);
      if (material.properties.get('reflectivity') === undefined) material.properties.set('reflectivity', 0.0);
    } else if (isPbrLike(shaderType)) {
      // Carry the main color/emissive over from default/basic so the object keeps its look.
      const carried = material.properties.get('baseColor') || material.properties.get('diffuse') || material.properties.get('color') || [1,1,1];
      material.properties.set('baseColor', carried);
      if (material.properties.get('metallic') === undefined) material.properties.set('metallic', 0.0);
      if (material.properties.get('roughness') === undefined) material.properties.set('roughness', 1.0);
      if (material.properties.get('reflectance') === undefined) material.properties.set('reflectance', 0.5);
      // A material that BECOMES PBR here is a new one: glTF's rule, the sliders scaling their maps.
      if (material.properties.get('factorsScaleMaps') === undefined) material.properties.set('factorsScaleMaps', true);
      if (material.properties.get('hasSpecularMap') === undefined) material.properties.set('hasSpecularMap', false);
      if (material.properties.get('translucency') === undefined) material.properties.set('translucency', 0);
      if (material.properties.get('opacity') === undefined) material.properties.set('opacity', 1.0);
      if (!material.properties.get('emissiveFactor')) material.properties.set('emissiveFactor', material.properties.get('emissive') || [0,0,0]);
      if (material.properties.get('hasBaseColorTexture') === undefined) material.properties.set('hasBaseColorTexture', false);
      if (material.properties.get('hasMetallicMap') === undefined) material.properties.set('hasMetallicMap', false);
      if (material.properties.get('hasRoughnessMap') === undefined) material.properties.set('hasRoughnessMap', false);
      if (material.properties.get('hasNormalMap') === undefined) material.properties.set('hasNormalMap', false);
      if (material.properties.get('hasOcclusionMap') === undefined) material.properties.set('hasOcclusionMap', false);
      if (material.properties.get('emissiveIntensity') === undefined) material.properties.set('emissiveIntensity', 1.0);
      if (material.properties.get('hasEmissiveMap') === undefined) material.properties.set('hasEmissiveMap', false);
    } else if (shaderType === 'cel') {
      // Every CelMaterial member must end up written. An unknown uniform name is swallowed silently by
      // setUniform, so a member this misses keeps the block's zero: `bands` 0 collapses to one flat
      // band, which reads as "the cel shader is broken" rather than as a missing default.
      const carried = material.properties.get('diffuse') || material.properties.get('baseColor') || material.properties.get('color') || [1,1,1];
      material.properties.set('diffuse', carried);
      if (!material.properties.get('ambient')) material.properties.set('ambient', carried);
      if (!material.properties.get('specular')) material.properties.set('specular', [1,1,1]);
      if (!material.properties.get('emissive')) material.properties.set('emissive', material.properties.get('emissiveFactor') || [0,0,0]);
      if (material.properties.get('emissiveIntensity') === undefined) material.properties.set('emissiveIntensity', 1.0);
      if (material.properties.get('shininess') === undefined) material.properties.set('shininess', 32.0);
      if (material.properties.get('opacity') === undefined) material.properties.set('opacity', 1.0);
      if (material.properties.get('bands') === undefined) material.properties.set('bands', 3);
      if (material.properties.get('bandSoftness') === undefined) material.properties.set('bandSoftness', 0.02);
      if (material.properties.get('specularThreshold') === undefined) material.properties.set('specularThreshold', 0.5);
      if (!material.properties.get('rimColor')) material.properties.set('rimColor', [1,1,1]);
      if (material.properties.get('rimPower') === undefined) material.properties.set('rimPower', 4.0);
      if (material.properties.get('rimStrength') === undefined) material.properties.set('rimStrength', 0.35);
      if (material.properties.get('hasBaseTexture') === undefined) material.properties.set('hasBaseTexture', false);
      if (material.properties.get('hasRampMap') === undefined) material.properties.set('hasRampMap', false);
      if (material.properties.get('hasNormalMap') === undefined) material.properties.set('hasNormalMap', false);
      if (material.properties.get('hasEmissiveMap') === undefined) material.properties.set('hasEmissiveMap', false);
    }
  }, [shaderType, material]);

  useEffect(() => {
    material.config.wireframe = options.wireframe;
    material.config.transparent = options.transparent;
    material.config.side = options.side;
    material.config.castShadow = options.castShadow;
    material.config.probeable = options.probeable;
    // Stored only when off, as the engine serializes it: a material that receives decals keeps its bytes.
    if (options.receiveDecals) delete material.config.receiveDecals;
    else material.config.receiveDecals = false;
    // Stored only when on, as the engine serializes them (graphics/material.ts OPT_IN_CONFIG_KEYS).
    for (const key of ['translucentShadow', 'alphaFromTexture', 'opacityFromMask', 'depthWrite'] as const) {
      if (options[key]) material.config[key] = true;
      else delete material.config[key];
    }
  }, [options, material])

  const { bus: eventEmitter, renderCustom } = useMaterialEditorHost();

  useEffect(() => { eventEmitter.emit('TEXTURES_CHANGED') }, [])

  useEffect(() => {
    const sync = () => setHasRamp(!!mat().textures.get('rampMap'));
    eventEmitter.on('TEXTURES_CHANGED', sync);
    return () => { eventEmitter.off('TEXTURES_CHANGED', sync); };
  }, [eventEmitter, model]);

  // Switching to or from 'custom' swaps the material INSTANCE, carrying the config across; built-in to
  // built-in stays on the same instance. Read the slot's material fresh each render so the swap is picked up.
  const handleShaderTypeChange = (next: ShaderType) => {
    const cur = detectShaderType(mat());
    if (next === cur) return;
    const cfg = { ...mat().config };
    if (next === 'custom') {
      setMat(newCustomMaterial('pbr', 'forward', cfg));
    } else if (cur === 'custom') {
      setMat(next === 'basic' ? Material.Basic({}, cfg)
        : next === 'pbr' ? Material.PBR({ factorsScaleMaps: true }, cfg)
        : next === 'cel' ? Material.Cel({}, cfg)
        : Material.BlinnPhong({}, cfg));
    }
    setShaderType(next);
    eventEmitter.emit('SCENE_CHANGED');
  };

  const markMaterialDirty = () => {
    if (props.onEdit) props.onEdit();
    else eventEmitter.emit('SCENE_CHANGED', { kind: 'material', node: props.node });
  };
  const setColor = (key: string, setter: (hex: string) => void) => (c: [number, number, number]) => {
    mat().properties.set(key, c);
    setter(vec3ToHex(c));
    markMaterialDirty();
  };
  const setNum = (key: string, setter: (v: number) => void) => (v: number) => {
    mat().properties.set(key, v);
    setter(v);
    markMaterialDirty();
  };
  const updateOption = (patch: Partial<typeof options>) => { setOptions((prev) => ({ ...prev, ...patch })); markMaterialDirty(); };

  // The Extras card's writes (graphics/materialExtras.ts). Switching Foliage on for a material that carries no
  // wind or interaction of its own -- not an older PBR material that kept them -- starts it from the starter values.
  const toggleExtra = (id: string, on: boolean) => {
    const m = mat();
    if (id === 'foliage' && on && !isFoliageMaterial(m) && !m.properties.has('windStrength') && !m.properties.has('interactBend')) {
      applyWind(m, FOLIAGE_STARTER);
      applyInteraction(m, FOLIAGE_STARTER);
      applyFoliageSurface(m, FOLIAGE_STARTER);
    }
    setMaterialExtra(m, id as ExtraId, on);
    // A transparency extra acts only on a transparent material: the first one switched on makes it so.
    if (on && !options.transparent && EXTRAS.find(e => e.id === id)?.group === 'transparency') updateOption({ transparent: true });
    bumpShared();
    markMaterialDirty();
  };
  const changeExtra = (id: string, key: string, value: ExtraValue) => {
    applyExtra(mat(), id as ExtraId, { [key]: value });
    bumpShared();
    markMaterialDirty();
  };
  const presetExtra = (id: string, presetId: string) => {
    applyExtraPreset(mat(), id as ExtraId, presetId);
    bumpShared();
    markMaterialDirty();
  };
  const extraIcons = {
    foliage: <FoliageIcon />, subsurface: <SubsurfaceIcon />, clearcoat: <ClearcoatIcon />, anisotropy: <AnisotropyIcon />,
    iridescence: <IridescenceIcon />, wetness: <WetnessIcon />, cover: <CoverIcon />, rimGlow: <RimGlowIcon />, dissolve: <DissolveIcon />,
    refraction: <RefractionIcon />, depthFade: <DepthFadeIcon />, fresnelOpacity: <FresnelOpacityIcon />,
    distanceFade: <DistanceFadeIcon />, backFacesFirst: <BackFacesIcon />,
  };

  // The shared sections' values, read live; and their patches, written back as the material's own keys.
  const live = mat().properties;
  // Which PBR scalars a bound map drives (their rows then read as multipliers while the sliders scale the maps).
  const pbrMapped = {
    metallic: !!mat().textures.get('metallicMap'),
    roughness: !!mat().textures.get('roughnessMap'),
    reflectance: !!mat().textures.get('specularMap'),
  };
  const pbrValues: MaterialFieldValues = {
    baseColor: live.get('baseColor') ?? [1, 1, 1],
    metallic: live.get('metallic') ?? 0,
    roughness: live.get('roughness') ?? 1,
    reflectance: live.get('reflectance') ?? 0.5,
    translucency: live.get('translucency') ?? 0,
    translucencyColor: (live.get('translucencyTint') ?? [1, 1, 1, 0]).slice(0, 3) as [number, number, number],
    translucencyBlend: (live.get('translucencyTint') ?? [1, 1, 1, 0])[3] ?? 0,
    opacity: live.get('opacity') ?? 1,
    emissive: live.get('emissiveFactor') ?? [0, 0, 0],
    emissiveIntensity: live.get('emissiveIntensity') ?? 1,
    emissiveWeight: emissiveExposureWeightOf(mat()),
    alphaCutoff,
    // Offered where it means something: a material with a metallic, roughness or specular map.
    ...(pbrMapped.metallic || pbrMapped.roughness || pbrMapped.reflectance ? { factorsScaleMaps: live.get('factorsScaleMaps') === true } : {}),
    // A mask is an opacity map only on a transparent material.
    ...(options.transparent ? { opacityFromMask: options.opacityFromMask } : {}),
  };
  // The Blinn-Phong and Cel cutouts' twin of CutoutSection's Mask use row (their Mask slot sits with the textures).
  const maskUseRow = (
    <PropertyRow label='Mask use' marks='config.opacityFromMask' divider={false}>
      <Select value={options.opacityFromMask ? 'opacity' : 'cutout'} onChange={(e) => updateOption({ opacityFromMask: e.target.value === 'opacity' })}>
        <option value='cutout'>Cutout</option>
        <option value='opacity'>Opacity</option>
      </Select>
    </PropertyRow>
  );
  const windValues: MaterialFieldValues = {
    windStrength: live.get('windStrength') ?? 0,
    windStiffness: live.get('windStiffness') ?? 1,
    windRole: live.get('windRole') === 'leaves' ? 'leaves' : 'plant',
    windFlutter: live.get('windFlutter') ?? 0.5,
    interactBend: live.get('interactBend') ?? 0,
    interactRecovery: live.get('interactRecovery') ?? 1,
    ...foliageSurfaceOf(mat()) as Partial<MaterialFieldValues>,
  };
  // A PBR material from before Foliage materials existed, still carrying the wind or bend it had then:
  // those do nothing on PBR now, so offer the switch that brings them back.
  const legacyFoliage = shaderType === 'pbr' && !isTerrain && !isFoliageMaterial(mat())
    && (Number(live.get('windStrength') ?? 0) > 0 || Number(live.get('interactBend') ?? 0) > 0);
  const applyShared = (patch: MaterialPatch) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) continue;
      if (key === 'emissiveWeight') setEmissiveExposureWeight(mat(), value as number);
      else if (key === 'emissive') live.set('emissiveFactor', value);
      else if (key === 'alphaCutoff') { live.set('alphaCutoff', value); setAlphaCutoff(value as number); }
      // Config, not a property: what the mask is for on a transparent material (graphics/materialCoverage.ts).
      else if (key === 'opacityFromMask') { updateOption({ opacityFromMask: value === true }); continue; }
      // One engine property, [r, g, b, blend], behind the two rows.
      else if (key === 'translucencyColor' || key === 'translucencyBlend') {
        const t = [...(live.get('translucencyTint') ?? [1, 1, 1, 0])];
        if (key === 'translucencyColor') t.splice(0, 3, ...(value as number[]));
        else t[3] = value as number;
        live.set('translucencyTint', t);
      }
      // A role switch carries the flutter along only when the material has none yet.
      else if (key === 'windFlutter' && 'windRole' in patch && live.has('windFlutter')) continue;
      else live.set(key, value);
    }
    bumpShared();
    markMaterialDirty();
  };

  // Called as a function, not a component, so each TextureInspector stays mounted across re-renders.
  // -------------------------------------------------------------------------------------------
  // The Height section, rendered by all three shader types.
  //
  // In all three deliberately, not just PBR where the parallax march lives: a TERRAIN paint layer can
  // be based on any material type and reads its height from this slot, which is the same reason Basic
  // and Blinn-Phong carry a Height texture slot at all. The Mode row is the part that is terrain-only.
  // -------------------------------------------------------------------------------------------
  const setHeightProp = (key: string, value: any) => {
    // Terrain layers keep their height settings on the TerrainMaterial itself rather than in the
    // properties map: Terrain._writeLayerUniforms fans each one out to `u_<key>{i}`, one per painted
    // layer, so there is no single uniform to write.
    if (isTerrain) (mat() as any)[key === 'dispScale' ? 'displacementScale' : key] = value;
    else mat().properties.set(key, value);
    markMaterialDirty();
  };

  // HIDDEN FOR TERRAIN while `TERRAIN_RELIEF_ENABLED` is off. The engine writes a depth of zero for a
  // terrain layer, so Depth, Invert and the Height slot would all be controls that change nothing —
  // which is worse than their absence, because the only way to discover it is to author with them and
  // wonder why the ground never moves. A mesh material keeps every one of them; only terrain is off.
  //
  // The height map is still read for the height-aware layer blend, so it is not that the slot is
  // meaningless on terrain — it is that the RELIEF half of it is switched off. When the flag comes back
  // this returns with it and nothing else here changes — except that its Height title should then point
  // at a terrain docs entry (`doc='studio/terrain::Height'`), which terrain.md does not have while the
  // relief is off.
  const showHeight = !isTerrain || TERRAIN_RELIEF_ENABLED;

  // Texture mapping for the lit types (Blinn-Phong, Cel, PBR). Not on terrain, which has its own tiling.
  const uvSection = !isTerrain ? (
    <UvMappingSection key={`${props.node.id}:${slot}`} material={mat()} onChange={markMaterialDirty} />
  ) : null;

  const heightSection = showHeight ? (
    <Section title='Height'>
      <PropertyTable columns={['40%', '60%']}>
        {/* A PBR material marches its height map whenever it has one — there is no switch. Depth is
            in world units by default; the Depth unit row below explains the older uv meaning.
            `doc={false}`: the hint is this mesh's own numbers, which the docs' Depth row cannot give. */}
        <PropertyRow label='Depth' marks='displacementScale' doc={false} hint={depthInWorld
          ? `Relief depth in world units. One UV unit is ${worldPerUv.toFixed(2)} on this mesh, so this is ${(dispScale / Math.max(worldPerUv, 1e-6)).toFixed(4)} of a texture repeat.`
          : `A fraction of one texture repeat. One UV unit is ${worldPerUv.toFixed(2)} world units on this mesh, so this is ${(dispScale * worldPerUv).toFixed(3)} units of relief.`}>
          {/* The world range is the uv range converted, so nothing the old control could reach becomes
              unreachable — and on a cube, where one repeat IS one unit, the two are identical. */}
          <Slider min={0} max={depthInWorld ? 0.5 * worldPerUv : 0.5}
                  step={(depthInWorld ? 0.5 * worldPerUv : 0.5) / 200}
                  value={dispScale}
                  onChange={(v) => { setHeightProp('dispScale', v); setDispScale(v); }} />
        </PropertyRow>
        {/* The readout that would have saved a week. A depth in uv is meaningless until you know what a
            uv unit is worth, and nothing in Studio said. */}
        {!isTerrain && (
          <PropertyRow label='Scale'>
            <span className='text-ui text-muted'>
              1 UV = {worldPerUv.toFixed(2)} units{'  ·  '}
              relief {(depthInWorld ? dispScale : dispScale * worldPerUv).toFixed(3)} units
            </span>
          </PropertyRow>
        )}
        {!isTerrain && (
          <PropertyRow label='Depth unit' marks={['depthSpace', 'displacementScale']} hint='World units keep one material reading the same on a cube, on tiled ground and on a photogrammetry atlas. UV units are the older meaning, a fraction of one texture repeat, and are what a project saved before this existed keeps.'>
            <Toggle label='World units' checked={depthInWorld}
                    onChange={(c) => {
                      // Convert the NUMBER as the unit changes, so the surface does not jump: the
                      // control is switching how a depth is spelled, not how deep the relief is.
                      const converted = c ? dispScale * worldPerUv : dispScale / Math.max(worldPerUv, 1e-6);
                      setHeightProp('depthInWorld', c); setDepthInWorld(c);
                      setHeightProp('dispScale', converted); setDispScale(converted);
                    }} />
          </PropertyRow>
        )}
        {/* A height map is white at the PEAKS. A depth map - what `*_disp.png` in most PBR packs
            actually is - is white in the CREVICES. They are the same bytes, so nothing can tell them
            apart; getting it wrong turns brick into mortar rather than looking slightly off. If the
            relief reads inside out, this is the switch. */}
        <PropertyRow label='Depth map' marks='invertHeight' divider={!isTerrain}>
          <Toggle label='Invert' checked={invertHeight}
                  onChange={(c) => { setHeightProp('invertHeight', c); setInvertHeight(c); }} />
        </PropertyRow>

        {/* Curved silhouettes are automatic: the march bends its ray with the surface and discards one
            that leaves the relief layer, so a sphere's outline is bitten into with no switch. A FLAT
            face has no curvature to bend with, and its only border is the uv one — this discards where
            the ray walks off the face's own uv tile. It can only carve inward, never bulge out.

            Off by default and deliberately not inferred: the test is against the 0..1 tile, which is a
            real border only on a surface mapped 0..1 per face - a cube face, a quad. Terrain is tiled,
            so it never gets this row at all. */}
        {!isTerrain &&
        <PropertyRow label='Silhouette' marks='clipSilhouette' divider={false}>
          <Toggle label='Clip at UV border' title='Curved silhouettes are automatic. This also clips flat faces at the edge of their 0..1 uv tile — for cubes and quads, not tiled surfaces.' checked={clipSilhouette} onChange={(c) => {
            mat().properties.set('clipSilhouette', c);
            setClipSilhouette(c);
            markMaterialDirty();
          }} />
        </PropertyRow>}

        {/* The limit that IS still real, and the one that replaced it. Terrain no longer carries a
            layer's relief in its vertices, so vertex spacing does not bound it — the march does, and a
            march has no silhouette and fades out under minification. What bounds it instead is the
            texture's world scale: depth is a fraction of a repeat, and at a coarse tiling a repeat is
            metres wide, so the same authored number is a very different distance. The Terrain Material
            inspector quotes the repeat beside Tiling for exactly that reason. */}
      </PropertyTable>
    </Section>
  ) : null;

  // The SERIALIZED name of a texture slot (what a material instance overrides and a parent locks): Cel and
  // Blinn-Phong save theirs under short names, and every type saves its mask as `mask`.
  const texKey = (tex: string) => {
    const short: Record<string, string> = { baseTexture: 'base', rampMap: 'ramp', normalMap: 'normal', emissiveMap: 'emissive',
      specularMap: 'specular', reflectivityMap: 'reflectivity', maskMap: 'mask' };
    const lit = shaderType === 'cel' || shaderType === 'blinn_phong';
    return `textures.${tex === 'maskMap' || lit ? short[tex] ?? tex : tex}`;
  };
  const texSlot = (label: string, tex: string) => (
    <TextureSlotFrame key={tex} label={label} marks={texKey(tex)}>
      <TextureInspector tex={tex} material={mat()} />
    </TextureSlotFrame>
  );

  // Documented with the material editor, not the node inspector: this is the whole of Material mode's panel.
  return (
    <DocScope page='studio/models-and-materials'>
    <Collapsable title='Material' doc='studio/models-and-materials#the-material-editor' icon={<MaterialIcon />} iconClassName={ICON_CATEGORY_TEXT.geometry} persistKey='material'>
      <div className='w-full p-2'>
        <Field label='Shader'>
          {/* The shading model is the parent's: a material instance cannot change it (materialInstances.ts). */}
          <MarkedValue marks='type'>
          <Select value={shaderType} onChange={(e) => handleShaderTypeChange(e.target.value as ShaderType)}>
            <option value='basic'>Basic</option>
            <option value='blinn_phong'>Blinn-Phong</option>
            <option value='pbr'>PBR</option>
            {/* Terrain is deferred-only and cel is forward-only, so a cel paint layer would silently
                render as PBR. The Terrain Material inspector mounts this Studio whole, which is the
                only way that option would ever be reachable. */}
            {!isTerrain && <option value='cel'>Cel (toon)</option>}
            {(renderCustom || shaderType === 'custom') && <option value='custom'>Custom (shader)</option>}
          </Select>
          </MarkedValue>
        </Field>

        {shaderType === 'custom' && renderCustom?.(props.node, slot)}

        {shaderType === 'blinn_phong' && (
          <>
            <Section title='Colors'>
              <PropertyTable columns={['40%', '60%']}>
                <PropertyRow label='Diffuse' marks='diffuse'><ColorInput color={diffuse} onChange={setColor('diffuse', setDiffuse)} /></PropertyRow>
                <PropertyRow label='Specular' marks='specular'><ColorInput color={specular} onChange={setColor('specular', setSpecular)} /></PropertyRow>
                <PropertyRow label='Ambient' marks='ambient'><ColorInput color={ambient} onChange={setColor('ambient', setAmbient)} /></PropertyRow>
                <PropertyRow label='Emission' marks='emissive'><ColorInput color={emission} onChange={setColor('emissive', setEmission)} /></PropertyRow>
                <PropertyRow label='Shininess' marks='shininess'><NumberInput value={Number(shininess)} onChange={setNum('shininess', setShininess)} /></PropertyRow>
                <PropertyRow label='Opacity' marks='opacity' divider={false}><Slider min={0} max={1} step={0.01} value={defaultOpacity} onChange={setNum('opacity', setDefaultOpacity)} /></PropertyRow>
              </PropertyTable>
            </Section>
            <Section title='Textures'>
              <div className='flex flex-wrap gap-3'>
                {texSlot('Diffuse', 'baseTexture')}
                {texSlot('Specular', 'specularMap')}
                {texSlot('Normal', 'normalMap')}
                {texSlot('Emission', 'emissiveMap')}
                {texSlot('Mask', 'maskMap')}
                {texSlot('Reflectivity', 'reflectivityMap')}
                {/* Inert on this material type — only the PBR chunks carry the parallax march. It is
                    here because a TERRAIN paint layer can be based on any material type and reads its
                    height from this one slot, for the height-aware blend. */}
                {showHeight && texSlot('Height', 'displacementMap')}
              </div>
            </Section>
            {uvSection}
            {heightSection}
            <Section title='Cutout'>
              <PropertyTable columns={['40%', '60%']}>
                {/* The Mask slot lives with the other textures above; this is just its threshold. It
                    replaces a hardcoded 0.5, and defaults to 0.5 for any material that predates it. */}
                <PropertyRow label='Alpha cutoff' marks='alphaCutoff' divider={options.transparent}>
                  <Slider min={0} max={1} step={0.01} value={alphaCutoff} onChange={setNum('alphaCutoff', setAlphaCutoff)} />
                </PropertyRow>
                {options.transparent && maskUseRow}
              </PropertyTable>
            </Section>
          </>
        )}

        {shaderType === 'cel' && (
          <>
            <Section title='Colors'>
              <PropertyTable columns={['40%', '60%']}>
                <PropertyRow label='Diffuse' marks='diffuse'><ColorInput color={diffuse} onChange={setColor('diffuse', setDiffuse)} /></PropertyRow>
                {/* The tint of the DARKEST band, not a separate light. Defaults to the diffuse colour so
                    shadow reads as a dark version of the surface rather than as grey. */}
                <PropertyRow label='Ambient' marks='ambient'><ColorInput color={ambient} onChange={setColor('ambient', setAmbient)} /></PropertyRow>
                <PropertyRow label='Specular' marks='specular'><ColorInput color={specular} onChange={setColor('specular', setSpecular)} /></PropertyRow>
                <PropertyRow label='Emission' marks='emissive'><ColorInput color={emission} onChange={setColor('emissive', setEmission)} /></PropertyRow>
                <PropertyRow label='Rim' marks='rimColor'><ColorInput color={rimColor} onChange={setColor('rimColor', setRimColor)} /></PropertyRow>
                <PropertyRow label='Opacity' marks='opacity' divider={false}><Slider min={0} max={1} step={0.01} value={defaultOpacity} onChange={setNum('opacity', setDefaultOpacity)} /></PropertyRow>
              </PropertyTable>
            </Section>
            <Section title='Toon'>
              <PropertyTable columns={['40%', '60%']}>
                <PropertyRow label='Bands' marks='bands' hint={hasRamp
                  ? 'Ignored while a Ramp texture is assigned — the ramp supplies the light response directly.'
                  : 'How many flat steps the light response is quantized into. 3 is shadow, mid and lit.'}>
                  {hasRamp
                    ? <span className='text-ui-sm text-muted'>From the Ramp texture</span>
                    : <Slider min={1} max={8} step={1} value={bands} readout={(v) => String(Math.round(v))}
                              onChange={(v) => setNum('bands', setBands)(Math.round(v))} />}
                </PropertyRow>
                <PropertyRow label='Edge softness' marks='bandSoftness' hint='Width of every hard edge in this material — the band boundaries, the highlight and the rim — as a fraction of one band, so it means the same thing at any band count. 0 is aliased; a little antialiases the terminator.'>
                  <Slider min={0} max={1} step={0.01} value={bandSoftness} onChange={setNum('bandSoftness', setBandSoftness)} />
                </PropertyRow>
                <PropertyRow label='Shininess' marks='shininess' hint='Width of the specular lobe that the threshold below then cuts into a flat shape.'>
                  <NumberInput value={Number(shininess)} onChange={setNum('shininess', setShininess)} />
                </PropertyRow>
                <PropertyRow label='Highlight cut' marks='specularThreshold' hint='Where the specular lobe is cut. Higher is a smaller, tighter highlight; at 1 it disappears.'>
                  <Slider min={0} max={1} step={0.01} value={specularThreshold} onChange={setNum('specularThreshold', setSpecularThreshold)} />
                </PropertyRow>
                <PropertyRow label='Rim power' marks='rimPower' hint='Fresnel exponent. Higher is a tighter band at the silhouette.'>
                  <Slider min={0.5} max={16} step={0.1} value={rimPower} onChange={setNum('rimPower', setRimPower)} />
                </PropertyRow>
                <PropertyRow label='Rim strength' marks='rimStrength' divider={false} hint='Added outside every light, so it survives on a fragment nothing illuminates. 0 removes the rim.'>
                  <Slider min={0} max={2} step={0.01} value={rimStrength} onChange={setNum('rimStrength', setRimStrength)} />
                </PropertyRow>
              </PropertyTable>
            </Section>
            <Section title='Textures'>
              <div className='flex flex-wrap gap-3'>
                {texSlot('Diffuse', 'baseTexture')}
                {/* A 1-D gradient read left-to-right as unlit -> lit. Replaces the Bands slider above
                    wholesale, and is the only way to shift HUE into shadow. */}
                {texSlot('Ramp', 'rampMap')}
                {texSlot('Normal', 'normalMap')}
                {texSlot('Emission', 'emissiveMap')}
                {texSlot('Mask', 'maskMap')}
                {/* Inert on this material type, exactly as on Basic and Blinn-Phong — only the PBR
                    chunks carry the parallax march. Present because a terrain paint layer can be based
                    on any type and reads its height from this one slot. */}
                {showHeight && texSlot('Height', 'displacementMap')}
              </div>
            </Section>
            {uvSection}
            {heightSection}
            <Section title='Cutout'>
              <PropertyTable columns={['40%', '60%']}>
                <PropertyRow label='Alpha cutoff' marks='alphaCutoff' divider={options.transparent}>
                  <Slider min={0} max={1} step={0.01} value={alphaCutoff} onChange={setNum('alphaCutoff', setAlphaCutoff)} />
                </PropertyRow>
                {options.transparent && maskUseRow}
              </PropertyTable>
            </Section>
          </>
        )}

        {shaderType === 'basic' && (
          <>
            <Section title='Properties'>
              <PropertyTable columns={['40%', '60%']}>
                <PropertyRow label='Color' marks='color'><ColorInput color={basicColor} onChange={setColor('color', setBasicColor)} /></PropertyRow>
                <PropertyRow label='Opacity' marks='opacity' divider={false}><Slider min={0} max={1} step={0.01} value={basicOpacity} onChange={setNum('opacity', setBasicOpacity)} /></PropertyRow>
              </PropertyTable>
            </Section>
            <Section title='Textures'>
              <div className='flex flex-wrap gap-3'>
                {texSlot('Texture', 'texture')}
                {/* Inert on this material type — only the PBR chunks carry the parallax march. It is
                    here because a TERRAIN paint layer can be based on any material type and reads its
                    height from this one slot, for the height-aware blend. */}
                {showHeight && texSlot('Height', 'displacementMap')}
              </div>
            </Section>
            {heightSection}
            <CutoutSection value={{ alphaCutoff, ...(options.transparent ? { opacityFromMask: options.opacityFromMask } : {}) }} onChange={applyShared} mask={<TextureInspector tex='maskMap' material={mat()} />} />
          </>
        )}

        {legacyFoliage && (
          <div className='text-ui-xs text-warning px-1 pb-2'>
            Has wind settings from before Foliage materials, which PBR ignores —{' '}
            <button type='button' className='underline' onClick={() => toggleExtra('foliage', true)}>switch on Foliage</button>
            {' '}in Extras to use them.
          </div>
        )}

        {isPbrLike(shaderType) && (
          <>
            <PbrPropertiesSection value={pbrValues} onChange={applyShared} tintsTexture={!!material.textures.get('baseColorTexture')} mapped={pbrMapped} />
            <Section title='Textures'>
              <div className='flex flex-wrap gap-3'>
                {/* Metallic/Roughness/Occlusion are authored separately and combined into one packed
                    texture by the engine before they reach the shader (see systems/texturePacker.ts).
                    Assigning the SAME map to several of these marks it pre-packed (glTF ORM order),
                    and it is then reused as-is instead of being re-combined. */}
                {PBR_TEXTURE_SLOTS.filter(s => s.id !== 'height' || showHeight).map(s => texSlot(s.label, s.key))}
              </div>
            </Section>
            {uvSection}
            {heightSection}
            <CutoutSection value={pbrValues} onChange={applyShared} mask={<TextureInspector tex='maskMap' material={mat()} />} />
          </>
        )}

        <Section title='Options'>
          <div className='flex flex-col gap-1.5'>
            <MarkedValue marks='config.wireframe'><Toggle label='Wireframe' checked={options.wireframe} onChange={(c) => updateOption({ wireframe: c })} /></MarkedValue>
            <MarkedValue marks='config.transparent'><Toggle label='Transparent' checked={options.transparent} onChange={(c) => updateOption({ transparent: c })} /></MarkedValue>
            <MarkedValue marks='config.castShadow'><Toggle label='Cast Shadow' checked={options.castShadow} onChange={(c) => updateOption({ castShadow: c })} /></MarkedValue>
            {/* A shadow that lets light through: offered where there is something to let it through -- a transparent
                surface, or a PBR one with Translucency. Not on a custom shader or a terrain layer. */}
            {options.castShadow && !isTerrain && shaderType !== 'custom'
              && (options.transparent || (shaderType === 'pbr' && (pbrValues.translucency ?? 0) > 0)) && (
              <MarkedValue marks='config.translucentShadow'><Toggle label='Translucent shadow' checked={options.translucentShadow} onChange={(c) => updateOption({ translucentShadow: c })} /></MarkedValue>
            )}
            {/* How a transparent surface is covered and sorted: its texture's alpha as coverage (glTF's BLEND), and
                whether it writes depth (a refracting surface that occludes like an opaque one). Not on a custom shader
                or a terrain layer. */}
            {options.transparent && !isTerrain && shaderType !== 'custom' && shaderType !== 'basic' && (
              <MarkedValue marks='config.alphaFromTexture'><Toggle label='Use texture alpha' checked={options.alphaFromTexture} onChange={(c) => updateOption({ alphaFromTexture: c })} /></MarkedValue>
            )}
            {options.transparent && !isTerrain && shaderType !== 'custom' && (
              <MarkedValue marks='config.depthWrite'><Toggle label='Write depth' checked={options.depthWrite} onChange={(c) => updateOption({ depthWrite: c })} /></MarkedValue>
            )}
            <MarkedValue marks='config.probeable'><Toggle label='Probeable' checked={options.probeable} onChange={(c) => updateOption({ probeable: c })} /></MarkedValue>
            <MarkedValue marks='config.receiveDecals'><Toggle label='Receive decals' checked={options.receiveDecals} onChange={(c) => updateOption({ receiveDecals: c })} /></MarkedValue>
            <Field label='Side'>
              <MarkedValue marks='config.side'>
              <Select value={options.side} onChange={(e) => updateOption({ side: e.target.value as 'front' | 'back' | 'double' })}>
                <option value='front'>Front</option>
                <option value='back'>Back</option>
                <option value='double'>Both</option>
              </Select>
              </MarkedValue>
            </Field>
          </div>
        </Section>
      </div>
    </Collapsable>
    {/* Optional parts of the material's shaders, switched on one at a time. None for a terrain paint layer
        (deferred-only, drawn by the landscape's own program) or a custom shader (which is the author's). */}
    {!isTerrain && shaderType !== 'custom' && (
      <MaterialExtras
        // Each with the settings that mean anything on this shading model (Basic bends by its ripple and texture).
        extras={extrasFor(shaderType).map(spec => ({ ...spec, fields: extraFieldsFor(spec, shaderType) }))}
        transparent={options.transparent}
        isOn={(id) => isExtraOn(mat(), id as ExtraId)}
        values={(id) => extraValues(mat(), id as ExtraId)}
        onToggle={toggleExtra}
        onChange={changeExtra}
        onPreset={presetExtra}
        bodies={{ foliage: <FoliageSections value={windValues} onChange={applyShared} /> }}
        icons={extraIcons}
        icon={<ExtrasIcon />}
        // PBR foliage is spelled by the material's serialized `type` ('foliage'), which an instance cannot change.
        toggleMarks={shaderType === 'pbr' ? { foliage: 'type' } : undefined}
      />
    )}
    </DocScope>
  )
}
