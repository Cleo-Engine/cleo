import { useEffect, useMemo, useRef, useState } from 'react'
import { useCleoEngine } from '../EngineContext'
import { useHistory } from '../HistoryContext'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, SegmentedControl, TextInput } from '@cleo/app-kit/ui'
import { RestartIcon } from '@cleo/app-kit/ui/icons'
import { filterMorphNames, morphDefaultsOf, morphModelsOf, morphNamesOf, morphOwners, morphRowsSignature, withMorphDefault } from './morphRows'
import MorphRowList from './MorphRowList'

type Mode = 'preview' | 'default'

/** A defaults drag is one undo step once it rests this long. */
const IDLE_MS = 500

// The Model tab's Morphs section: a slider per morph (by name, across every model of the asset that has it).
// Preview shows a morph without changing the asset (ModelNode.previewMorph, never saved); Default sets the
// weight the model rests at (AnimatedModel.morphDefaults, saved with the asset, pushed to placed copies).
export default function MorphsSection() {
  const { modelSession, editorScene, eventEmitter } = useCleoEngine()
  const { push } = useHistory()
  const [, setVersion] = useState(0)
  const [mode, setMode] = useState<Mode>('preview')
  const [query, setQuery] = useState('')
  const rootId = modelSession?.levelIds[0]
  const root = rootId ? editorScene?.getNodeById(rootId) : null
  const models = morphModelsOf(root)
  const signature = morphRowsSignature(models)
  // Only a change to what the rows show re-renders them: moving a part must not redraw hundreds of sliders.
  const seen = useRef({ root, signature })
  seen.current = { root, signature }
  useEffect(() => {
    const onChange = () => {
      const now = morphRowsSignature(morphModelsOf(seen.current.root))
      if (now !== seen.current.signature) setVersion(v => v + 1)
    }
    eventEmitter.on('SCENE_CHANGED', onChange)
    return () => { eventEmitter.off('SCENE_CHANGED', onChange) }
  }, [eventEmitter])

  const names = useMemo(() => morphNamesOf(models), [signature])
  const owners = useMemo(() => morphOwners(models), [signature])
  const shown = useMemo(() => filterMorphNames(names, query), [names, query])

  // Leaving the model ends its previews: they are a look at the open asset, never part of it.
  useEffect(() => () => { for (const m of morphModelsOf(root)) m.clearMorphPreview() }, [rootId])

  // --- defaults: one undo step per drag ----------------------------------------------------------------
  const pending = useRef<{ before: Map<string, Record<string, number>>; timer: number } | null>(null)
  const restore = (state: Map<string, Record<string, number>>) => {
    for (const m of morphModelsOf(root)) {
      const d = state.get(m.id)
      if (d && 'morphDefaults' in m.model) (m.model as { morphDefaults: Record<string, number> }).morphDefaults = { ...d }
    }
    eventEmitter.emit('SCENE_CHANGED')
  }
  const flush = () => {
    const p = pending.current
    if (!p) return
    window.clearTimeout(p.timer)
    pending.current = null
    const before = p.before, after = morphDefaultsOf(morphModelsOf(root))
    push({ label: 'Morph defaults', undo: () => restore(before), redo: () => restore(after) })
  }
  useEffect(() => () => flush())

  if (!names.length) return null

  const valueOf = (name: string): number => {
    const m = owners.get(name)
    if (!m) return 0
    if (mode === 'default') return (m.model as { morphDefaults?: Record<string, number> }).morphDefaults?.[name] ?? 0
    return m.getMorph(name)
  }
  const set = (name: string, weight: number) => {
    if (mode === 'preview') {
      for (const m of models) m.previewMorph(name, weight)
      setVersion(v => v + 1)
      return
    }
    if (!pending.current) pending.current = { before: morphDefaultsOf(models), timer: 0 }
    window.clearTimeout(pending.current.timer)
    pending.current.timer = window.setTimeout(flush, IDLE_MS)
    withMorphDefault(models, name, weight)
    eventEmitter.emit('SCENE_CHANGED')
  }
  const reset = () => {
    if (mode === 'preview') { for (const m of models) m.clearMorphPreview(); setVersion(v => v + 1); return }
    flush()
    const before = morphDefaultsOf(models)
    for (const name of names) withMorphDefault(models, name, 0)
    const after = morphDefaultsOf(models)
    push({ label: 'Reset morph defaults', undo: () => restore(before), redo: () => restore(after) })
    eventEmitter.emit('SCENE_CHANGED')
  }

  return (
    <Collapsable title='Morphs' badge={names.length}>
      <div className='p-2 space-y-1'>
        <div className='flex items-center gap-1'>
          <SegmentedControl<Mode>
            className='grid grid-cols-2 gap-1 flex-1' grow
            options={[
              { value: 'preview', label: 'Preview', doc: 'studio/models-and-materials#morphs::Preview' },
              { value: 'default', label: 'Default', doc: 'studio/models-and-materials#morphs::Default' },
            ]}
            value={mode}
            onChange={m => { flush(); if (m === 'default') for (const x of models) x.clearMorphPreview(); setMode(m) }}
          />
          <Button size='icon' variant='ghost' title={mode === 'preview' ? 'Clear the preview' : 'Set every default back to 0'} onClick={reset}>
            <span className='block w-3.5 h-3.5'><RestartIcon /></span>
          </Button>
        </div>
        {names.length > 8 && <TextInput value={query} onChange={setQuery} placeholder='Search morphs' />}
        <MorphRowList className='max-h-[420px]' names={shown} resetKey={`${rootId}:${query}`} valueOf={valueOf}
                      onSet={set} onReset={name => set(name, 0)} />
      </div>
    </Collapsable>
  )
}
