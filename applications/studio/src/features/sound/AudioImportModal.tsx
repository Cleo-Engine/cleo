import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Button, ComboSelect, DocScope, Modal, ModalFooter, ModalHeader, NumberInput, PlayIcon, SectionTitle, SegmentedControl, StopIcon,
  TextInput, Toggle, hintClass,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import { detectSlices, firstSoundAt } from './sliceDetect'
import {
  BATCH, describeAudioChoice, formatDuration, usePendingAudioImport, type AudioImportChoice, type AudioUse,
} from './audioImport'

// The window an audio file is asked about on its way in (sound/useAudioImport.ts), built as the model import's review
// is: what it is for (a sound effect, a UI sound, music or a dialogue line's voice), and what that use needs. Nothing
// is made until it is accepted; Cancel makes nothing. One file at a time, the choice kept for the rest if asked.

const USES: { value: AudioUse; label: string; title: string }[] = [
  { value: 'effect', label: 'Effect', title: 'A sound for a Sound node or a script to play: on the SFX bus' },
  { value: 'ui', label: 'UI', title: 'A sound for menus and buttons: on the UI bus, not placed in the world' },
  { value: 'music', label: 'Music', title: 'A stem of a music asset (new, or one the project has): on the Music bus' },
  { value: 'voice', label: 'Voice', title: 'The voice of a dialogue line (new dialogue, or one the project has): on the Voice bus' },
]

const stemOf = (name: string) => name.replace(/\.[^./\\]+$/, '') || name

