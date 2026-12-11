import { UnlinkIcon, buttonVariants, cn, useDocEntry, useDocTooltip } from '@cleo/app-kit/ui'
import { TOOLBAR_BUTTON } from '@cleo/app-kit/assets/AssetToolbar'
import { creatorUrl } from '../creator/creatorUrl'
import { useCreatorProjectLink } from '../creator/useCreatorLink'

// The Creator's logo, a copy Studio serves itself (tools/brandIcons.mjs): /creator/brand/ goes through
// the dev server's proxy, which has no image to give while the Creator is not running.
const CREATOR_ICON = `${import.meta.env.BASE_URL}brand/creator-32.png`

/** The unlinked mark's tooltip. */
export const NOT_LINKED_TITLE =
  'This project is not linked to Cleo Creator: what is saved there does not arrive here, and the Creator assets it has stay as they are. ' +
  'Link it in Options ▸ Project ▸ General, from the Creator folder’s menu, or in the Creator’s Settings.'

/**
 * "Creator", beside Import: opens Cleo Creator. What it saves reaches this project through the shared Creator
 * library, under /Creator, while the project is linked (marked with a broken link when it is not); one named
 * window, reused by every click.
 */
export default function CreatorButton() {
  const entry = useDocEntry(undefined, 'studio/assets#the-panel::Creator')
  const tip = useDocTooltip(entry)
  const { linked } = useCreatorProjectLink()
  return (
    <>
      <button type='button' ref={tip.ref} {...tip.hoverProps} aria-describedby={tip.describedBy}
        title={entry ? undefined : 'Open Cleo Creator; its saved assets appear under /Creator'}
        className={cn(buttonVariants({ variant: 'default', size: 'sm' }), TOOLBAR_BUTTON)}
        onClick={() => window.open(creatorUrl({
          dev: !!import.meta.env.DEV,
          desktop: typeof (window as any).cleoDesktop === 'object',
          url: import.meta.env.VITE_CLEO_CREATOR_URL,
        }), 'cleo-creator')?.focus()}>
        <img src={CREATOR_ICON} className='w-3 h-3' alt='' draggable={false} />Creator
        {linked === false && (
          <span className='w-3 h-3 text-warning' title={NOT_LINKED_TITLE} aria-label='Not linked to Cleo Creator'><UnlinkIcon /></span>
        )}
      </button>
      {tip.card}
    </>
  )
}
