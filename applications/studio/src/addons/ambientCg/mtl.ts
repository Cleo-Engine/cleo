// An ambientCG model's .mtl, made to say what Studio reads. ambientCG writes its roughness map as `map_Ns` (the
// specular exponent's map, which Blender's exporter also uses for roughness); Studio reads roughness from the PBR
// extension's `map_Pr` and turns `Ns` into a flat roughness instead. So a `map_Ns` naming a roughness image becomes
// `map_Pr`, with `Pr 1` (the map carries the roughness, the factor leaves it as it is). The rest is left alone:
// `map_Kd` and `map_bump` (its `-bm` option included) already read as colour and normal.

const NEWMTL = /^\s*newmtl\s/i
const MAP_NS = /^(\s*)map_Ns(\s+)(.*)$/i
const MAP_PR = /^\s*map_Pr\s/i
const PR = /^\s*Pr\s/i
/** A statement naming an image: `map_*`, `bump`, `norm`, `disp`, `decal`, `refl`. */
const MAP_LINE = /^\s*(map_\w+|bump|norm|disp|decal|refl)\s+(.+)$/i

/** `text` with each material's roughness map where Studio reads it. */
export function mtlForStudio(text: string): string {
  const out: string[] = []
  let block: string[] = []
  const flush = () => {
    const ns = block.findIndex(l => MAP_NS.test(l))
    if (ns >= 0 && !block.some(l => MAP_PR.test(l)) && /roughness/i.test(block[ns])) {
      block[ns] = block[ns].replace(MAP_NS, '$1map_Pr$2$3')
      if (!block.some(l => PR.test(l))) block.splice(ns, 0, 'Pr 1')
    }
    out.push(...block)
    block = []
  }
  for (const line of text.split(/\r?\n/)) {
    if (NEWMTL.test(line)) flush()
    block.push(line)
  }
  flush()
  return out.join('\n')
}

/** The image files an .mtl names, by file name in lower case (an option's values are never the last word). */
export function imagesNamedBy(text: string): Set<string> {
  const names = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const m = MAP_LINE.exec(line)
    const last = m?.[2].trim().split(/\s+/).pop()
    if (last) names.add(last.split(/[\\/]/).pop()!.toLowerCase())
  }
  return names
}
