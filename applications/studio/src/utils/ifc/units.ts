// The units a model's values are in: the project's unit assignment (a length unit, an area unit...), and a property's
// own unit where it names one, as a short symbol (`mm`, `m²`, `W·m⁻²·K⁻¹`, `°`). Values keep the file's units: a
// length property of a model in millimetres stays in millimetres, labelled `mm` (only the geometry is in metres).

import { IfcLines, measureOf, refs, text, valueOf } from './lines'

const SI: Record<string, string> = {
  METRE: 'm', SQUARE_METRE: 'm²', CUBIC_METRE: 'm³', GRAM: 'g', SECOND: 's', AMPERE: 'A', KELVIN: 'K',
  DEGREE_CELSIUS: '°C', MOLE: 'mol', CANDELA: 'cd', RADIAN: 'rad', STERADIAN: 'sr', HERTZ: 'Hz', NEWTON: 'N',
  PASCAL: 'Pa', JOULE: 'J', WATT: 'W', COULOMB: 'C', VOLT: 'V', FARAD: 'F', OHM: 'Ω', SIEMENS: 'S', WEBER: 'Wb',
  TESLA: 'T', HENRY: 'H', LUMEN: 'lm', LUX: 'lx', BECQUEREL: 'Bq', GRAY: 'Gy', SIEVERT: 'Sv',
}

const PREFIX: Record<string, string> = {
  EXA: 'E', PETA: 'P', TERA: 'T', GIGA: 'G', MEGA: 'M', KILO: 'k', HECTO: 'h', DECA: 'da',
  DECI: 'd', CENTI: 'c', MILLI: 'm', MICRO: 'µ', NANO: 'n', PICO: 'p', FEMTO: 'f', ATTO: 'a',
}

/** Units by a name other than SI's (a conversion-based unit names itself). */
const NAMED: Record<string, string> = {
  DEGREE: '°', FOOT: 'ft', INCH: 'in', YARD: 'yd', MILE: 'mi', 'SQUARE FOOT': 'ft²', 'SQUARE INCH': 'in²',
  'SQUARE YARD': 'yd²', ACRE: 'ac', 'CUBIC FOOT': 'ft³', 'CUBIC INCH': 'in³', 'CUBIC YARD': 'yd³', GALLON: 'gal',
  'US GALLON': 'gal', POUND: 'lb', OUNCE: 'oz', TON: 't', TONNE: 't', MINUTE: 'min', HOUR: 'h', DAY: 'd',
  LITRE: 'l', LITER: 'l', FAHRENHEIT: '°F', 'DEGREE FAHRENHEIT': '°F',
}

const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹'
const power = (n: number) => (n === 1 ? '' : (n < 0 ? '⁻' : '') + String(Math.abs(n)).split('').map(d => SUPERSCRIPT[Number(d)] ?? d).join(''))

/** The quantity a typed value measures (`IFCPOSITIVELENGTHMEASURE` → `LENGTHUNIT`), or '' when it has no unit. */
export function unitTypeOfMeasure(measure: string): string {
  const m = /^IFC(?:POSITIVE|NONNEGATIVE)?(.+)MEASURE$/.exec(measure.toUpperCase())
  if (!m || m[1] === 'COUNT' || m[1] === 'RATIO' || m[1] === 'NORMALISEDRATIO' || m[1] === 'POSITIVERATIO') return ''
  return `${m[1]}UNIT`
}

/** The unit type of each quantity entity's value. */
export const QUANTITY_UNIT: Record<string, string> = {
  IfcQuantityLength: 'LENGTHUNIT', IfcQuantityArea: 'AREAUNIT', IfcQuantityVolume: 'VOLUMEUNIT',
  IfcQuantityWeight: 'MASSUNIT', IfcQuantityTime: 'TIMEUNIT',
}

export class IfcUnits {
  /** The project's unit for each unit type (`LENGTHUNIT` → `mm`). */
  readonly byType = new Map<string, string>()
  private readonly symbols = new Map<number, string>()

  constructor(private readonly lines: IfcLines) {
    for (const project of lines.ids('IFCPROJECT', false)) {
      const assignment = lines.get(valueOf(lines.get(project)?.UnitsInContext))
      for (const unit of refs(assignment?.Units)) {
        const line = lines.get(unit)
        const type = this.typeOf(line)
        const symbol = this.symbolOf(unit)
        if (type && symbol && !this.byType.has(type)) this.byType.set(type, symbol)
      }
    }
  }

  private typeOf(line: any): string {
    if (!line) return ''
    if (this.lines.typeName(line) === 'IfcMonetaryUnit') return 'MONETARYUNIT'
    return text(line.UnitType)
  }

  /** The symbol of unit line `id` (an SI, conversion-based, derived or monetary unit), '' when it has none. */
  symbolOf(id: number): string {
    const known = this.symbols.get(id)
    if (known !== undefined) return known
    this.symbols.set(id, '')
    const line = this.lines.get(id)
    let symbol = ''
    switch (this.lines.typeName(line)) {
      case 'IfcSIUnit': {
        const base = SI[text(line.Name)]
        symbol = base ? (PREFIX[text(line.Prefix)] ?? '') + base : text(line.Name).toLowerCase()
        break
      }
      case 'IfcConversionBasedUnit':
      case 'IfcConversionBasedUnitWithOffset': {
        const name = text(line.Name).toUpperCase().replace(/_/g, ' ')
        symbol = NAMED[name] ?? text(line.Name).toLowerCase()
        break
      }
      case 'IfcDerivedUnit': {
        const parts: string[] = []
        for (const e of refs(line.Elements)) {
          const element = this.lines.get(e)
          const s = this.symbolOf(valueOf(element?.Unit))
          const exponent = Number(valueOf(element?.Exponent))
          if (s && Number.isFinite(exponent) && exponent !== 0) parts.push(s + power(exponent))
        }
        symbol = parts.join('·') || text(line.UserDefinedType)
        break
      }
      case 'IfcMonetaryUnit':
        symbol = text(line.Currency)
        break
      case 'IfcContextDependentUnit':
        symbol = text(line.Name)
        break
    }
    this.symbols.set(id, symbol)
    return symbol
  }

  /** The unit of a typed value: the property's own unit when it names one, else the project's for what it measures. */
  unitOf(value: any, ownUnit?: any, quantityType?: string): string {
    const own = valueOf(ownUnit)
    if (typeof own === 'number') { const s = this.symbolOf(own); if (s) return s }
    const type = quantityType ?? unitTypeOfMeasure(measureOf(value))
    return type ? this.byType.get(type) ?? '' : ''
  }
}
