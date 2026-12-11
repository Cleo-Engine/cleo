import { useStateMachine } from './StateMachineContext'
import { Button } from '@cleo/app-kit/ui'
import { promptDialog } from '@cleo/app-kit/feedback/dialogStore'

/**
 * Which animator this is, at the left of the graph's toolbar: a shared animator (what saving writes, and every
 * character using it follows) or this character's own, with the one move between them (Share…, Detach).
 *
 * There is no Save here. Saving is the workspace's Save (Ctrl+S), for the animator and everything else unsaved in
 * the workspace at once (useSaving reaches the animator through its registered apply). An own animator is written
 * onto the character it was opened from, which then needs its scene or template saved, as any node edit does.
 */
export function AnimatorIdentity() {
  const { controller, fullSm, saveAsController, detachController, sourceCharacterName } = useStateMachine()
  const saveAs = async () => {
    const name = await promptDialog({
      title: 'Share as an Animator',
      message: 'A shared animator can drive any number of characters. Each can swap clips with its own overrides.',
      defaultValue: 'Animator', validate: v => (v.trim() ? null : 'Give the animator a name.'),
    })
    if (name?.trim()) saveAsController(name.trim())
  }
  const chip = 'inline-flex shrink-0 max-w-[200px] items-center gap-1 rounded bg-control px-1.5 py-0.5 text-ui-sm'
  if (controller) {
    return (
      <span className={chip} title={`The shared animator “${controller.name}”: saving writes it, and every character using it updates`}>
        <span className='text-dim'>Shared</span>
        <span className='truncate text-highlight'>{controller.name}</span>
        {sourceCharacterName && (
          <Button size='sm' variant='link' className='px-0 py-0 text-ui-xs' onClick={detachController}
            title={`Stop following the shared animator: ${sourceCharacterName} keeps a copy as its own`}>Detach</Button>
        )}
      </span>
    )
  }
  return (
    <span className={chip}>
      <span className='truncate text-muted'
        title={fullSm.controllerId ? 'Its shared animator was deleted: this character runs its own copy' : 'This character’s own animator, saved with the character'}>
        {fullSm.controllerId ? 'Own copy' : `${sourceCharacterName ?? 'Character'}’s own`}
      </span>
      <Button size='sm' variant='link' className='px-0 py-0 text-ui-xs' onClick={() => void saveAs()}
        title='Turn this into a shared Animator other characters can use too'>Share…</Button>
    </span>
  )
}
