import { useEffect, useMemo, useRef, useState } from 'react'
import {
  extrapolatePath, humanoidSlotOf, motionSettings, motionTableFor, searchMotion,
  type AnimatedModel, type Animator, type MotionDatabase, type MotionDatabaseEntry, type ModelNode, type PredictedPath,
} from 'cleo'
import { Button, CloseIcon, Collapsable, ComboPanel, DocScope, Field, Hint, NumberInput, Popover, Select, TextInput, cn, type ComboChoice } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { firstSkinnedModelNode } from '../../utils/animationFields'
import { databaseTags } from '../../utils/motionDatabases'
import { machinesInNodeJson } from '../../utils/projectTriggers'
import { useMotionDatabaseSession } from './MotionDatabaseContext'
import TagChips from './TagChips'
import { tagUse, tagUseText, unusedTagReason, type NamedMachine, type TagUse } from './tagUse'
import { AddAllIcon, AddIcon, MirrorIcon, SaveDiskIcon, SteerIcon } from './motionDatabaseIcons'

// The motion database tab's Properties: the clips it plays (picked here, played in the viewport and their stretches
// marked on the Timeline below it), with what tags and mirrored or not; how it matches (the weight of each thing it
// compares, how often it searches, how fast a switch eases); and a Drive test that steers the tab's character with
// the keyboard through a motion state playing the working copy. Rows are documented in docs/studio/motion-matching.md.

const card = 'w-full p-2 flex flex-col gap-1'
const icon = 'block h-3.5 w-3.5'

/** A tag list with its key dropped when it is empty. */
const withTags = (entry: MotionDatabaseEntry, tags: string[]): MotionDatabaseEntry =>
  tags.length ? { ...entry, tags } : (({ tags: _t, ...r }) => r)(entry)

/** What an entry keeps of its clip, in a word: its ranges and cuts. */
function stretchText(entry: MotionDatabaseEntry): string {
  const r = entry.ranges?.length ?? 0, x = entry.exclude?.length ?? 0
  return [r ? `${r} range${r === 1 ? '' : 's'}` : 'whole clip', x ? `${x} cut` : ''].filter(Boolean).join(' · ')
}

function EntryRow({ entry, index, selected, clips, use, suggestions, onSelect, onChange, onRemove }: {
  entry: MotionDatabaseEntry; index: number; selected: boolean; clips: string[]; use: TagUse; suggestions: readonly ComboChoice[]
  onSelect: () => void; onChange: (e: MotionDatabaseEntry, label: string) => void; onRemove: () => void
}) {
  const missing = !clips.includes(entry.clip)
  const kind = entry.traverse ? 'traversal' : entry.jump ? 'jump' : ''
  return (
    <div className={cn('flex flex-col gap-1 rounded border p-1.5', selected ? 'border-accent/50 bg-accent/20' : 'border-control')}
      onClick={e => { if (!(e.target as HTMLElement).closest('button, select, input')) onSelect() }}>
      <div className='flex items-center gap-1'>
        {selected ? (
          <Select className='min-w-0 flex-1' value={entry.clip} title='The clip this entry plays'
            onChange={e => onChange({ ...entry, clip: e.target.value }, 'Clip')}>
            {missing && <option value={entry.clip}>{entry.clip} (not on this skeleton)</option>}
            {clips.map(c => <option key={c} value={c}>{c}</option>)}
          </Select>
        ) : (
          <button type='button' className={cn('min-w-0 flex-1 truncate text-left text-ui', missing && 'text-warning')}
            title={missing ? `"${entry.clip}" is not on this skeleton` : `Play ${entry.clip} and mark its stretches on the Timeline`}
            onClick={onSelect}>
            {entry.clip}
          </button>
        )}
        <span className='shrink-0 text-ui-2xs text-dim tabular-nums' title='Entry number, and what it keeps of the clip'>
          {kind && `${kind} · `}{stretchText(entry)} · #{index + 1}
        </span>
        <Button size='icon' variant='ghost' active={!!entry.mirror} aria-pressed={!!entry.mirror}
          title={entry.mirror ? 'Searched mirrored too: a turn to the left is also one to the right. Click to stop.' : 'Also search it mirrored left to right'}
          onClick={() => onChange(entry.mirror ? (({ mirror: _m, ...r }) => r)(entry) : { ...entry, mirror: true }, 'Mirror')}>
          <span className={icon}><MirrorIcon /></span>
        </Button>
        <Button size='icon' variant='ghost' title='Take this clip out of the database' onClick={onRemove}>
          <span className={icon}><CloseIcon /></span>
        </Button>
      </div>
      <TagChips tags={entry.tags ?? []} suggestions={suggestions} what='these frames'
        warning={t => unusedTagReason(t, use)} describe={t => tagUseText(t, use)}
        onChange={tags => onChange(withTags(entry, tags), 'Tags')} />
    </div>
  )
}

