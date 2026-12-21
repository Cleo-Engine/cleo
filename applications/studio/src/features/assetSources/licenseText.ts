import type { AssetLicense, ItemLicense } from './types'

// What a license asks, in the sentences Studio shows wherever one is: the browser's detail pane, the Provenance
// section of an imported asset, Project ▸ Credits and the Publish checks. One sentence per thing it asks or
// forbids, the credit first.

/** The sentences saying what `license` asks of whoever uses the asset. */
export function licenseLimits(license: ItemLicense | AssetLicense): string[] {
  const out = [license.attributionRequired ? 'Credit the authors where you use it.' : 'No credit required.']
  if (license.editorialOnly) out.push('Only for news and events of public interest: not for an application.')
  else out.push(license.commercialUse ? 'Commercial use allowed.' : 'Not for commercial use.')
  if (license.noDerivatives) out.push('A changed version may not be shared.')
  if (license.shareAlike) out.push('A changed version must be shared under the same license.')
  return out
}

/**
 * Whether `license` limits what an application made with the asset may be: not for sale, not changed, or not for
 * applications at all. What the browser's cards badge and the Publish checks warn about.
 */
export function licenseRestricts(license: ItemLicense | AssetLicense): boolean {
  return !license.commercialUse || !!license.noDerivatives || !!license.editorialOnly
}

/** The limits a restricting license puts on an application, in a few words ('Not for commercial use · No changes'). */
export function licenseRestrictionSummary(license: ItemLicense | AssetLicense): string {
  const parts: string[] = []
  if (license.editorialOnly) parts.push('Editorial use only')
  else if (!license.commercialUse) parts.push('Not for commercial use')
  if (license.noDerivatives) parts.push('No changed versions')
  return parts.join(' · ')
}
