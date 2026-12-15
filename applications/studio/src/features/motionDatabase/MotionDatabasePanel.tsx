import { useEffect, useMemo, useRef, useState } from 'react'
import {
  extrapolatePath, motionSettings, motionTableFor, searchMotion,
  type AnimatedModel, type Animator, type MotionDatabase, type MotionDatabaseEntry, type ModelNode, type PredictedPath,
} from 'cleo'
import { Button, Collapsable, DocScope, Field, Hint, NumberInput, Select, TextInput, Toggle } from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { firstSkinnedModelNode } from '../../utils/animationFields'
import { databaseTags } from '../../utils/motionDatabases'
import { useMotionDatabaseSession } from './MotionDatabaseContext'

// The motion database tab's Properties: the clips it plays (and which stretches of them, with what tags, mirrored or
// not), how it matches (the weight of each thing it compares, how often it searches, how fast a switch eases), and a
// Drive test that steers the tab's character with the keyboard through a motion state playing the working copy.
// Rows are documented in docs/studio/motion-matching.md.

const card = 'w-full p-2 flex flex-col gap-1'

/** `0-12.5, 20-40` as stretches; blank as none. Malformed parts are left out. */
function parseSpans(text: string): [number, number][] {
  return text.split(',').map(p => p.trim()).filter(Boolean).flatMap(p => {
    const m = p.match(/^(-?[\d.]+)\s*-\s*(-?[\d.]+)$/)
    if (!m) return []
    const a = Number(m[1]), b = Number(m[2])
    return Number.isFinite(a) && Number.isFinite(b) && b > a ? [[a, b] as [number, number]] : []
  })
}
const spansText = (spans?: [number, number][]) => (spans ?? []).map(([a, b]) => `${+a.toFixed(3)}-${+b.toFixed(3)}`).join(', ')

/** A text field that commits on blur or Enter, so a half-typed value is not parsed on every key. */
function LazyText({ value, onCommit, placeholder, title }: { value: string; onCommit: (v: string) => void; placeholder?: string; title?: string }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <TextInput value={draft} placeholder={placeholder} title={title} onChange={setDraft}
      onBlur={() => { if (draft !== value) onCommit(draft) }}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
  )
}