export default function AudioImportModal() {
  const pending = usePendingAudioImport()
  const { musicAssets, dialogueAssets } = useCleoEngine()
  const [index, setIndex] = useState(0)
  const [choices, setChoices] = useState<AudioImportChoice[]>([])
  const [choice, setChoice] = useState<AudioImportChoice | null>(null)
  const [keepForRest, setKeepForRest] = useState(false)
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  const stop = () => { audio.current?.pause(); audio.current = null; setPlaying(false) }

  // A new request starts over at its first file.
  useEffect(() => {
    setIndex(0); setChoices([]); setKeepForRest(false)
    setChoice(pending ? pending.defaults(pending.items[0]) : null)
    return () => { audio.current?.pause(); audio.current = null }
  }, [pending])

  const item = pending?.items[index]
  const sliceCount = useMemo(() => (item?.peaks ? detectSlices(item.peaks.rms, item.peaks.rmsWindow).length : 0), [item])
  const firstSound = useMemo(() => (item?.peaks ? firstSoundAt(item.peaks.rms, item.peaks.rmsWindow) : 0), [item])
  if (!pending || !item || !choice) return null

  const rest = pending.items.length - index - 1
  const patch = (p: Partial<AudioImportChoice>) => setChoice(c => (c ? { ...c, ...p } : c))
  const cancel = () => { stop(); pending.resolve(null) }
  const accept = () => {
    stop()
    const done = [...choices, choice]
    // The rest the same way: stems of the same music, lines of the same dialogue, each its own sound.
    if (keepForRest && rest > 0) {
      for (const next of pending.items.slice(index + 1)) {
        const own = pending.defaults(next)
        done.push({
          ...choice,
          musicId: choice.use === 'music' && choice.musicId === '' ? BATCH : choice.musicId,
          dialogueId: choice.use === 'voice' && choice.dialogueId === '' ? BATCH : choice.dialogueId,
          slices: choice.slices && !!next.peaks,
          fitOffset: own.fitOffset,
          text: '',
        })
      }
    }
    if (done.length >= pending.items.length) { pending.resolve(done.slice(0, pending.items.length)); return }
    setChoices(done)
    setIndex(index + 1)
    setChoice(pending.defaults(pending.items[index + 1]))
  }
  const togglePlay = () => {
    if (playing) { stop(); return }
    const a = new Audio(item.url)
    a.onended = () => { if (audio.current === a) stop() }
    audio.current = a
    a.play().then(() => setPlaying(true), () => stop())
  }

  // New music or dialogue an earlier file of this import makes can be joined too: it exists only once they are made.
  const earlierNew = (use: AudioUse, of: (c: AudioImportChoice) => string) => choices.some(c => c.use === use && (of(c) === '' || of(c) === BATCH))
  const musicChoices = [
    { value: '', label: `New music "${stemOf(item.file.name)}"` },
    ...(earlierNew('music', c => c.musicId) ? [{ value: BATCH, label: 'The new music of an earlier file' }] : []),
    ...musicAssets.map(m => ({ value: m.id, label: m.name, group: 'In the project' })),
  ]
  const dialogueChoices = [
    { value: '', label: `New dialogue "${stemOf(item.file.name)}"` },
    ...(earlierNew('voice', c => c.dialogueId) ? [{ value: BATCH, label: 'The new dialogue of an earlier file' }] : []),
    ...dialogueAssets.map(d => ({ value: d.id, label: d.name, group: 'In the project' })),
  ]
  const dialogue = dialogueAssets.find(d => d.id === choice.dialogueId) ?? null
  const speakers = dialogue?.dialogue.speakers ?? []
  const decoded = !!item.peaks
  const facts = decoded
    ? `${formatDuration(item.duration)} · ${item.channels === 1 ? 'mono' : item.channels === 2 ? 'stereo' : `${item.channels} channels`} · ${(item.sampleRate / 1000).toFixed(item.sampleRate % 1000 ? 1 : 0)} kHz`
    : 'This browser cannot decode it: no length, slices or first sound to read. It may still play.'

  return (
    <DocScope page='studio/audio' section='importing-audio'>
      <Modal onClose={cancel} className='w-[420px]'>
        <ModalHeader title='Import audio' doc='studio/audio#importing-audio'
          aside={<span title={item.file.name}>{item.file.name}{pending.items.length > 1 ? ` (${index + 1} of ${pending.items.length})` : ''}</span>} />

        <div className='px-4 py-3 space-y-4 text-ui'>
          <div className='flex items-center gap-2'>
            <Button size='sm' onClick={togglePlay} title={playing ? 'Stop' : 'Listen to it'}>
              <span className='block h-3 w-3'>{playing ? <StopIcon /> : <PlayIcon />}</span>
            </Button>
            <span className={decoded ? 'text-muted tabular-nums' : 'text-ui-sm text-warning'}>{facts}</span>
          </div>

          <div>
            <SectionTitle title='Use' className='mb-1' />
            <SegmentedControl<AudioUse> size='sm' grow options={USES} value={choice.use} onChange={use => patch({ use })} />
          </div>

          {choice.use === 'effect' && (
            <div className='flex flex-col items-start gap-2'>
              <Toggle label='Loop' checked={choice.loop} onChange={loop => patch({ loop })}
                title='It plays round until stopped: an engine, a fire, a hum' />
              <Toggle label='Split into slices' checked={choice.slices && decoded} disabled={!decoded}
                onChange={slices => patch({ slices })}
                title={decoded ? `Each separate sound in it a slice, as the Sound tab's Detect makes them (${sliceCount} found): a set of footsteps or impacts recorded in one file` : 'It could not be decoded here'} />
            </div>
          )}

          {choice.use === 'music' && (
            <div className='space-y-2'>
              <SectionTitle title='Music' className='mb-1' />
              <ComboSelect value={choice.musicId} choices={musicChoices} noun='music' allowCustom={false}
                onChange={musicId => patch({ musicId })} title='The music it is a stem of: new music, or a stem added to music the project has' />
              {choice.musicId === '' && (<>
                <div className='flex items-center gap-2'>
                  <span className='text-muted'>Tempo</span>
                  <NumberInput min={20} max={400} step={1} value={choice.tempo} className='w-[70px]'
                    onChange={v => patch({ tempo: Math.min(400, Math.max(20, v)) })} />
                  <span className='text-muted'>bpm</span>
                  <span className='text-muted ml-3'>Beats per bar</span>
                  <NumberInput min={1} max={16} step={1} value={choice.beatsPerBar} className='w-[56px]'
                    onChange={v => patch({ beatsPerBar: Math.min(16, Math.max(1, Math.round(v))) })} />
                </div>
                <Toggle label='Bar 1 on the first sound' checked={choice.fitOffset && decoded} disabled={!decoded}
                  onChange={fitOffset => patch({ fitOffset })}
                  title={decoded ? `Its bars start where its first sound is heard (${firstSound.toFixed(3)} s in), not at the file's first sample` : 'It could not be decoded here'} />
                <p className={hintClass}>Tap tempo and the tempo changes are in the music's Clock card, once it is made.</p>
              </>)}
            </div>
          )}

          {choice.use === 'voice' && (
            <div className='space-y-2'>
              <SectionTitle title='Dialogue' className='mb-1' />
              <ComboSelect value={choice.dialogueId} choices={dialogueChoices} noun='dialogue' allowCustom={false}
                onChange={dialogueId => patch({ dialogueId, speaker: '' })} title='The dialogue its line is added to: new dialogue, or one the project has' />
              {speakers.length > 1 && (
                <div className='flex items-center gap-2'>
                  <span className='text-muted'>Speaker</span>
                  <div className='min-w-0 flex-1'>
                    <ComboSelect value={choice.speaker || speakers[0].id} choices={speakers.map(s => ({ value: s.id, label: s.name }))}
                      noun='speaker' allowCustom={false} onChange={speaker => patch({ speaker })} title='Who says the line' />
                  </div>
                </div>
              )}
              <SectionTitle title='Line' className='mb-1' />
              <TextInput value={choice.text} onChange={text => patch({ text })} placeholder='What it says: its caption'
                title="The line's text, shown as its caption while the voice plays (it can be written later)" />
            </div>
          )}

          <p className='text-ui-sm text-muted'>
            {describeAudioChoice(choice, {
              name: item.file.name, sliceCount,
              musicName: musicAssets.find(m => m.id === choice.musicId)?.name,
              dialogueName: dialogue?.name,
            })}
          </p>

          {rest > 0 && (
            <Toggle label={`The same for the other ${rest} file${rest === 1 ? '' : 's'}`} checked={keepForRest} onChange={setKeepForRest}
              title={choice.use === 'music' ? 'The rest become stems of the same music' : choice.use === 'voice' ? 'The rest become the next lines of the same dialogue' : 'The rest are imported the same way'} />
          )}
        </div>

        <ModalFooter>
          <Button onClick={cancel}>Cancel</Button>
          <Button variant='success' className='font-semibold' onClick={accept}>
            {rest > 0 && !keepForRest ? 'Accept, next' : 'Accept & Import'}
          </Button>
        </ModalFooter>
      </Modal>
    </DocScope>
  )
}
