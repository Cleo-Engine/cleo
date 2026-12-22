// Where the engine's optional features (the engine's src/modules/catalog.ts) show in Studio: the Add menu
// items, New asset entries and editor modes each one owns. A feature the project leaves out (Project ▸
// Features) hides them; what is already in a scene stays, marked as not shipped.
import { useMemo } from 'react'
import { enabledFeatures, experimentalNoteOf, featureById, featureOfNodeType, type FeatureDef } from 'cleo'
import { useCleoEngine } from '../EngineContext'

/** Add menu items (sceneInspector/addCatalog.ts ids) by the feature that owns them. */
export const FEATURE_ADD_ITEMS: Readonly<Record<string, readonly string[]>> = {
  gi: ['giVolume'],
  volumetricFog: ['volumetricFog'],
  volumetricClouds: ['volumetricClouds'],
  skyAtmosphere: ['skyAtmosphere'],
  decals: ['decal'],
  landscape: ['landscape'],
  instancing: ['instancedModel'],
  water: ['waterVolume'],
  particles: ['particleSystem', 'forceField'],
  ribbons: ['line', 'engineTrail', 'bladeTrail', 'dashTrail', 'shotTrail',
            'rect2D', 'roundRect2D', 'ellipse2D', 'capsule2D', 'ring2D', 'star2D', 'polygon2D', 'freeform2D'],
  weather: ['weather'],
  world2d: ['tilemap', 'camera2D', 'room2D', 'parallaxLayer', 'lightOccluder2D'],
  physics2d: ['characterBody2D', 'body2D'],
  cloth: ['cloth'],
  vehicles: ['vehicle'],
  joints: ['joint'],
  data: ['dataBinding', 'boundSkybox'],
  pointClouds: ['pointCloud'],
  splats: ['splats'],
  volumeScans: ['volumeScan'],
  elements: ['boundElementModel'],
  ai: ['navMesh'],
  ui: ['uiCanvas', 'uiWorldRoot', 'uiStackColumn', 'uiStackRow', 'uiSpacer', 'uiGrid', 'uiScroll', 'uiList', 'uiPanel', 'uiText', 'uiImage', 'uiButton',
           'uiProgressBar', 'uiSlider', 'uiToggle', 'uiTextInput', 'uiKeyCapture',
           'uiMenu', 'uiDialog', 'uiLabelSlider', 'uiLabelToggle', 'uiLabelBar'],
  sequencer: ['sequence'],
  video: ['videoScreen', 'video', 'uiVideo'],
}

/** New asset menu entries (assets/AssetsExplorer.tsx labels) by the feature that owns them. */
export const FEATURE_NEW_ASSETS: Readonly<Record<string, readonly string[]>> = {
  landscape: ['Landscape Material', 'Foliage Material'],
  world2d: ['Tileset', 'Sprite Animation', '2D Scene'],
  particles: ['Particle System'],
  sequencer: ['Sequence'],
}

/** Editor modes the mode selector offers, by the feature that owns them. */
export const FEATURE_MODES: Readonly<Record<string, readonly string[]>> = {
  landscape: ['landscape'],
  world2d: ['tilemap'],
  ui: ['ui'],
}

const owner = (table: Readonly<Record<string, readonly string[]>>, key: string): string | undefined =>
  Object.keys(table).find(id => table[id].includes(key))

/** The feature an Add menu item belongs to, if one does. */
export const featureOfAddItem = (itemId: string) => owner(FEATURE_ADD_ITEMS, itemId)
/** The experimental feature an Add menu item belongs to (FeatureDef.experimental), if it does. */
export const experimentalFeatureOfAddItem = (itemId: string): FeatureDef | undefined => {
  const id = featureOfAddItem(itemId)
  const f = id ? featureById(id) : undefined
  return f?.experimental ? f : undefined
}
/** What an experimental feature's label says in a tooltip: the feature's note, led by "Experimental". */
export const experimentalTitle = (f: FeatureDef): string => `Experimental: ${experimentalNoteOf(f)}`
/** The feature a New asset entry belongs to, if one does. */
export const featureOfNewAsset = (label: string) => owner(FEATURE_NEW_ASSETS, label)
/** The feature a Studio mode belongs to, if one does. */
export const featureOfMode = (mode: string) => owner(FEATURE_MODES, mode)

export interface ProjectFeatures {
  /** The features the project's applications carry. */
  readonly enabled: ReadonlySet<string>;
  /** Whether a feature is on; no feature (core) always is. */
  isOn(id: string | undefined): boolean;
  /** The feature a node type belongs to when the project leaves it out: the node will not ship. */
  offFeatureOfNodeType(type: string | undefined): FeatureDef | undefined;
}

/** The project's features, from its settings. */
export function projectFeatures(disabled: readonly string[]): ProjectFeatures {
  const enabled = enabledFeatures(disabled)
  return {
    enabled,
    isOn: id => !id || enabled.has(id),
    offFeatureOfNodeType: type => {
      const f = type ? featureOfNodeType(type) : undefined
      return f && !enabled.has(f.id) ? f : undefined
    },
  }
}

/** The open project's features (Project ▸ Features), for what Studio offers. */
export function useProjectFeatures(): ProjectFeatures {
  const { projectSettings } = useCleoEngine()
  const disabled = projectSettings.features.disabled
  return useMemo(() => projectFeatures(disabled), [disabled])
}
