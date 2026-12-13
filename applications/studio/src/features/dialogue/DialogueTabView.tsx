import { useEffect, useRef, useState } from 'react'
import { dialoguePartId, splitBySentence, captionAt, captionStore, captionText } from 'cleo'
import type { DialogueData, DialogueLine } from 'cleo'
import { DocScope, cn, PlayIcon, StopIcon, CloseIcon, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS } from '@cleo/app-kit/ui'
import { RegionLane, TimeRuler } from '@cleo/app-kit/timeline'
import { WaveformView } from '@cleo/app-kit/audio'
import { useCleoEngine } from '../EngineContext'
import { useSamplePeaks } from '../sound/samplePeaks'
import { useDialogue } from './DialogueEditorContext'

// The dialogue tab, in the viewport's place: the lines in order (speaker, caption, voice; drag to reorder), the selected
// line's voice with its caption segments on a lane under it (drag across to make one, edges to retime, double-click to
// edit its words; ✂ cuts the caption at its sentences), and the caption as the game shows it. Settings in Properties.

export default function DialogueTabView() {
  const { editorMode, soundSamples } = useCleoEngine()
  const { asset, dialogue, edit, rename, lineId, selectLine, preview } = useDialogue()
  const [drag, setDrag] = useState<string | null>(null)
  if (editorMode !== 'dialogue' || !asset || !dialogue) return null
  const line = dialogue.lines.find(l => l.id === lineId) ?? null
  const speaker = (l: DialogueLine) => dialogue.speakers.find(s => s.id === l.speaker)
  const sampleName = (id: string) => (id ? soundSamples.find(s => s.id === id)?.name ?? 'missing sample' : '')
  const setLine = (id: string, patch: Partial<DialogueLine>, label: string, coalesce?: string) =>
    edit(d => ({ ...d, lines: d.lines.map(l => (l.id === id ? { ...l, ...patch } : l)) }), { label, ...(coalesce ? { coalesce } : {}) })
  const addLine = () => {
    const id = dialoguePartId('line')
    edit(d => ({ ...d, lines: [...d.lines, { id, speaker: line?.speaker ?? d.speakers[0]?.id ?? '', text: '', sampleId: '', slice: '', segments: [], event: '', hold: 2 }] }), { label: 'Add line' })
    selectLine(id)
  }
  const move = (from: string, to: string) => edit((d: DialogueData) => {
    const lines = [...d.lines]
    const i = lines.findIndex(l => l.id === from), j = lines.findIndex(l => l.id === to)
    if (i < 0 || j < 0) return d
    const [l] = lines.splice(i, 1)
    lines.splice(j, 0, l)
    return { ...d, lines }
  }, { label: 'Reorder lines' })

  return (
    <DocScope page='studio/dialogue'>
      <div className='absolute inset-0 flex flex-col bg-surface-sunken text-fg'>
        <div className='flex shrink-0 items-center gap-2 border-b border-border px-2 py-1.5'>
          <input className='w-40 rounded border border-border bg-control px-1.5 py-0.5 text-ui-sm' value={asset.name}
            onChange={e => rename(e.target.value)} title='The dialogue’s name, which its events carry' />
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Play from the selected line to the end'
              onClick={() => preview.play()}><span className='block h-3.5 w-3.5'><PlayIcon /></span></button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop'
              onClick={() => preview.stop()}><span className='block h-3.5 w-3.5'><StopIcon /></span></button>
          </div>
          <span className='text-ui-xs text-dim' title='Dialogue mode (Properties ▸ Dialogue)'>{dialogue.mode === 'random' ? 'barks: a random line each play' : `${dialogue.lines.length} lines in order`}</span>
          <button type='button' className='ml-auto rounded border border-border px-2 py-0.5 text-ui-sm text-dim hover:text-fg' title='Add a line after the last' onClick={addLine}>+</button>
        </div>

        {/* The lines. */}
        <div className='min-h-0 flex-1 overflow-auto'>
          {dialogue.lines.length === 0 && <div className='p-4 text-ui-sm text-dim'>No lines yet: + adds one.</div>}
          {dialogue.lines.map((l, i) => {
            const sp = speaker(l)
            const current = preview.lineId() === l.id
            return (
              <div key={l.id} draggable onDragStart={() => setDrag(l.id)} onDragOver={e => e.preventDefault()}
                onDrop={() => { if (drag && drag !== l.id) move(drag, l.id); setDrag(null) }}
                onClick={() => selectLine(l.id)}
                className={cn('flex items-center gap-2 border-b border-border px-2 py-1', l.id === lineId ? 'bg-primary/15' : 'hover:bg-control-hover', current && 'ring-1 ring-inset ring-highlight')}>
                <span className='w-6 shrink-0 cursor-grab text-right text-ui-2xs tabular-nums text-dim' title='Drag to reorder'>{i + 1}</span>
                <select className='w-28 shrink-0 rounded border border-border bg-control px-1 py-0.5 text-ui-xs' value={l.speaker}
                  style={{ color: sp?.color }} onChange={e => setLine(l.id, { speaker: e.target.value }, 'Speaker')} title='Who says it'>
                  <option value=''>(no one)</option>
                  {dialogue.speakers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <input className='min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-ui-sm hover:border-border focus:border-border focus:bg-control'
                  value={l.text} placeholder='What is said' onChange={e => setLine(l.id, { text: e.target.value }, 'Line text', `text:${l.id}`)} />
                <span className='w-28 shrink-0 truncate text-ui-2xs text-dim' title={l.sampleId ? 'Its voice' : 'No voice: shown for its hold'}>{sampleName(l.sampleId) || `${l.hold}s, silent`}</span>
                {l.event && <span className='shrink-0 rounded bg-control px-1 text-ui-2xs text-dim' title='The event it fires'>{l.event}</span>}
                <button type='button' className='p-0.5 text-dim hover:text-fg' title='Hear this line' onClick={e => { e.stopPropagation(); selectLine(l.id); preview.play(l.id, true) }}>
                  <span className='block h-3 w-3'><PlayIcon /></span>
                </button>
                <button type='button' className='p-0.5 text-dim hover:text-danger-fg' title='Remove this line'
                  onClick={e => { e.stopPropagation(); edit(d => ({ ...d, lines: d.lines.filter(x => x.id !== l.id) }), { label: 'Remove line' }); if (lineId === l.id) selectLine(null) }}>
                  <span className='block h-3 w-3'><CloseIcon /></span>
                </button>
              </div>
            )
          })}
        </div>

        {/* The selected line's voice and caption segments, and the caption as the game shows it. */}
        {line && <LineVoice line={line} setLine={setLine} />}
      </div>
    </DocScope>
  )
}

function LineVoice({ line, setLine }: { line: DialogueLine; setLine: (id: string, patch: Partial<DialogueLine>, label: string, coalesce?: string) => void }) {
  const { soundSamples } = useCleoEngine()
  const { dialogue, preview } = useDialogue()
  const peaks = useSamplePeaks(line.sampleId || null)
  const sample = soundSamples.find(s => s.id === line.sampleId)
  const cut = line.slice ? sample?.settings.slices?.find(s => s.name === line.slice) : undefined
  const length = cut ? cut.end - cut.start : (peaks?.duration ?? line.hold)
  const boxRef = useRef<HTMLDivElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(600)
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(Math.max(200, el.clientWidth)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const pxPerSec = width / Math.max(0.5, length)
  // The playhead and the caption follow the preview.
  const [caption, setCaption] = useState('')
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const t = preview.lineId() === line.id ? preview.lineTime() : null
      if (headRef.current) {
        headRef.current.style.display = t === null ? 'none' : 'block'
        if (t !== null) headRef.current.style.transform = `translateX(${t * pxPerSec}px)`
      }
      const shown = captionStore.visible()[0]
      setCaption(shown ? captionText(shown, true) : '')
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [preview, line.id, pxPerSec])
  const sp = dialogue?.speakers.find(s => s.id === line.speaker)
  const regions = line.segments.map((s, i) => ({ id: String(i), label: s.text, start: s.start, end: s.end }))
  const segs = (next: DialogueLine['segments'], label: string, coalesce?: string) => setLine(line.id, { segments: next }, label, coalesce)

  return (
    <div className='shrink-0 border-t border-border'>
      <div className='flex items-center gap-2 px-2 py-1 text-ui-xs text-dim'>
        <span>Voice and caption</span>
        <button type='button' className='rounded border border-border px-1.5 py-0.5 hover:text-fg' title='Cut the caption at its sentences, timed over the voice by how much each says'
          onClick={() => segs(splitBySentence(line.text, length), 'Split caption')}>✂</button>
        <button type='button' className='rounded border border-border px-1.5 py-0.5 hover:text-fg' title='One caption for the whole line'
          onClick={() => segs([], 'Join caption')}>⤚</button>
        <span className='ml-auto tabular-nums'>{length.toFixed(2)} s</span>
      </div>
      <div ref={boxRef} className='relative mx-2 mb-1'>
        <div className='relative' style={{ height: 22 }}>
          <TimeRuler from={0} to={length} pxPerSec={pxPerSec} height={22} />
        </div>
        <div className='bg-surface'>
          {peaks
            ? <WaveformView pyramid={peaks.pyramid} viewStart={cut?.start ?? 0} pxPerSec={pxPerSec} height={52} colorToken='--accent' />
            : <div className='flex h-[52px] items-center px-2 text-ui-xs text-dim'>{line.sampleId ? 'Decoding…' : 'No voice: the caption shows for the line’s hold (Properties ▸ Line).'}</div>}
        </div>
        <RegionLane regions={regions} pxPerSec={pxPerSec} height={24} limits={{ min: 0, max: length, minLength: 0.1 }}
          onChange={(id, r, final) => segs(line.segments.map((s, i) => (String(i) === id ? { ...s, start: r.start, end: r.end } : s)), 'Retime caption', final ? undefined : `seg:${line.id}:${id}`)}
          onCreate={r => segs([...line.segments, { start: r.start, end: r.end, text: captionAt(line, r.start) || '…' }].sort((a, b) => a.start - b.start), 'Add caption part')}
          onRename={(id, text) => segs(line.segments.map((s, i) => (String(i) === id ? { ...s, text } : s)), 'Caption text')}
          regionTitle={r => `${r.start.toFixed(2)}–${r.end.toFixed(2)} s: ${r.label}`} />
        <div ref={headRef} className='pointer-events-none absolute top-0 bottom-0 left-0 w-px bg-highlight' style={{ display: 'none' }} />
      </div>
      {/* The caption as the game shows it. */}
      <div className='flex justify-center px-2 pb-2'>
        <div className='rounded bg-black/60 px-3 py-1 text-ui text-white'>
          {caption || <><span style={{ color: sp?.color }} className='font-bold'>{sp ? `${sp.name}: ` : ''}</span>{captionAt(line, 0) || <span className='text-dim'>(no caption)</span>}</>}
        </div>
      </div>
    </div>
  )
}
