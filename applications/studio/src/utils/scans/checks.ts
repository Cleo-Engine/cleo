// What the review modal says about a scan before it is built: plain sentences, one per thing worth knowing, from the
// probe and what the person has chosen so far.

import { unitScale } from './frames'
import type { ScanBuildOptions, ScanProbe } from './types'

/** Coordinates further than this from the origin (metres) lose precision in single precision. */
const FAR_METRES = 10_000
/** More points than this make a large asset and a long build. */
const MANY_POINTS = 50_000_000

function amount(n: number): string {
  return n.toLocaleString('en-US')
}

/** The notes for `probe` imported as `decision`, most important first. */
export function scanChecks(probe: ScanProbe, decision: ScanBuildOptions): string[] {
  if (probe.kind === 'mesh') return ['PLY meshes are not imported as scans: import the file as a model.']
  const notes: string[] = []
  const points = decision.kind === 'pointCloud'
  const noun = points ? 'points' : 'splats'

  if (points && !probe.attributes.color) notes.push('The file has no colours: the points are drawn by height.')
  if (probe.unitsHint === null && (probe.format === 'las' || probe.format === 'laz' || probe.format === 'ply')) {
    notes.push('The file does not say its units: metres are assumed.')
  }

  const far = Math.max(...probe.bounds.min.map(Math.abs), ...probe.bounds.max.map(Math.abs)) * unitScale(decision.units)
  if (far > FAR_METRES) {
    const km = `${(far / 1000).toFixed(far >= 100_000 ? 0 : 1)} km`
    notes.push(decision.centre
      ? `The coordinates are ${km} from the origin: they are moved into the asset's origin, and the offset is kept.`
      : `The coordinates are ${km} from the origin and are kept there: up close they will jitter. Centre them to keep their precision.`)
  }

  if (probe.declaredCount !== probe.count) {
    notes.push(`The file declares ${amount(probe.declaredCount)} ${noun} but ${amount(probe.count)} were read.`)
  }

  const kept = decision.maxPoints !== null ? Math.min(probe.count, decision.maxPoints) : probe.count
  if (kept > MANY_POINTS) notes.push(`${amount(kept)} ${noun} make a large asset and a long build: consider keeping fewer.`)

  if (!points && probe.scaleOutliers) {
    notes.push(`${amount(probe.scaleOutliers)} splats are larger than a tenth of the capture: they may show as haze.`)
  }
  return notes
}
