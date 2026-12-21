// Where an IFC file says it stands on a map: its IfcMapConversion (IFC4 and later) from the model's coordinate system
// to a projected map (its IfcProjectedCRS), as an Element Model keeps it (src/elements/georef.ts). Eastings, northings
// and height come in metres whatever the map's unit; the rotation is the file's X axis from east.

import type { ElementGeoref } from 'cleo/elements/georef'
import { IfcLines, text, valueOf } from './lines'

const PREFIX_FACTOR: Record<string, number> = { KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6 }
const NAMED_LENGTH: Record<string, number> = {
  FOOT: 0.3048, 'US SURVEY FOOT': 1200 / 3937, 'INTERNATIONAL FOOT': 0.3048, INCH: 0.0254, YARD: 0.9144, MILE: 1609.344,
}

/** Metres in one of length unit `id`, or null when it is not a length unit the reader knows. */
function metresPer(lines: IfcLines, id: unknown): number | null {
  const unit = typeof id === 'number' ? lines.get(id) : null
  if (!unit) return null
  const kind = lines.typeName(unit)
  if (kind === 'IfcSIUnit' && text(unit.Name) === 'METRE') return PREFIX_FACTOR[text(unit.Prefix)] ?? 1
  if (kind === 'IfcConversionBasedUnit') return NAMED_LENGTH[text(unit.Name).toUpperCase().replace(/_/g, ' ')] ?? null
  return null
}

/** The project's length unit, in metres. */
function projectMetres(lines: IfcLines): number {
  for (const project of lines.ids('IFCPROJECT', false)) {
    const assignment = lines.get(valueOf(lines.get(project)?.UnitsInContext))
    const units = Array.isArray(assignment?.Units) ? assignment.Units : []
    for (const ref of units) {
      const unit = lines.get(valueOf(ref))
      if (unit && text(unit.UnitType) === 'LENGTHUNIT') return metresPer(lines, valueOf(ref)) ?? 1
    }
  }
  return 1
}

/** The file's map conversion, or null when it has none (an IFC2X3 file, or one never placed on a map). */
export function readGeoref(lines: IfcLines): ElementGeoref | null {
  const conversions = lines.ids('IFCMAPCONVERSION')
  if (!conversions.length) return null
  if (conversions.length > 1) lines.issues.note('georef-several', 'info', 'The file has more than one map conversion; the first is used.')
  const conversion = lines.get(conversions[0])
  if (!conversion) return null
  const crs = lines.get(valueOf(conversion.TargetCRS))
  const mapUnit = metresPer(lines, valueOf(crs?.MapUnit))
  const factor = mapUnit ?? projectMetres(lines)
  if (mapUnit === null && factor !== 1) {
    // IFC: a map with no unit of its own is in the project's length unit. Some tools write metres anyway.
    lines.issues.note('georef-unit', 'info', 'The map conversion names no unit, so its eastings and northings are taken in the project\'s length unit, as IFC says.')
  }
  const number = (v: unknown, fallback: number) => { const x = valueOf(v); return typeof x === 'number' && Number.isFinite(x) ? x : fallback }
  const abscissa = number(conversion.XAxisAbscissa, 1), ordinate = number(conversion.XAxisOrdinate, 0)
  const scale = number(conversion.Scale, 1)
  if (Math.abs(scale - 1) > 1e-9) {
    lines.issues.note('georef-scale', 'info', 'The map conversion\'s scale is kept but not applied: positions on the map are taken in metres.', String(scale))
  }
  return {
    crs: text(crs?.Name),
    eastings: number(conversion.Eastings, 0) * factor,
    northings: number(conversion.Northings, 0) * factor,
    height: number(conversion.OrthogonalHeight, 0) * factor,
    rotation: Math.atan2(ordinate, abscissa),
    scale,
  }
}
