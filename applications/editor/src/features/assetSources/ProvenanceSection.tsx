import { ExternalLinkIcon, Section } from '@cleo/app-kit/ui'
import type { AssetProvenance } from './types'

// Where an asset was downloaded from (its `provenance`, set by an asset source's download): the source and the
// asset there, its license and its authors. Shown in the inspector of a model, a material and a texture made from
// a download; nothing for an asset that was not.

export default function ProvenanceSection({ provenance, className }: { provenance: AssetProvenance | undefined; className?: string }) {
  if (!provenance) return null
  const { license } = provenance
  const authors = provenance.authors.map(a => (a.role ? `${a.name} (${a.role})` : a.name)).join(', ')
  const when = new Date(provenance.downloadedAt)
  return (
    <Section title='Provenance' doc='editor/asset-sources#provenance' className={className}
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
          {provenance.part ? ` (${provenance.part})` : ''}, {provenance.variant.toUpperCase()}
        </div>
        <div>
          <a href={license.url} target='_blank' rel='noreferrer noopener' className='text-highlight hover:underline'>{license.name}</a>
          <span className='text-dim'> · {license.attributionRequired ? 'credit the authors' : 'no credit required'}{license.commercialUse ? '' : ' · not for commercial use'}</span>
        </div>
        {authors && <div>by {authors}</div>}
        {!Number.isNaN(when.getTime()) && <div className='text-ui-xs text-dim'>Downloaded {when.toISOString().slice(0, 10)}</div>}
      </div>
    </Section>
  )
}
