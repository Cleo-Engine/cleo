import { useMemo } from 'react'
import { CheckCircleIcon, CopyIcon, Section, WarningIcon, cn } from '@cleo/app-kit/ui'
import { toast } from '@cleo/app-kit/feedback/toastStore'
import { OptionsPageBody } from '@cleo/app-kit/ui/OptionsShell'
import { useCleoEngine } from '../EngineContext'
import { useProjectName } from './PublishedGameOptions'
import { resolveGameName } from './projectSettings'
import { creditLimits, creditsText, type SourceCredit } from '../assetSources/credits'
import { licenseRestricts } from '../assetSources/licenseText'
import { useSourceCredits } from '../assetSources/useSourceCredits'

// Options ▸ Project ▸ Credits: every asset this project downloaded from an asset source (Poly Haven, Sketchfab),
// who made it and under which license, and whether the published application ships it. A publish writes the ones it
// ships into CREDITS.txt beside the application (features/assetSources/credits.ts); the copy button gives that same
// text.

export default function CreditsOptions() {
  const credits = useSourceCredits()
  const { projectSettings } = useCleoEngine()
  const projectName = useProjectName()
  const shipped = credits.filter(c => c.ships)
  const text = useMemo(() => creditsText(credits, { name: resolveGameName(projectSettings, projectName) || 'Cleo Game' }),
    [credits, projectSettings, projectName])

  const copy = () => {
    void navigator.clipboard.writeText(text).then(
      () => toast.success('The credits are on the clipboard.'),
      () => toast.error('The credits could not be copied.'),
    )
  }

  return (
    <OptionsPageBody>
      <Section title='Credits' right={
        <button type='button' className='w-5 h-5 text-dim hover:text-fg disabled:opacity-40 disabled:pointer-events-none'
          title='Copy the credits the published application carries (CREDITS.txt)' aria-label='Copy the credits' disabled={!text}
          onClick={copy}>
          <CopyIcon />
        </button>
      }>
        {credits.length === 0 ? (
          <div className='text-ui-sm text-dim'>Nothing in this project was downloaded from an asset source.</div>
        ) : (
          <div className='flex flex-col gap-2'>
            <div className='text-ui-xs text-dim'>
              {shipped.length} of {credits.length} downloaded asset{credits.length === 1 ? '' : 's'} {shipped.length === 1 ? 'ships' : 'ship'} with
              the application.
            </div>
            {credits.map(c => <CreditRow key={c.key} credit={c} />)}
          </div>
        )}
      </Section>
    </OptionsPageBody>
  )
}

function CreditRow({ credit }: { credit: SourceCredit }) {
  const p = credit.provenance
  const restricted = licenseRestricts(p.license)
  return (
    <div className={cn('flex items-start gap-2 text-ui-sm', !credit.ships && 'opacity-60')}>
      <span className={cn('mt-px w-3.5 h-3.5 shrink-0', credit.ships ? 'text-success' : 'text-transparent')}
        title={credit.ships ? 'The published application ships it' : undefined}>
        <CheckCircleIcon />
      </span>
      <div className='flex-1 min-w-0'>
        <div className='truncate'>
          <a href={p.pageUrl} target='_blank' rel='noreferrer noopener' className='text-fg hover:underline' title={`Open its page on ${p.sourceName}`}>{p.name}</a>
          <span className='text-dim'> from {p.sourceName}</span>
        </div>
        <div className='text-ui-xs text-muted truncate'>
          by {p.authors.map(a => a.name).join(', ') || 'an unnamed author'} · <a href={p.license.url} target='_blank' rel='noreferrer noopener'
            className='text-highlight hover:underline'>{p.license.name}</a>
        </div>
      </div>
      {restricted && (
        <span className='mt-px w-3.5 h-3.5 shrink-0 text-warning' title={creditLimits(credit)}><WarningIcon /></span>
      )}
    </div>
  )
}
