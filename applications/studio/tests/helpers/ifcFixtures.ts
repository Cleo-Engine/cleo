// IFC files written for tests, from a few builders: a project with a site and a building, storeys, boxes standing for
// walls, slabs and pumps, elements with no geometry, property sets, types, systems and a georeference. Every file is
// made here rather than committed, so a test says what its file holds. Schemas IFC2X3, IFC4 and IFC4X3_ADD2 differ
// only in how many attributes an element has, which `ELEMENT_ARGS` keeps.
//
// Lines are STEP text; `add` takes the entity and its arguments as they appear in the file, and returns its id.

export type IfcSchema = 'IFC2X3' | 'IFC4' | 'IFC4X3_ADD2'

/** Attributes of an element entity, by schema: the eight every product has, then whatever its entity adds (all `$`). */
const ELEMENT_ARGS: Record<string, number | Partial<Record<IfcSchema, number>>> = {
  IFCWALL: { IFC2X3: 8, IFC4: 9, IFC4X3_ADD2: 9 },
  IFCWALLSTANDARDCASE: { IFC2X3: 8, IFC4: 9 },
  IFCSLAB: 9,
  IFCBEAM: { IFC2X3: 8, IFC4: 9, IFC4X3_ADD2: 9 },
  IFCCOLUMN: { IFC2X3: 8, IFC4: 9, IFC4X3_ADD2: 9 },
  IFCBUILDINGELEMENTPROXY: 9,
  IFCPUMP: 9,
  IFCFLOWMOVINGDEVICE: 8,
  IFCFLOWSEGMENT: 8,
  IFCPIPESEGMENT: 9,
  IFCDOOR: { IFC2X3: 10, IFC4: 13, IFC4X3_ADD2: 13 },
  IFCSPACE: 11,
  IFCELEMENTASSEMBLY: 10,
  IFCSENSOR: 9,
  IFCPLATE: { IFC2X3: 8, IFC4: 9, IFC4X3_ADD2: 9 },
}

/** The IFC alphabet GlobalIds are written in: 22 characters of it, 128 bits. */
const GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$'

/** A valid GlobalId made from a counter, the same every run. */
export function fixtureGuid(n: number): string {
  let s = ''
  let x = n
  for (let i = 0; i < 21; i++) { s = GUID_CHARS[x % 64] + s; x = Math.floor(x / 64) }
  return '1' + s
}

export interface Container { id: number; placement: number }

export interface BoxOptions {
  entity?: string
  name?: string
  /** Where its corner stands in its container, file units. */
  at?: [number, number, number]
  /** Length along X, width along Y, height along Z. */
  size?: [number, number, number]
  guid?: string
  /** A colour of its own: r, g, b, 0..1. */
  color?: [number, number, number]
  /** Leave it out of its container's containment (a part of an assembly). */
  uncontained?: boolean
}

export interface FixtureOptions {
  schema?: IfcSchema
  /** The file's length unit. */
  lengthUnit?: 'METRE' | 'MILLIMETRE'
  /** Where the site stands, file units: a model far from its file's zero. */
  siteAt?: [number, number, number]
  /** The file's name in its header. */
  name?: string
}

/** A number as STEP writes a real: always a point, an exponent as `E`. */
const num = (n: number) => {
  if (Number.isInteger(n) && Math.abs(n) < 1e21) return `${n}.`
  const [mantissa, exponent] = String(n).split('e')
  const m = mantissa.includes('.') ? mantissa : `${mantissa}.`
  return exponent ? `${m}E${exponent}` : m
}
const str = (s: string) => `'${s.replace(/'/g, "''")}'`

export class IfcFixture {
  readonly schema: IfcSchema
  readonly project: number
  readonly body: number
  readonly axis: number
  readonly zDir: number
  readonly xDir: number
  readonly site: Container
  readonly building: Container
  readonly units: number
  readonly context: number
  private readonly lines: string[] = []
  private nextId = 1
  private nextGuid = 1
  private readonly contained = new Map<number, number[]>()
  private readonly name: string

