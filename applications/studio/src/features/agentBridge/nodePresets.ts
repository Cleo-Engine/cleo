import * as cleo from 'cleo'
import type { Node } from 'cleo'
import { nearestNames } from './inspect'

// The presets a node's inspector offers, by id, for scene_edit `preset` and node_get: the same tables, applied the
// same way (a node's own applyPreset where it has one). A preset is a starting point: the op's props come after it.

interface Entry { id: string; label: string; apply(): void }

const own = (node: { applyPreset(id: string): boolean }, table: readonly { id: string; label: string }[]): Entry[] =>
  table.map(p => ({ id: p.id, label: p.label, apply: () => { node.applyPreset(p.id) } }))
const onto = (target: object, table: readonly cleo.Preset<any>[]): Entry[] =>
  table.map(p => ({ id: p.id, label: p.label, apply: () => { cleo.applyPreset(target, table, p) } }))

/** The presets `node` takes, or none. */
export function presetsOf(node: Node, dimension: '2D' | '3D'): Entry[] {
  if (node instanceof cleo.CameraRigNode) return own(node, cleo.CAMERA_RIG_PRESETS)
  if (node instanceof cleo.CharacterBody2DNode) return own(node, cleo.CHARACTER_BODY_2D_PRESETS)
  if (node instanceof cleo.CharacterNode) return own(node, cleo.CHARACTER_PRESETS)
  if (node instanceof cleo.Body2DNode) return own(node, cleo.BODY_2D_PRESETS)
  if (node instanceof cleo.Camera2DNode) return own(node, cleo.CAMERA_2D_PRESETS)
  if (node instanceof cleo.ExposureVolumeNode) return own(node, cleo.AUTO_EXPOSURE_PRESETS)
  if (node instanceof cleo.ForceFieldNode) return own(node, cleo.FORCE_FIELD_PRESETS)
  if (node instanceof cleo.SkyAtmosphereNode) return own(node, cleo.SKY_ATMOSPHERE_PRESETS)
  if (node instanceof cleo.TrailNode) return own(node, cleo.TRAIL_PRESETS)
  if (node instanceof cleo.VehicleNode) return own(node, cleo.VEHICLE_PRESETS)
  if (node instanceof cleo.VolumetricCloudsNode) return own(node, cleo.VOLUMETRIC_CLOUDS_PRESETS)
  if (node instanceof cleo.VolumetricFogNode) return own(node, cleo.VOLUMETRIC_FOG_PRESETS)
  if (node instanceof cleo.WaterVolumeNode) return own(node, cleo.WATER_VOLUME_PRESETS)
  if (node instanceof cleo.WeatherNode) return own(node, cleo.WEATHER_PRESETS)
  if (node instanceof cleo.WindNode) return own(node, cleo.WIND_PRESETS)
  if (node instanceof cleo.LightNode) return onto(node.light, cleo.lightPresetsFor(node.light, dimension))
  if (node instanceof cleo.SoundNode) return onto(node, cleo.SOUND_FALLOFF_PRESETS)
  if (node instanceof cleo.ColliderNode) return onto(node, cleo.PHYSICS_SURFACE_PRESETS)
  if (node instanceof cleo.VolumeScanNode) {
    return cleo.VOLUME_SCAN_PRESETS.map(p => ({ id: p.id, label: p.label, apply: () => {
      cleo.applyPreset(node, cleo.VOLUME_SCAN_PRESETS, p)
      // Its own copy of the gradient: the node's edits never reach the table's.
      node.transfer = JSON.parse(JSON.stringify(node.transfer))
    } }))
  }
  if (node instanceof cleo.ControllerNode) return [
    ...cleo.PERCEPTION_PRESETS.map(p => ({ id: p.id, label: p.label, apply: () => { node.perception = cleo.perceptionTuning({ ...node.perception, ...p.options }) } })),
    ...onto(node, cleo.FLOCKING_PRESETS),
  ]
  return []
}

/** The step that applies preset `id` to `node`, checked now: throws naming the ones it has. */
export function presetStep(node: Node, id: string, dimension: '2D' | '3D'): () => void {
  const all = presetsOf(node, dimension)
  if (!all.length) throw new Error(`"${node.name}" is a ${node.nodeType}, which has no presets.`)
  const want = id.trim().toLowerCase()
  const found = all.find(p => p.id.toLowerCase() === want || p.label.toLowerCase() === want)
  if (!found) {
    const near = nearestNames(id, all.map(p => p.id))
    throw new Error(`A ${node.nodeType} has no preset "${id}".${near.length ? ` Did you mean ${near.join(', ')}?` : ''} Presets: ${all.map(p => p.id).join(', ')}.`)
  }
  return found.apply
}