/** A clip "Add a clip" offers: one of this skeleton's, or one of another skeleton's animation, linked when picked. */
type Addable = { clip: string; animationId?: string; rigId?: string }

/** Whether a skeleton is a person's (hips, a head, two feet): what a character's clips can retarget from. */
function isHumanoidRig(rig: { skin?: { nodeNames?: [number, string][] } } | undefined): boolean {
  const slots = new Set((rig?.skin?.nodeNames ?? []).map(([, n]) => humanoidSlotOf(n)))
  return slots.has('hips') && slots.has('head') && slots.has('foot.L') && slots.has('foot.R')
}

/** Keys held for the Drive test. */
type Keys = { ahead: boolean; back: boolean; left: boolean; right: boolean; strafeLeft: boolean; strafeRight: boolean; run: boolean }
const NO_KEYS: Keys = { ahead: false, back: false, left: false, right: false, strafeLeft: false, strafeRight: false, run: false }
const KEY_OF: Record<string, keyof Keys> = {
  KeyW: 'ahead', ArrowUp: 'ahead', KeyS: 'back', ArrowDown: 'back', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
  KeyQ: 'strafeLeft', KeyE: 'strafeRight', ShiftLeft: 'run', ShiftRight: 'run',
}

type DriveStats = { frames: number; megabytes: number; bakeMs: number; searchMs: number; missing: string[] }
type Readout = NonNullable<Animator['motionDebug']>

/**
 * The Drive test: the tab's character plays a one-state machine whose motion state plays the working copy, its path
 * from the keys (in its own frame: it stays on the spot, its feet carrying it). Stops, and leaves the character at
 * rest, when the tab closes or the database changes.
 */
function useDrive(database: MotionDatabase | null, tags: string[], speeds: { walk: number; run: number; turn: number }) {
  const { instance } = useCleoEngine()
  const { driving, setDriving } = useMotionDatabaseSession()
  const [stats, setStats] = useState<DriveStats | null>(null)
  const [readout, setReadout] = useState<Readout | null>(null)
  const keys = useRef<Keys>({ ...NO_KEYS })
  const speedsRef = useRef(speeds)
  speedsRef.current = speeds

  useEffect(() => {
    if (!driving || !database || !instance?.scene) return
    const node = firstSkinnedModelNode(instance.scene.root) as ModelNode | null
    const animator = node?.animator
    const model = node?.model as AnimatedModel | undefined
    if (!node || !animator || !model?.skin) { setDriving(false); return }

    // What the bake costs, and a search, measured here rather than guessed.
    const t0 = performance.now()
    const table = motionTableFor(database, model.animations, model.skin)
    const bakeMs = performance.now() - t0
    const q = new Float32Array(table.dims)
    const s0 = performance.now()
    for (let i = 0; i < 20; i++) searchMotion(table, q)
    setStats({ frames: table.frames, megabytes: table.features.byteLength / 1e6, bakeMs, searchMs: (performance.now() - s0) / 20, missing: table.missing })

    // The path, from the keys: ahead/back at the walk or run speed, strafing, turning.
    const holder = node.parent as unknown as { predictMotionPath?: (t: readonly number[]) => PredictedPath | null }
    const before = holder.predictMotionPath
    holder.predictMotionPath = (times: readonly number[]) => {
      const k = keys.current, sp = speedsRef.current
      const speed = k.run ? sp.run : sp.walk
      const ahead = (k.ahead ? 1 : 0) - (k.back ? 1 : 0)
      const across = (k.strafeLeft ? 1 : 0) - (k.strafeRight ? 1 : 0)
      const len = Math.hypot(ahead, across) || 1
      const turn = ((k.left ? 1 : 0) - (k.right ? 1 : 0)) * sp.turn
      return extrapolatePath([across / len * speed, ahead / len * speed], turn, 0, times)
    }
    animator.setStateMachine({
      parameters: [], transitions: [],
      states: [{ name: 'Motion', clipName: '', loop: true, speed: 1, isEntry: true, motion: { database, ...(tags.length ? { tags } : {}) } }],
    } as any)

    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      const k = KEY_OF[e.code]
      if (k) { keys.current[k] = true; e.preventDefault() }
    }
    const up = (e: KeyboardEvent) => { const k = KEY_OF[e.code]; if (k) keys.current[k] = false }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    let raf = 0, last = performance.now(), lastReadout = 0
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      animator.checkTriggers()
      animator.update(dt)
      if (now - lastReadout > 100) { lastReadout = now; setReadout(animator.motionDebug) }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      keys.current = { ...NO_KEYS }
      holder.predictMotionPath = before
      animator.setStateMachine(null)
      animator.showBindPose()
      setReadout(null)
    }
  }, [driving, database, instance, tags.join(',')])

  return { driving, setDriving, stats, readout }
}

