import { useEffect, useState } from 'react'
import { Button, Field, Section } from '@cleo/app-kit/ui'
import { OptionsPageBody, OPTION_LABEL } from '@cleo/app-kit/ui/OptionsShell'
import { editorPrefsStore, getEditorPrefs, useEditorPrefs } from './editorPrefs'
import {
  KEY_ACTIONS, chordOfEvent, formatChord, formatChordLabel, keyConflicts, parseChord, type KeyActionId,
} from '../keymap/studioKeymap'

// Options ▸ Studio ▸ Keyboard: Studio's editing shortcuts, each rebindable. Click a chord and press the new one (Esc
// cancels); a changed one has its default a click away. Two actions on one chord are flagged: the first handler to
// see the key wins, which is rarely the one meant. Tilemap and Landscape keys are read only in their modes, so they clash
// only with each other's (keyConflicts).

const GROUPS = ['Gizmo', 'Selection', 'View', 'Edit', 'Studio', 'Tilemap', 'Landscape'] as const

export default function KeyboardOptions() {
  const prefs = useEditorPrefs()
  const [listening, setListening] = useState<KeyActionId | null>(null)

  useEffect(() => {
    if (!listening) return
    const action = KEY_ACTIONS.find(a => a.id === listening)
    const onKey = (e: KeyboardEvent) => {
      // Ahead of every other shortcut: the key is being taken, not used.
      e.preventDefault()
      e.stopPropagation()
      if (e.code === 'Escape' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { setListening(null); return }
      const chord = chordOfEvent(e)
      if (!chord || !action) return // a modifier alone: wait for the key
      // A held key is a key, whatever is held with it.
      const text = formatChord(action.hold ? { code: chord.code, ctrl: false, shift: false, alt: false } : chord)
      const keyBindings = { ...getEditorPrefs().keyBindings }
      if (text === action.default) delete keyBindings[action.id]
      else keyBindings[action.id] = text
      editorPrefsStore.set({ keyBindings })
      setListening(null)
    }
    const cancel = () => setListening(null)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancel)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', cancel)
    }
  }, [listening])

  const conflicts = keyConflicts()
  const set = (id: KeyActionId, chord: string | undefined) => {
    const keyBindings = { ...prefs.keyBindings }
    if (chord === undefined) delete keyBindings[id]; else keyBindings[id] = chord
    editorPrefsStore.set({ keyBindings })
  }
  const labelOf = (id: KeyActionId) => {
    const own = prefs.keyBindings[id]
    const action = KEY_ACTIONS.find(a => a.id === id)!
    return own === '' ? 'None' : formatChordLabel(parseChord(own ?? action.default))
  }

  return (
    <OptionsPageBody>
      {GROUPS.map(group => (
        <Section key={group} title={group} doc='studio/options#keyboard'>
          {KEY_ACTIONS.filter(a => a.group === group).map(a => {
            const changed = a.id in prefs.keyBindings
            const clash = conflicts.get(a.id)
            return (
              <Field key={a.id} label={a.label} labelClassName={OPTION_LABEL}>
                <div className='flex min-w-0 items-center gap-1'>
                  <Button size='sm' variant={listening === a.id ? 'primary' : 'default'} className='min-w-[96px] tabular-nums'
                          onClick={() => setListening(listening === a.id ? null : a.id)}
                          title={listening === a.id ? 'Press the keys (Esc cancels)'
                            : clash ? `Also bound to ${clash.map(id => KEY_ACTIONS.find(x => x.id === id)?.label).join(', ')}: only one of them gets it`
                            : a.hold ? 'Click, then press the key to hold' : 'Click, then press the keys'}>
                    {listening === a.id ? 'Press keys…' : labelOf(a.id)}
                  </Button>
                  {/* Always laid out, shown or not, so the rows line up whatever each one holds. */}
                  <span className={`w-2 text-xs text-warning ${clash ? '' : 'invisible'}`} title='Two actions share these keys'>!</span>
                  <Button size='sm' variant='ghost' className={prefs.keyBindings[a.id] === '' ? 'invisible' : ''}
                          onClick={() => set(a.id, '')} title='No keys for it'>Clear</Button>
                  <Button size='sm' variant='ghost' className={changed ? '' : 'invisible'} disabled={!changed}
                          onClick={() => set(a.id, undefined)} title={`Back to ${formatChordLabel(parseChord(a.default))}`}>Default</Button>
                </div>
              </Field>
            )
          })}
        </Section>
      ))}
      <Button size='sm' variant='ghost' disabled={!Object.keys(prefs.keyBindings).length}
              onClick={() => editorPrefsStore.set({ keyBindings: {} })}>
        Reset all shortcuts
      </Button>
    </OptionsPageBody>
  )
}
