import React from 'react'
import { useProject } from '../ProjectContext'
import { Modal, ModalHeader, ModalFooter, Button } from '@cleo/app-kit/ui'

// Shown when unsaved edits are about to be lost. `openScene` and `closeTab` park a promise
// (confirmUnsavedScene) that this modal resolves: Save writes then proceeds, Discard drops the edits and
// proceeds, Cancel aborts. Mounted globally in Editor.
export default function UnsavedSceneModal() {
  const { pendingSceneConfirm, resolveSceneConfirm } = useProject()

  if (!pendingSceneConfirm) return null
  const { sceneName, action } = pendingSceneConfirm

  return (
    <Modal onClose={() => resolveSceneConfirm('cancel')} className='w-[400px]'>
      <ModalHeader title='Unsaved changes' doc='studio/projects#saving::Unsaved changes' />

      <div className='px-4 py-3 text-ui text-fg'>
        {/* Worded to read for one tab or several: the tab menu's Close Others / Close All name every unsaved
            tab they close ("A, B and 2 more"). */}
        <p>
          Unsaved changes in <span className='font-semibold text-fg'>{sceneName}</span>. Save them
          before {action === 'close' ? 'closing' : 'switching scenes'}?
        </p>
      </div>

      <ModalFooter>
        <Button onClick={() => resolveSceneConfirm('cancel')}>
          Cancel
        </Button>
        <Button
          className='text-warning'
          onClick={() => resolveSceneConfirm('discard')}
        >
          Discard
        </Button>
        <Button
          variant='success'
          className='font-semibold'
          onClick={() => resolveSceneConfirm('save')}
        >
          Save
        </Button>
      </ModalFooter>
    </Modal>
  )
}