export default function MotionDatabasePanel() {
  const { asset, database, name, commit, rename, save, dirty, selected, select } = useMotionDatabaseSession()
  const { rigs, animations, animControllers, templates } = useAssetLibrary()
  const { linkAnimationToRig } = useCleoEngine()
  const [testTags, setTestTags] = useState<string[]>([])
  const [walk, setWalk] = useState(1.2)
  const [run, setRun] = useState(3)
  const [turn, setTurn] = useState(120)
  const drive = useDrive(database, testTags, { walk, run, turn })

  // Every clip the rig plays, by name: what an entry can name.
  const clips = useMemo(() => {
    const rig = asset ? rigs.find(r => r.id === asset.rigId) : undefined
    const names: string[] = []
    for (const id of rig?.animationIds ?? []) for (const c of animations.find(a => a.id === id)?.clips ?? []) if (!names.includes(c.name)) names.push(c.name)
    return names.sort((a, b) => a.localeCompare(b))
  }, [asset, rigs, animations])

  // Who searches this database's tags: every animator asset's machine and every template's.
  const use = useMemo<TagUse>(() => {
    const machines: NamedMachine[] = animControllers.map(c => ({ name: c.name, machine: c.machine }))
    for (const t of templates) for (const m of machinesInNodeJson(t.nodeJson)) machines.push({ name: t.name, machine: m })
    return tagUse(asset?.id ?? '', machines)
  }, [asset?.id, animControllers, templates])

  if (!asset || !database) return <div className='p-3 text-ui text-muted'>Open a motion database to edit it.</div>
  const s = motionSettings(database)
  const tags = databaseTags(database)
  const setEntries = (entries: MotionDatabaseEntry[], label: string) => commit({ ...database, entries }, label)
  const unused = clips.filter(c => !database.entries.some(e => e.clip === c))
  // The "+" chip offers the database's own tags first, then the ones animators search that no entry carries yet.
  const suggestions: ComboChoice[] = [
    ...tags.map(t => ({ value: t, group: 'In this database' })),
    ...[...use.byTag.keys()].filter(t => !tags.includes(t)).sort().map(t => ({ value: t, group: 'Searched by animators' })),
  ]
  // Clips of other skeletons: picking one links its animation to this database's skeleton (it is retargeted).
  const rig = rigs.find(r => r.id === asset.rigId)
  const foreign: { choice: ComboChoice; add: Addable }[] = []
  // Two skeletons of one name are told apart by a number.
  const rigLabel = new Map<string, string>()
  for (const r of rigs) {
    const same = [...rigLabel.values()].filter(l => l === r.name || l.startsWith(`${r.name} (`)).length
    rigLabel.set(r.id, same ? `${r.name} (${same + 1})` : r.name)
  }
  for (const a of animations) {
    if (rig?.animationIds?.includes(a.id)) continue
    const from = rigs.find(r => r.id === a.rigId)
    if (!from || from.id === asset.rigId || !isHumanoidRig(from)) continue
    for (const c of a.clips) {
      // A clip of a name the skeleton already plays would be hidden behind it: clips are found by name.
      if (clips.includes(c.name)) continue
      foreign.push({ choice: { value: `${a.id}\u0000${c.name}`, label: c.name, group: `From ${rigLabel.get(from.id)}` }, add: { clip: c.name, animationId: a.id, rigId: a.rigId } })
    }
  }
  foreign.sort((x, y) => (x.choice.group ?? '').localeCompare(y.choice.group ?? '') || (x.choice.label ?? '').localeCompare(y.choice.label ?? ''))
  const addChoices: ComboChoice[] = [
    ...unused.map(c => ({ value: c, group: 'On this skeleton' })),
    ...foreign.map(f => f.choice),
  ]
  const add = (value: string) => {
    const f = foreign.find(x => x.choice.value === value)
    if (f?.add.animationId && asset.rigId) linkAnimationToRig(asset.rigId, f.add.animationId)
    const clip = f?.add.clip ?? value
    setEntries([...database.entries, { clip }], 'Add clip')
    select(database.entries.length)
  }
  const feet = (database.bones ?? s.bones).find(b => b.slot === 'foot.L') ?? s.bones[0]
  const setFeet = (key: 'position' | 'velocity', v: number) => {
    const base = (database.bones?.length ? database.bones : s.bones).map(b => ({ ...b }))
    commit({ ...database, bones: base.map(b => (b.slot.startsWith('foot.') ? { ...b, [key]: Math.max(0, v) } : b)) }, `Feet ${key}`, `mdb.feet.${key}`)
  }
  const setTop = <K extends 'hipsVelocity' | 'sampleRate' | 'searchInterval' | 'blendHalfLife'>(key: K, v: number, label: string) =>
    commit({ ...database, [key]: v }, label, `mdb.${key}`)
  const setTrajectory = (key: 'position' | 'direction', v: number) =>
    commit({ ...database, trajectory: { ...database.trajectory, [key]: Math.max(0, v) } }, `Path ${key}`, `mdb.traj.${key}`)
  const unusedTags = tags.filter(t => unusedTagReason(t, use))

  return (
    <DocScope page='studio/motion-matching'>
      <div className='flex flex-col'>
        <Collapsable title='Motion database' persistKey='motionDatabase.main'>
          <div className={card}>
            <Field label='Name'>
              <TextInput value={name} onChange={rename} />
            </Field>
            <div className='flex items-center gap-1'>
              <span className='text-ui-sm text-muted'>{database.entries.length} clip{database.entries.length === 1 ? '' : 's'} · {tags.length} tag{tags.length === 1 ? '' : 's'}</span>
              <span className='flex-1' />
              <Button size='icon' variant={dirty ? 'primary' : 'ghost'} onClick={save} title='Save the database and update every state that plays it (Ctrl+S)'>
                <span className={icon}><SaveDiskIcon /></span>
              </Button>
            </div>
            {unusedTags.length > 0 && (
              <Hint>Nothing searches {unusedTags.length === 1 ? 'the tag' : 'the tags'} {unusedTags.join(', ')}: frames tagged only that way never play.</Hint>
            )}
          </div>
        </Collapsable>

        <Collapsable title='Clips' persistKey='motionDatabase.clips'>
          <div className={card}>
            {database.entries.map((e, i) => (
              <EntryRow key={i} entry={e} index={i} selected={selected === i} clips={clips} use={use} suggestions={suggestions}
                onSelect={() => select(i)}
                onChange={(next, label) => setEntries(database.entries.map((x, j) => (j === i ? next : x)), label)}
                onRemove={() => { setEntries(database.entries.filter((_, j) => j !== i), 'Remove clip'); if (selected === i) select(null) }} />
            ))}
            {!database.entries.length && <Hint>Add the long captures this character moves by: walking, running, setting off, stopping, turning.</Hint>}
            <div className='flex items-center gap-1'>
              <Popover
                trigger={<><span className={icon}><AddIcon /></span><span>Add a clip</span></>}
                triggerClassName='inline-flex h-6 items-center gap-1 rounded bg-control px-2 text-ui-sm hover:bg-control-hover'
                title='Add a clip of this skeleton, or of another one (its animation is linked to this skeleton and retargeted)'
                className='p-0' disabled={!addChoices.length}>
                {close => (
                  <ComboPanel value='' choices={addChoices} noun='clip' allowEmpty={false} allowCustom={false}
                    onPick={v => { add(v); close() }} />
                )}
              </Popover>
              <Button size='icon' variant='ghost' disabled={!unused.length} title='Add every clip of the skeleton not in yet'
                onClick={() => setEntries([...database.entries, ...unused.map(clip => ({ clip }))], 'Add all clips')}>
                <span className={icon}><AddAllIcon /></span>
              </Button>
            </div>
          </div>
        </Collapsable>
        <Collapsable title='Matching' persistKey='motionDatabase.matching' defaultOpen={false}>
          <div className={card}>
            <Field label='Feet position'><NumberInput value={feet.position ?? 0} step={0.05} min={0} onChange={v => setFeet('position', v)} /></Field>
            <Field label='Feet velocity'><NumberInput value={feet.velocity ?? 0} step={0.05} min={0} onChange={v => setFeet('velocity', v)} /></Field>
            <Field label='Hips velocity'><NumberInput value={s.hipsVelocity} step={0.05} min={0} onChange={v => setTop('hipsVelocity', Math.max(0, v), 'Hips velocity')} /></Field>
            <Field label='Path position'><NumberInput value={s.trajectory.position} step={0.05} min={0} onChange={v => setTrajectory('position', v)} /></Field>
            <Field label='Path direction'><NumberInput value={s.trajectory.direction} step={0.05} min={0} onChange={v => setTrajectory('direction', v)} /></Field>
            <Field label='Frames per second'><NumberInput value={s.sampleRate} step={5} min={5} max={120} onChange={v => setTop('sampleRate', v, 'Frames per second')} /></Field>
            <Field label='Search interval'><NumberInput value={s.searchInterval} step={0.01} min={0.02} max={2} onChange={v => setTop('searchInterval', v, 'Search interval')} /></Field>
            <Field label='Blend half-life'><NumberInput value={s.blendHalfLife} step={0.01} min={0} max={1} onChange={v => setTop('blendHalfLife', v, 'Blend half-life')} /></Field>
          </div>
        </Collapsable>

        <Collapsable title='Drive' persistKey='motionDatabase.drive'>
          <div className={card}>
            <div className='flex items-center gap-1'>
              <Button size='icon' variant='ghost' active={drive.driving} aria-pressed={drive.driving} disabled={!database.entries.length}
                onClick={() => drive.setDriving(!drive.driving)}
                title={drive.driving ? 'Stop driving' : 'Steer the character with the keys: W/S ahead and back, A/D turn, Q/E step aside, Shift runs'}>
                <span className={icon}><SteerIcon /></span>
              </Button>
              <span className='text-ui-sm text-muted'>W/S · A/D turn · Q/E aside · Shift run</span>
            </div>
            {tags.length > 0 && (
              <Field label='Play tags'>
                <TagChips tags={testTags} suggestions={tags.map(t => ({ value: t }))} what='what Drive plays (none: every frame)'
                  onChange={setTestTags} />
              </Field>
            )}
            <Field label='Walk speed'><NumberInput value={walk} step={0.1} min={0} onChange={setWalk} /></Field>
            <Field label='Run speed'><NumberInput value={run} step={0.1} min={0} onChange={setRun} /></Field>
            <Field label='Turn speed'><NumberInput value={turn} step={10} min={0} onChange={setTurn} /></Field>
            {drive.stats && (
              <Hint>
                {drive.stats.frames} frames, {drive.stats.megabytes.toFixed(1)} MB; baked in {drive.stats.bakeMs.toFixed(0)} ms, a search
                takes {drive.stats.searchMs.toFixed(2)} ms.{drive.stats.missing.length ? ` Not on this character: ${drive.stats.missing.join(', ')}.` : ''}
              </Hint>
            )}
            {drive.readout && (
              <div className='flex flex-col gap-0.5 text-ui-sm tabular-nums'>
                <span className='truncate' title={drive.readout.clip}>{drive.readout.clip} · {drive.readout.time.toFixed(2)} s</span>
                <span className='text-muted'>{drive.readout.switchesPerSecond} switch{drive.readout.switchesPerSecond === 1 ? '' : 'es'} a second{drive.readout.inertializing ? ' · easing' : ''}{drive.readout.tags.length ? ` · ${drive.readout.tags.join(', ')}` : ''}</span>
                {drive.readout.search?.groups.map(g => (
                  <span key={g.name} className='flex justify-between text-muted'><span>{g.name}</span><span>{g.cost.toFixed(3)}</span></span>
                ))}
              </div>
            )}
          </div>
        </Collapsable>
      </div>
    </DocScope>
  )
}