  constructor(options: FixtureOptions = {}) {
    this.schema = options.schema ?? 'IFC4'
    this.name = options.name ?? 'fixture.ifc'
    const length = options.lengthUnit === 'MILLIMETRE'
      ? this.add('IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)')
      : this.add('IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)')
    const area = this.add('IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)')
    const volume = this.add('IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)')
    const angle = this.add('IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)')
    this.units = this.add(`IFCUNITASSIGNMENT((#${length},#${area},#${volume},#${angle}))`)
    const zero = this.add('IFCCARTESIANPOINT((0.,0.,0.))')
    this.zDir = this.add('IFCDIRECTION((0.,0.,1.))')
    this.xDir = this.add('IFCDIRECTION((1.,0.,0.))')
    this.axis = this.add(`IFCAXIS2PLACEMENT3D(#${zero},#${this.zDir},#${this.xDir})`)
    const context = this.context = this.add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${this.axis},$)`)
    this.body = this.add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${context},$,.MODEL_VIEW.,$)`)
    this.project = this.add(`IFCPROJECT(${this.guid()},$,'Project',$,$,$,$,(#${context}),#${this.units})`)
    const sitePlacement = this.add(`IFCLOCALPLACEMENT($,#${options.siteAt ? this.placementAt(options.siteAt) : this.axis})`)
    const site = this.add(`IFCSITE(${this.guid()},$,'Site',$,$,#${sitePlacement},$,$,.ELEMENT.,$,$,$,$,$)`)
    this.site = { id: site, placement: sitePlacement }
    const buildingPlacement = this.add(`IFCLOCALPLACEMENT(#${sitePlacement},#${this.axis})`)
    const building = this.add(`IFCBUILDING(${this.guid()},$,'Building',$,$,#${buildingPlacement},$,$,.ELEMENT.,$,$,$)`)
    this.building = { id: building, placement: buildingPlacement }
    this.aggregate(this.project, [site])
    this.aggregate(site, [building])
  }

  /** A line, `ENTITY(arguments)`; its id. */
  add(line: string): number {
    const id = this.nextId++
    this.lines.push(`#${id}=${line};`)
    return id
  }

  /** A fresh valid GlobalId, quoted for a line. */
  guid(): string {
    return str(fixtureGuid(this.nextGuid++))
  }

  /** An axis placement at `at`. */
  placementAt(at: [number, number, number]): number {
    const point = this.add(`IFCCARTESIANPOINT((${at.map(num).join(',')}))`)
    return this.add(`IFCAXIS2PLACEMENT3D(#${point},#${this.zDir},#${this.xDir})`)
  }

  aggregate(whole: number, parts: number[]): number {
    return this.add(`IFCRELAGGREGATES(${this.guid()},$,$,$,#${whole},(${parts.map(p => `#${p}`).join(',')}))`)
  }

  /** A storey of the building (or of `parent`), `entity` for another spatial kind (IFCFACILITYPART in IFC4X3). */
  storey(name: string, options: { elevation?: number; parent?: Container; entity?: string; args?: string } = {}): Container {
    const parent = options.parent ?? this.building
    const placement = this.add(`IFCLOCALPLACEMENT(#${parent.placement},#${options.elevation ? this.placementAt([0, 0, options.elevation]) : this.axis})`)
    const entity = options.entity ?? 'IFCBUILDINGSTOREY'
    const tail = options.args ?? (entity === 'IFCBUILDINGSTOREY' ? `$,.ELEMENT.,${num(options.elevation ?? 0)}` : '$,.ELEMENT.')
    const id = this.add(`${entity}(${this.guid()},$,${str(name)},$,$,#${placement},$,${tail})`)
    this.aggregate(parent.id, [id])
    return { id, placement }
  }

  /** A spatial element that stands for the building in IFC4X3 (IFCBRIDGE, IFCFACILITY), under the site. */
  facility(entity: string, name: string): Container {
    const placement = this.add(`IFCLOCALPLACEMENT(#${this.site.placement},#${this.axis})`)
    const id = this.add(`${entity}(${this.guid()},$,${str(name)},$,$,#${placement},$,$,.ELEMENT.,$)`)
    this.aggregate(this.site.id, [id])
    return { id, placement }
  }

  private elementLine(entity: string, guid: string, name: string, placement: number | null, shape: number | null): string {
    const spec = ELEMENT_ARGS[entity] ?? 9
    const count = typeof spec === 'number' ? spec : spec[this.schema] ?? 9
    const args = [guid, '$', str(name), '$', '$', placement ? `#${placement}` : '$', shape ? `#${shape}` : '$', '$']
    while (args.length < count) args.push('$')
    return `${entity}(${args.join(',')})`
  }

  /** A box standing for an element, in `container`; its id. */
  box(container: Container, options: BoxOptions = {}): number {
    const [sx, sy, sz] = options.size ?? [4, 0.2, 3]
    const origin = this.add('IFCCARTESIANPOINT((0.,0.))')
    const profilePlacement = this.add(`IFCAXIS2PLACEMENT2D(#${origin},$)`)
    // A rectangle profile is centred on its placement: moved by half, the box's corner stands at `at`.
    const corner = this.add(`IFCCARTESIANPOINT((${num(sx / 2)},${num(sy / 2)},0.))`)
    const solidPlacement = this.add(`IFCAXIS2PLACEMENT3D(#${corner},#${this.zDir},#${this.xDir})`)
    const profile = this.add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${profilePlacement},${num(sx)},${num(sy)})`)
    const solid = this.add(`IFCEXTRUDEDAREASOLID(#${profile},#${solidPlacement},#${this.zDir},${num(sz)})`)
    if (options.color) {
      const rgb = this.add(`IFCCOLOURRGB($,${options.color.map(num).join(',')})`)
      const rendering = this.add(`IFCSURFACESTYLERENDERING(#${rgb},0.,$,$,$,$,$,$,.NOTDEFINED.)`)
      const style = this.add(`IFCSURFACESTYLE($,.BOTH.,(#${rendering}))`)
      this.add(this.schema === 'IFC2X3'
        ? `IFCSTYLEDITEM(#${solid},(#${this.add(`IFCPRESENTATIONSTYLEASSIGNMENT((#${style}))`)}),$)`
        : `IFCSTYLEDITEM(#${solid},(#${style}),$)`)
    }
    const representation = this.add(`IFCSHAPEREPRESENTATION(#${this.body},'Body','SweptSolid',(#${solid}))`)
    const shape = this.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${representation}))`)
    const placement = this.add(`IFCLOCALPLACEMENT(#${container.placement},#${this.placementAt(options.at ?? [0, 0, 0])})`)
    const id = this.add(this.elementLine(options.entity ?? 'IFCWALL', options.guid ? str(options.guid) : this.guid(), options.name ?? '', placement, shape))
    if (!options.uncontained) this.contain(container, id)
    return id
  }

  /** An element with no geometry at all (an assembly's whole, a sensor not drawn); in `container` unless null. */
  bare(container: Container | null, entity: string, name: string, guid?: string): number {
    const placement = container ? this.add(`IFCLOCALPLACEMENT(#${container.placement},#${this.axis})`) : null
    const id = this.add(this.elementLine(entity, guid ? str(guid) : this.guid(), name, placement, null))
    if (container) this.contain(container, id)
    return id
  }

  /** An element whose shape points at geometry the reader cannot make (a profile with no outline). */
  broken(container: Container, name: string, entity = 'IFCWALL'): number {
    const curve = this.add('IFCPOLYLINE(())')
    const profile = this.add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#${curve})`)
    const solid = this.add(`IFCEXTRUDEDAREASOLID(#${profile},#${this.axis},#${this.zDir},1.)`)
    const representation = this.add(`IFCSHAPEREPRESENTATION(#${this.body},'Body','SweptSolid',(#${solid}))`)
    const shape = this.add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${representation}))`)
    const placement = this.add(`IFCLOCALPLACEMENT(#${container.placement},#${this.axis})`)
    const id = this.add(this.elementLine(entity, this.guid(), name, placement, shape))
    this.contain(container, id)
    return id
  }

  contain(container: Container, element: number): void {
    const list = this.contained.get(container.id) ?? []
    list.push(element)
    this.contained.set(container.id, list)
  }

  /** A single-value property: `value` as it appears in the file (`IFCLABEL('EI60')`, `IFCBOOLEAN(.T.)`). */
  prop(name: string, value: string, unit?: number): number {
    return this.add(`IFCPROPERTYSINGLEVALUE(${str(name)},$,${value},${unit ? `#${unit}` : '$'})`)
  }

  /** A property set of `properties`; tied to `targets` when given. */
  pset(name: string, properties: number[], targets: number[] = []): number {
    const id = this.add(`IFCPROPERTYSET(${this.guid()},$,${str(name)},$,(${properties.map(p => `#${p}`).join(',')}))`)
    if (targets.length) this.definesByProperties(targets, id)
    return id
  }

  definesByProperties(targets: number[], definition: number | string): number {
    const relating = typeof definition === 'number' ? `#${definition}` : definition
    return this.add(`IFCRELDEFINESBYPROPERTIES(${this.guid()},$,$,$,(${targets.map(t => `#${t}`).join(',')}),${relating})`)
  }

  /** A type object (`IFCWALLTYPE`) named `name`, with property sets, typing `elements`. */
  type(entity: string, name: string, psets: number[], elements: number[], predefined = '.NOTDEFINED.'): number {
    const sets = psets.length ? `(${psets.map(p => `#${p}`).join(',')})` : '$'
    const id = this.add(`${entity}(${this.guid()},$,${str(name)},$,$,${sets},$,$,$,${predefined})`)
    if (elements.length) this.add(`IFCRELDEFINESBYTYPE(${this.guid()},$,$,$,(${elements.map(e => `#${e}`).join(',')}),#${id})`)
    return id
  }

  /**
   * Where the file stands on a map (IFC4): its zero at `eastings`, `northings`, `height` (map units), its X axis turned
   * `rotation` radians from east, on the map named `crs`; `mapUnit` a unit line for the map's unit.
   */
  mapConversion(options: { eastings: number; northings: number; height?: number; rotation?: number; crs?: string; mapUnit?: number; scale?: number }): number {
    const crs = this.add(`IFCPROJECTEDCRS(${str(options.crs ?? 'EPSG:25832')},$,$,$,$,$,${options.mapUnit ? `#${options.mapUnit}` : '$'})`)
    const r = options.rotation ?? 0
    return this.add(`IFCMAPCONVERSION(#${this.context},#${crs},${num(options.eastings)},${num(options.northings)},${num(options.height ?? 0)},${num(Math.cos(r))},${num(Math.sin(r))},${options.scale === undefined ? '$' : num(options.scale)})`)
  }

  /** A material named `name`. */
  material(name: string): number {
    return this.add(this.schema === 'IFC2X3' ? `IFCMATERIAL(${str(name)})` : `IFCMATERIAL(${str(name)},$,$)`)
  }

  /** A layer set of `materials` (each 0.1 thick), used along an element's axis. */
  layerSetUsage(name: string, materials: number[]): number {
    const layers = materials.map(m => this.add(this.schema === 'IFC2X3' ? `IFCMATERIALLAYER(#${m},0.1,$)` : `IFCMATERIALLAYER(#${m},0.1,$,$,$,$,$)`))
    const set = this.add(this.schema === 'IFC2X3'
      ? `IFCMATERIALLAYERSET((${layers.map(l => `#${l}`).join(',')}),${str(name)})`
      : `IFCMATERIALLAYERSET((${layers.map(l => `#${l}`).join(',')}),${str(name)},$)`)
    return this.add(this.schema === 'IFC2X3' ? `IFCMATERIALLAYERSETUSAGE(#${set},.AXIS2.,.POSITIVE.,0.)` : `IFCMATERIALLAYERSETUSAGE(#${set},.AXIS2.,.POSITIVE.,0.,$)`)
  }

  /** `targets` (elements or types) made of `material` (a material, a set, a usage). */
  associateMaterial(targets: number[], material: number): number {
    return this.add(`IFCRELASSOCIATESMATERIAL(${this.guid()},$,$,$,(${targets.map(t => `#${t}`).join(',')}),#${material})`)
  }

  /** `targets` classified as `code` in `system` (IFC4). */
  classify(targets: number[], system: string, code: string): number {
    const source = this.add(`IFCCLASSIFICATION($,$,$,${str(system)},$,$,$)`)
    const ref = this.add(`IFCCLASSIFICATIONREFERENCE($,${str(code)},$,#${source},$,$)`)
    return this.add(`IFCRELASSOCIATESCLASSIFICATION(${this.guid()},$,$,$,(${targets.map(t => `#${t}`).join(',')}),#${ref})`)
  }

  /** A system (`IFCDISTRIBUTIONSYSTEM`, `IFCSYSTEM`, `IFCZONE`) named `name` grouping `members`. */
  system(entity: string, name: string, members: number[]): number {
    const tail = entity === 'IFCDISTRIBUTIONSYSTEM' ? '$,$,.VENTILATION.' : entity === 'IFCZONE' && this.schema !== 'IFC2X3' ? '$,$' : '$'
    const id = this.add(`${entity}(${this.guid()},$,${str(name)},$,${tail})`)
    this.add(`IFCRELASSIGNSTOGROUP(${this.guid()},$,$,$,(${members.map(m => `#${m}`).join(',')}),$,#${id})`)
    return id
  }

  /** The whole file. */
  text(): string {
    const containment: string[] = []
    for (const [container, elements] of this.contained) {
      containment.push(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${this.guid()},$,$,$,(${elements.map(e => `#${e}`).join(',')}),#${container})`)
    }
    for (const line of containment) this.add(line)
    this.contained.clear()
    return [
      'ISO-10303-21;',
      'HEADER;',
      "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
      `FILE_NAME(${str(this.name)},'2026-12-18T00:00:00',(''),(''),'','','');`,
      `FILE_SCHEMA(('${this.schema}'));`,
      'ENDSEC;',
      'DATA;',
      ...this.lines,
      'ENDSEC;',
      'END-ISO-10303-21;',
      '',
    ].join('\n')
  }

  bytes(): Uint8Array {
    return new TextEncoder().encode(this.text())
  }
}
