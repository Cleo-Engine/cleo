import { useState } from 'react'
import type { AnimationStyle } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { Button, ButtonWithConfirm, cn, hintClass, OptionalNumberInput, Select, TextInput } from '@cleo/app-kit/ui'
import ConditionTreeView from '../../components/ConditionTreeView'
import type { ConditionParam } from '../../components/ConditionTreeView'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useStateMachine, effectiveType } from './StateMachineContext'
import {
  addStyle, machineMotionTags, machineSearchedTags, machineSetDatabases, moveStyle, patchStyle, removeStyle, renameSwap, styleCondition,
  styleSummary, withClipSwap, withTagSwap,
} from './styles'

// The Parameters panel's Styles section: other sets of animations the whole graph plays while their conditions hold
// (injured, tired), each swapping the motion database's tags and the clips the states name. See
// AnimationStateMachine.styles and docs/studio/animation.md "Styles".

const tight = 'px-1 py-0.5'

export function StylesSection() {
  const { fullSm, setStyles, target, simulate } = useStateMachine()
  const styles = fullSm.styles ?? []
  const [open, setOpen] = useState<string | null>(null)
  // While testing: the style the animator plays now, and one tried whatever its conditions.
  const playing = simulate ? target?.animator.styleName ?? null : null
  const [tried, setTried] = useState<string | null>(null)
  const tryStyle = (name: string | null) => {
    setTried(name)
    target?.animator.forceStyle(name ?? undefined)
  }

  return (
    <Collapsable title='Styles' badge={styles.length || undefined} doc='studio/animation#styles'>
      <div className='flex flex-col gap-1.5 p-2'>
        {styles.length === 0 && (
          <p className={cn(hintClass, 'text-ui-xs')}>
            A style plays other animations while its conditions hold, injured or tired, say: it searches other tags of the
            motion database and plays other clips in place of the ones the states name, with no states of its own.
          </p>
        )}
        {styles.map((st, i) => (
          <StyleCard key={`${i}:${st.name}`} index={i} style={st} count={styles.length} playing={playing === st.name}
            tried={tried === st.name} open={open === st.name} onOpen={o => setOpen(o ? st.name : null)}
            onTry={on => tryStyle(on ? st.name : null)} />
        ))}
        <div className='flex items-center gap-1'>
          <Button size='sm' variant='subtle' onClick={() => {
            const next = addStyle(styles)
            setStyles(next, 'Add style')
            setOpen(next[next.length - 1].name)
          }}>+ Style</Button>
          {simulate && tried && <Button size='sm' variant='ghost' title='Play the style whose conditions hold again' onClick={() => tryStyle(null)}>↺ Follow conditions</Button>}
        </div>
      </div>
    </Collapsable>
  )
}

