import { ExternalLinkIcon, Section, cn } from '@cleo/app-kit/ui'
import { licenseLimits, licenseRestricts } from './licenseText'
import { variantLabel } from './variants'
import type { AssetProvenance } from './types'

// Where an asset was downloaded from (its `provenance`, set by an asset source's download): the source and the
// asset there, its license and what it asks, its authors, and what Studio changed in the download. Shown in the
// inspector of a model, a material and a texture made from a download; nothing for an asset that was not.

export default function ProvenanceSection({ provenance, className }: { provenance: AssetProvenance | undefined; className?: string }) {
  if (!provenance) return null
  const { license } = provenance
  const when = new Date(provenance.downloadedAt)
  return (
    <Section title='Provenance' doc='studio/asset-sources#provenance' className={className}
      right={
        <button type='button' className='w-5 h-5 text-dim hover:text-fg' title={`Open its page on ${provenance.sourceName}`}
          aria-label={`Open its page on ${provenance.sourceName}`}
          onClick={() => window.open(provenance.pageUrl, '_blank', 'noopener,noreferrer')}>
          <ExternalLinkIcon />
        </button>
      }>
      <div className='flex flex-col gap-0.5 text-ui-sm text-muted'>
        <div>
          <span className='text-fg'>{provenance.name}</span> from {provenance.sourceName}
          {provenance.part ? ` (${provenance.part})` : ''}, {variantLabel(provenance.variant)}
        </div>
        <div>
          <a href={license.url} target='_blank' rel='noreferrer noopener' className='text-highlight hover:underline'>{license.name}</a>
          <div className={cn('text-ui-xs', licenseRestricts(license) ? 'text-warning' : 'text-dim')}>{licenseLimits(license).join(' ')}</div>
        </div>
        {provenance.authors.length > 0 && (
          <div>
            by {provenance.authors.map((a, i) => (
              <span key={`${a.name}:${i}`}>
                {i > 0 && ', '}
                {a.url ? <a href={a.url} target='_blank' rel='noreferrer noopener' className='hover:text-fg hover:underline'>{a.name}</a> : a.name}
                {a.role ? ` (${a.role})` : ''}
              </span>
            ))}
          </div>
        )}
        {provenance.changes && <div className='text-ui-xs text-dim'>{provenance.changes}</div>}
        {!Number.isNaN(when.getTime()) && <div className='text-ui-xs text-dim'>Downloaded {when.toISOString().slice(0, 10)}</div>}
      </div>
    </Section>
  )
}
