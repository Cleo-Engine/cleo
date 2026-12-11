import { FlaskIcon, cn } from '@cleo/app-kit/ui'
import { experimentalNoteOf, type FeatureDef } from 'cleo'

/** What an experimental addon's label says (AddonManifest.experimental). */
export const EXPERIMENTAL_ADDON_NOTE = 'it works, but may change in a later version.'

/**
 * The label an experimental feature (the engine's FeatureDef.experimental) or addon carries: a flask. `pill` adds
 * the word, for a settings list; `icon` is the flask alone, with the note in its tooltip, for the Add palettes and other
 * chrome. An addon passes its `note` instead of a feature.
 */
export default function ExperimentalTag({ feature, note, variant = 'pill', className }: {
  feature?: FeatureDef
  note?: string
  variant?: 'pill' | 'icon'
  className?: string
}) {
  const title = `Experimental: ${note ?? (feature ? experimentalNoteOf(feature) : EXPERIMENTAL_ADDON_NOTE)}`
  if (variant === 'icon')
    return <span className={cn('inline-flex w-3 h-3 shrink-0 text-warning', className)} title={title}><FlaskIcon /></span>
  return (
    <span className={cn('inline-flex items-center gap-0.5 text-ui-xs rounded px-1 shrink-0 bg-warning/15 text-warning', className)} title={title}>
      <span className='inline-flex w-3 h-3'><FlaskIcon /></span>Experimental
    </span>
  )
}