function EntryRow({ entry, clips, onChange, onRemove }: {
  entry: MotionDatabaseEntry; clips: string[]; onChange: (e: MotionDatabaseEntry, label: string) => void; onRemove: () => void
}) {
  const missing = !clips.includes(entry.clip)
  return (
    <div className='flex flex-col gap-1 rounded border border-control p-1.5'>
      <div className='flex items-center gap-1'>
        <Select className='min-w-0 flex-1' value={entry.clip} onChange={e => onChange({ ...entry, clip: e.target.value }, 'Clip')}>
          {missing && <option value={entry.clip}>{entry.clip} (not on this skeleton)</option>}
          {clips.map(c => <option key={c} value={c}>{c}</option>)}
        </Select>
        <Button size='sm' variant='ghost' title='Take this clip out of the database' onClick={onRemove}>Remove</Button>
      </div>
      <Field label='Tags'>
        <LazyText value={(entry.tags ?? []).join(', ')} placeholder='walk, neutral'
          onCommit={v => { const tags = v.split(',').map(t => t.trim()).filter(Boolean); onChange(tags.length ? { ...entry, tags } : (({ tags: _t, ...r }) => r)(entry), 'Tags') }} />
      </Field>
      <Field label='Ranges'>
        <LazyText value={spansText(entry.ranges)} placeholder='whole clip'
          onCommit={v => { const ranges = parseSpans(v); onChange(ranges.length ? { ...entry, ranges } : (({ ranges: _r, ...r }) => r)(entry), 'Ranges') }} />
      </Field>
      <Field label='Exclude'>
        <LazyText value={spansText(entry.exclude)} placeholder='nothing'
          onCommit={v => { const exclude = parseSpans(v); onChange(exclude.length ? { ...entry, exclude } : (({ exclude: _x, ...r }) => r)(entry), 'Exclude') }} />
      </Field>
      <Toggle checked={!!entry.mirror} label='Mirror'
        onChange={on => onChange(on ? { ...entry, mirror: true } : (({ mirror: _m, ...r }) => r)(entry), 'Mirror')} />
    </div>
  )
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
  const [driving, setDriving] = useState(false)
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
  const { asset, database, name, commit, rename, save, dirty } = useMotionDatabaseSession()
  const { rigs, animations } = useAssetLibrary()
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

  if (!asset || !database) return <div className='p-3 text-ui text-muted'>Open a motion database to edit it.</div>
  const s = motionSettings(database)
  const tags = databaseTags(database)
  const setEntries = (entries: MotionDatabaseEntry[], label: string) => commit({ ...database, entries }, label)
  const unused = clips.filter(c => !database.entries.some(e => e.clip === c))
  const feet = (database.bones ?? s.bones).find(b => b.slot === 'foot.L') ?? s.bones[0]
  const setFeet = (key: 'position' | 'velocity', v: number) => {
    const base = (database.bones?.length ? database.bones : s.bones).map(b => ({ ...b }))
    commit({ ...database, bones: base.map(b => (b.slot.startsWith('foot.') ? { ...b, [key]: Math.max(0, v) } : b)) }, `Feet ${key}`, `mdb.feet.${key}`)
  }
  const setTop = <K extends 'hipsVelocity' | 'sampleRate' | 'searchInterval' | 'blendHalfLife'>(key: K, v: number, label: string) =>
    commit({ ...database, [key]: v }, label, `mdb.${key}`)
  const setTrajectory = (key: 'position' | 'direction', v: number) =>
    commit({ ...database, trajectory: { ...database.trajectory, [key]: Math.max(0, v) } }, `Path ${key}`, `mdb.traj.${key}`)

  return (
    <DocScope page='studio/motion-matching'>
      <div className='flex flex-col'>
        <Collapsable title='Motion database' persistKey='motionDatabase.main'>
          <div className={card}>
            <Field label='Name'>
              <TextInput value={name} onChange={rename} />
            </Field>
            <div className='flex items-center gap-1'>
              <span className='text-ui-sm text-muted'>{database.entries.length} clip{database.entries.length === 1 ? '' : 's'}{tags.length ? ` · tags: ${tags.join(', ')}` : ''}</span>
              <span className='flex-1' />
              <Button size='sm' variant={dirty ? 'primary' : 'subtle'} onClick={save} title='Save the database and update every state that plays it'>Save</Button>
            </div>
          </div>
        </Collapsable>

        <Collapsable title='Clips' persistKey='motionDatabase.clips'>
          <div className={card}>
            {database.entries.map((e, i) => (
              <EntryRow key={i} entry={e} clips={clips}
                onChange={(next, label) => setEntries(database.entries.map((x, j) => (j === i ? next : x)), label)}
                onRemove={() => setEntries(database.entries.filter((_, j) => j !== i), 'Remove clip')} />
            ))}
            {!database.entries.length && <Hint>Add the long captures this character moves by: walking, running, setting off, stopping, turning.</Hint>}
            <div className='flex items-center gap-1'>
              <Select className='min-w-0 flex-1' value='' disabled={!unused.length}
                onChange={e => { if (e.target.value) setEntries([...database.entries, { clip: e.target.value }], 'Add clip') }}>
                <option value=''>{unused.length ? 'Add a clip…' : 'Every clip is in'}</option>
                {unused.map(c => <option key={c} value={c}>{c}</option>)}
              </Select>
              <Button size='sm' variant='subtle' disabled={!unused.length} title='Add every clip of the skeleton not in yet'
                onClick={() => setEntries([...database.entries, ...unused.map(clip => ({ clip }))], 'Add all clips')}>Add all</Button>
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
              <Button size='sm' variant={drive.driving ? 'primary' : 'subtle'} disabled={!database.entries.length}
                onClick={() => drive.setDriving(!drive.driving)}
                title='Steer the character with the keys: W/S ahead and back, A/D turn, Q/E step aside, Shift runs'>
                {drive.driving ? 'Stop' : 'Drive'}
              </Button>
              <span className='text-ui-sm text-muted'>W/S · A/D turn · Q/E aside · Shift run</span>
            </div>
            {tags.length > 0 && (
              <Field label='Play tags'>
                <LazyText value={testTags.join(', ')} placeholder='all'
                  onCommit={v => setTestTags(v.split(',').map(t => t.trim()).filter(Boolean))} />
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
