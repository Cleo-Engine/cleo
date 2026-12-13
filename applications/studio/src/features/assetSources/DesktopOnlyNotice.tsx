import type { ComponentType } from 'react'
import { BookIcon, Button } from '@cleo/app-kit/ui'
import { openDocs } from '@cleo/app-kit/docs/viewer/docsViewerStore'
import { LogoBox } from '../addons/AddonLogo'

// What an addon's panel shows in a browser when the addon reads servers a page cannot (AddonNetwork.desktopOnly):
// why, and where to read more. The same addon in the desktop app shows its browser.

export default function DesktopOnlyNotice({ name, docPage, logo }: {
  name: string
  docPage: string
  logo?: ComponentType<{ className?: string }>
}) {
  return (
    <div className='flex-1 min-h-0 flex items-center justify-center p-6'>
      <div className='max-w-[460px] flex flex-col items-center gap-3 text-center'>
        <LogoBox logo={logo} className='w-8 h-8' />
        <div className='text-ui font-semibold text-fg'>{name} works in the Cleo desktop app</div>
        <div className='text-ui-sm text-muted'>
          Its server answers the desktop app but not a web page (it sends no CORS headers), so Studio in a browser
          cannot browse or download from it. Open this project in the desktop app to use it.
        </div>
        <Button size='sm' variant='ghost' title={`Open the ${name} documentation`} aria-label={`${name} documentation`}
          onClick={() => openDocs({ page: docPage })}>
          <span className='inline-block w-3.5 h-3.5'><BookIcon /></span>
        </Button>
      </div>
    </div>
  )
}
