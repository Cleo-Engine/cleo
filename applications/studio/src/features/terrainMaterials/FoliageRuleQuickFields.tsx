import type { TerrainFoliageRule } from 'cleo'
import { DEFAULT_FOLIAGE_DENSITY } from 'cleo'
import { NumberInput, Slider, cn, labelClass } from '@cleo/app-kit/ui'

// The two numbers every plant needs, as a landscape material's plant card shows them and as the Landscape-mode
// right-click popup does (FoliageRulePopover): one set of controls, so the two never read differently.

/** Area (units²) the density field is shown per: a 10 × 10 block. */
export const DENSITY_BLOCK = 100
/** The density slider's reach per 10 × 10 block, as powers of ten: 0.01 (a lone tree) to 1000 (a lawn). */
const LOG_MIN = -2, LOG_MAX = 3

/** Where a per-block density sits on the logarithmic slider, 0..1. */
export const densityToSlider = (perBlock: number): number =>
  perBlock <= 0 ? 0 : Math.min(1, Math.max(0, (Math.log10(perBlock) - LOG_MIN) / (LOG_MAX - LOG_MIN)))
/** The per-block density at a slider position, to two significant figures so a drag lands on a readable number. */
export const sliderToDensity = (t: number): number => +Math.pow(10, LOG_MIN + t * (LOG_MAX - LOG_MIN)).toPrecision(2)

/** A rule's density per m²: when it states none, the default a scatter places it at (Terrain._scatterRule). */
export const ruleDensity = (r: Pick<TerrainFoliageRule, 'density'>): number => r.density ?? DEFAULT_FOLIAGE_DENSITY.mesh

/**
 * Density per 10 × 10 block, so sparse props read as whole numbers (5 trees, not 0.05); the rule and the engine keep
 * instances per unit². The slider is logarithmic: a lone tree and a lawn are five orders of magnitude apart.
 * `onDensity` is given instances per m².
 */
export function FoliageDensityRow({ rule, onDensity, title = 'Plants per 10 × 10 block (100 m²): the same for the brush and for whole-terrain generation.' }: {
  rule: TerrainFoliageRule
  onDensity: (perSquareMetre: number) => void
  title?: string
}) {
  const perBlock = +(ruleDensity(rule) * DENSITY_BLOCK).toFixed(3)
  return (
    <div className='flex items-center gap-1'>
      <Slider className='flex-1 min-w-0 my-0' label='Density' readout={false} min={0} max={1} step={0.001} title={title}
        value={densityToSlider(perBlock)} onChange={t => onDensity(sliderToDensity(t) / DENSITY_BLOCK)} />
      <NumberInput step={0.5} min={0} className='w-14 px-1 py-0.5' value={perBlock}
        onChange={v => onDensity(Math.max(0, v) / DENSITY_BLOCK)} />
      <span className='text-ui-xs text-dim w-9 shrink-0'>/10×10</span>
    </div>
  )
}

/** The random size range each plant is drawn from: its size in metres for a grass card, a factor for a model. */
export function FoliageScaleRow({ rule, onScale }: {
  rule: TerrainFoliageRule
  onScale: (patch: { minScale?: number; maxScale?: number }) => void
}) {
  const num = 'w-16 px-1 py-0.5'
  return (
    <div className='flex items-center gap-2'>
      <span className={cn(labelClass, 'w-[70px] shrink-0')} title='Each plant is scaled by a random factor between these.'>Scale</span>
      <NumberInput step={0.1} className={num} value={rule.minScale ?? 0.8} onChange={v => onScale({ minScale: v })} />
      <span className='text-dim'>–</span>
      <NumberInput step={0.1} className={num} value={rule.maxScale ?? 1.4} onChange={v => onScale({ maxScale: v })} />
    </div>
  )
}