function StyleCard({ index, style, count, playing, tried, open, onOpen, onTry }: {
  index: number; style: AnimationStyle; count: number; playing: boolean; tried: boolean; open: boolean
  onOpen: (open: boolean) => void; onTry: (on: boolean) => void
}) {
  const { fullSm, setStyles, clips, simulate, modelId } = useStateMachine()
  const { motionDatabases, models } = useAssetLibrary()
  const styles = fullSm.styles ?? []
  const set = (patch: Partial<AnimationStyle>, label = 'Style', merge?: string) =>
    setStyles(patchStyle(styles, index, patch), label, merge)
  const put = (next: AnimationStyle, label: string) => setStyles(styles.map((s, i) => (i === index ? next : s)), label)
  const params: ConditionParam[] = fullSm.parameters.map(p => ({ name: p.name, type: effectiveType(p) }))
  // The databases written for this character's skeleton, when it is known (as the motion state rows list them).
  const rigId = modelId ? models.find(m => m.id === modelId)?.rigId : undefined
  const databases = rigId ? motionDatabases.filter(d => d.rigId === rigId) : motionDatabases
  const searched = machineSearchedTags(fullSm)
  const allTags = machineMotionTags(fullSm, databases)
  const tagSwaps = Object.entries(style.tags ?? {})
  const setDatabases = machineSetDatabases(fullSm, databases)
  const picked = style.databases ?? []
  const pickedTags = style.searchTags ?? []
  const clipSwaps = Object.entries(style.clips ?? {})

  return (
    <div className={cn('rounded border border-control', open && 'bg-surface')}>
      <div className='flex items-center gap-1 px-1.5 py-1'>
        <button type='button' className='flex min-w-0 flex-1 items-center gap-1.5 text-left' onClick={() => onOpen(!open)}
          title={open ? 'Close' : 'Edit its name, when it plays and what it swaps'}>
          <span className='min-w-0 truncate text-ui text-fg'>{style.name}</span>
          <span className='min-w-0 truncate text-ui-xs text-dim'>{styleSummary(style)}</span>
          {playing && <span className='rounded bg-accent/20 px-1 text-ui-xs text-accent'>playing</span>}
        </button>
        {simulate && (
          <Button size='sm' variant={tried ? 'subtle' : 'ghost'} className='px-1 py-0'
            title={tried ? 'Stop trying it: play the style whose conditions hold' : 'Try it now, whatever its conditions'}
            onClick={() => onTry(!tried)}>{tried ? 'Trying' : 'Try'}</Button>
        )}
        <Button size='sm' variant='ghost' className='px-1 py-0' disabled={index === 0} title='Earlier: tried before the ones below it'
          onClick={() => setStyles(moveStyle(styles, index, -1), 'Move style')}>▲</Button>
        <Button size='sm' variant='ghost' className='px-1 py-0' disabled={index === count - 1} title='Later: tried after the ones above it'
          onClick={() => setStyles(moveStyle(styles, index, 1), 'Move style')}>▼</Button>
        <ButtonWithConfirm variant='remove' size='sm' title='Delete this style' onClick={() => setStyles(removeStyle(styles, index), 'Delete style')}>✕</ButtonWithConfirm>
      </div>
      {open && (
        <div className='flex flex-col gap-2 px-2 pb-2'>
          <TextInput className={cn(tight, 'min-w-0')} value={style.name} title='Its name: what scripts and the debugger call it'
            onChange={v => set({ name: v }, 'Rename style', `style:${index}:name`)} />

          <div className='flex flex-col gap-1'>
            <span className='text-ui-xs text-muted'>Plays while</span>
            {params.length === 0
              ? <p className={cn(hintClass, 'text-ui-xs')}>Add a parameter (a Toggle such as Injured) for it to ask about.</p>
              : <ConditionTreeView params={params} node={styleCondition(style)} onChange={next => set({ condition: next }, 'Style conditions', `style:${index}:when`)} />}
            <p className={cn(hintClass, 'text-ui-xs')}>No conditions: it always plays, unless one above it does.</p>
          </div>

          {(setDatabases.length > 0 || picked.length > 0) && (
            <div className='flex flex-col gap-1'
              title='Which of a motion state&apos;s set of databases its searches keep to while this style holds. Each motion state takes the first style that holds and names any of its own databases.'>
              <span className='text-ui-xs text-muted'>Search databases (motion states with a set)</span>
              <div className='flex flex-wrap items-center gap-1'>
                {picked.map(name => (
                  <span key={name} className='flex items-center gap-0.5 rounded bg-control px-1 text-ui-sm'>
                    {setDatabases.includes(name) ? name : `${name}: in no set`}
                    <button type='button' className='text-dim hover:text-fg' title={`Stop searching ${name}`}
                      onClick={() => set({ databases: picked.filter(x => x !== name).length ? picked.filter(x => x !== name) : undefined }, 'Style databases')}>×</button>
                  </span>
                ))}
                <Select className={cn(tight, 'w-[110px]')} value='' title='A database of the set searched while this style plays'
                  onChange={e => e.target.value && set({ databases: [...picked, e.target.value] }, 'Style databases')}>
                  <option value=''>+ database</option>
                  {setDatabases.filter(n => !picked.includes(n)).map(n => <option key={n} value={n}>{n}</option>)}
                </Select>
              </div>
              {!picked.length && <p className={cn(hintClass, 'text-ui-xs')}>None picked: the databases are left to the next style that picks some.</p>}
            </div>
          )}

          {(allTags.length > 0 || pickedTags.length > 0) && (
            <div className='flex flex-col gap-1'
              title='The tags a motion state searches while this style holds, in place of its own. Each motion state takes the first style that holds and names any of its tags or databases, so one style can name a ground state&apos;s tags and an air state&apos;s together.'>
              <span className='text-ui-xs text-muted'>Search tags (motion states)</span>
              <div className='flex flex-wrap items-center gap-1'>
                {pickedTags.map(tag => (
                  <span key={tag} className='flex items-center gap-0.5 rounded bg-control px-1 text-ui-sm'>
                    {allTags.includes(tag) ? tag : `${tag}: on no frame`}
                    <button type='button' className='text-dim hover:text-fg' title={`Stop searching ${tag}`}
                      onClick={() => set({ searchTags: pickedTags.filter(x => x !== tag).length ? pickedTags.filter(x => x !== tag) : undefined }, 'Style search tags')}>×</button>
                  </span>
                ))}
                <Select className={cn(tight, 'w-[96px]')} value='' title='A tag searched while this style plays'
                  onChange={e => e.target.value && set({ searchTags: [...pickedTags, e.target.value] }, 'Style search tags')}>
                  <option value=''>+ tag</option>
                  {allTags.filter(t => !pickedTags.includes(t)).map(t => <option key={t} value={t}>{t}</option>)}
                </Select>
              </div>
              {!pickedTags.length && <p className={cn(hintClass, 'text-ui-xs')}>None picked: the states search their own tags, or the next style&apos;s.</p>}
            </div>
          )}

          <div className='flex flex-col gap-1'>
            <span className='text-ui-xs text-muted'>Searches instead (motion states)</span>
            {tagSwaps.map(([from, into]) => (
              <div key={from} className='flex flex-wrap items-center gap-1'>
                <Select className={cn(tight, 'w-[96px]')} value={from} title='The tag the motion states search'
                  onChange={e => put({ ...style, tags: renameSwap(style.tags, from, e.target.value) }, 'Style tags')}>
                  {[...new Set([from, ...searched])].map(t => <option key={t} value={t}>{t}</option>)}
                </Select>
                <span className='text-ui-xs text-dim'>→</span>
                {into.map(t => (
                  <span key={t} className='flex items-center gap-0.5 rounded bg-control px-1 text-ui-sm'>
                    {t}
                    <button type='button' className='text-dim hover:text-fg' title={`Stop searching ${t} for it`}
                      onClick={() => put(withTagSwap(style, from, into.filter(x => x !== t)), 'Style tags')}>×</button>
                  </span>
                ))}
                <Select className={cn(tight, 'w-[80px]')} value='' title='A tag searched in its place'
                  onChange={e => e.target.value && put(withTagSwap(style, from, [...into, e.target.value]), 'Style tags')}>
                  <option value=''>+ tag</option>
                  {allTags.filter(t => !into.includes(t)).map(t => <option key={t} value={t}>{t}</option>)}
                </Select>
                <Button size='sm' variant='ghost' className='px-1 py-0' title='Remove this swap'
                  onClick={() => put(withTagSwap(style, from, null), 'Style tags')}>✕</Button>
              </div>
            ))}
            {searched.some(t => !style.tags?.[t]) ? (
              <Select className={cn(tight, 'w-[150px]')} value='' title='A tag the motion states search, for others in its place'
                onChange={e => e.target.value && put({ ...style, tags: { ...(style.tags ?? {}), [e.target.value]: [] } }, 'Style tags')}>
                <option value=''>+ Swap a tag</option>
                {searched.filter(t => !style.tags?.[t]).map(t => <option key={t} value={t}>{t}</option>)}
              </Select>
            ) : !searched.length && <p className={cn(hintClass, 'text-ui-xs')}>No motion state searches tags in this animator.</p>}
          </div>

          <div className='flex flex-col gap-1'>
            <span className='text-ui-xs text-muted'>Plays instead (clips)</span>
            {clipSwaps.map(([from, into]) => (
              <div key={from} className='flex items-center gap-1'>
                <Select className={cn(tight, 'min-w-0 flex-1')} value={from} title='The clip a state or a blend space plays'
                  onChange={e => put({ ...style, clips: renameSwap(style.clips, from, e.target.value) }, 'Style clips')}>
                  {[...new Set([from, ...clips])].map(c => <option key={c} value={c}>{c}</option>)}
                </Select>
                <span className='text-ui-xs text-dim'>→</span>
                <Select className={cn(tight, 'min-w-0 flex-1')} value={into} title='The clip played in its place'
                  onChange={e => put(withClipSwap(style, from, e.target.value), 'Style clips')}>
                  {[...new Set([into, ...clips])].map(c => <option key={c} value={c}>{clips.includes(c) ? c : `${c}: missing`}</option>)}
                </Select>
                <Button size='sm' variant='ghost' className='px-1 py-0' title='Remove this swap'
                  onClick={() => put(withClipSwap(style, from, null), 'Style clips')}>✕</Button>
              </div>
            ))}
            <Select className={cn(tight, 'w-[150px]')} value='' title='A clip, for another in its place'
              onChange={e => {
                const from = e.target.value
                if (!from) return
                const into = clips.find(c => c !== from && !Object.values(style.clips ?? {}).includes(c)) ?? from
                put({ ...style, clips: { ...(style.clips ?? {}), [from]: into } }, 'Style clips')
              }}>
              <option value=''>+ Swap a clip</option>
              {clips.filter(c => !style.clips?.[c]).map(c => <option key={c} value={c}>{c}</option>)}
            </Select>
          </div>

          <label className='flex items-center gap-1 text-ui-sm text-muted' title='Seconds a switch into it blends over; empty uses the animator’s'>
            Blend
            <OptionalNumberInput className='w-14' value={style.blendTime} step={0.05} min={0} placeholder='auto'
              onChange={v => set({ blendTime: v }, 'Style blend', `style:${index}:blend`)} />
            s
          </label>
        </div>
      )}
    </div>
  )
}
