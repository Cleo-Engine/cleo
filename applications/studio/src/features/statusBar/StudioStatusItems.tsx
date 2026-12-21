import { useEffect, useState, useSyncExternalStore } from 'react'
import { Button } from '@cleo/app-kit/ui/Button'
import { cn } from '@cleo/app-kit/ui/cn'
import { CheckCircleIcon, ErrorIcon, PauseIcon, PlayIcon } from '@cleo/app-kit/ui/icons'
import { Popover } from '@cleo/app-kit/ui/Popover'
import { STATUS_BUTTON_CLASS, StatusItem, StatusSpinner } from '@cleo/app-kit/ui/StatusBar'
import { hintClass, sectionTitleClass } from '@cleo/app-kit/ui/typography'
import { useEngineHost } from '@cleo/app-kit/engine/EngineHost'
import { useDocument } from '../DocumentContext'
import { usePlayback } from '../PlaybackContext'
import { useSelection } from '../SelectionContext'
import { useCleoEngine } from '../EngineContext'
import { useWindowPlay } from '../playWindow/windowPlay'
import { scriptDebugger, useScriptDebugger } from '../scriptDebugger/debugSession'
import { panelSelection, subscribePanelSelection } from '../sceneInspector/panelSelection'
import { playLabel, saveLabel, selectionLabel, type PlayPhase, type StatusTone } from './statusLabels'

// Studio's own items in the bottom bar (StudioStatusBar): the save, the application running, the selection. Each says
// nothing when it has nothing to say. Their wording is statusLabels.ts.

const TONE_TEXT: Record<StatusTone, string> = {
  normal: '',
  busy: 'text-fg',
  good: 'text-success-fg',
  bad: 'text-danger-fg',
  paused: 'text-warning',
}

/** A small round mark: unsaved edits. */
const Dot = ({ className }: { className?: string }) => <span className={cn('w-1.5 h-1.5 rounded-full', className)} />

// --- Save ----------------------------------------------------------------------------------------------

/** The save under way or just over, else the unsaved tabs: a click lists them, to go to one or save them all. */
export function SaveStatus() {
  const { savingState, dirtyTabs, tabs, setActiveTab, saveAll } = useDocument()
  const unsaved = tabs.filter(t => dirtyTabs[t.id])
  const label = saveLabel(savingState, unsaved.map(t => t.title))
  if (!label) return null
  const icon = label.tone === 'busy' ? <StatusSpinner />
    : label.tone === 'bad' ? <ErrorIcon />
    : label.tone === 'good' ? <CheckCircleIcon />
    : <Dot className='bg-warning' />
  if (!unsaved.length || label.tone === 'busy') {
    return <StatusItem icon={icon} title={label.title} className={TONE_TEXT[label.tone]}>{label.text}</StatusItem>
  }
  return (
    <Popover side='above' align='right' title={label.title} rootClassName='h-full' className='w-[260px] p-0'
      triggerClassName={cn(STATUS_BUTTON_CLASS, TONE_TEXT[label.tone])}
      trigger={<><span className='w-3 h-3 shrink-0 flex items-center justify-center'>{icon}</span>{label.text}</>}>
      {close => (
        <div className='text-fg'>
          <div className={cn(sectionTitleClass, 'px-2 py-1.5 border-b border-border')}>Unsaved</div>
          <div className='max-h-[240px] overflow-y-auto py-1'>
            {unsaved.map(t => (
              <button key={t.id} type='button' title={`Go to ${t.title}`}
                className='w-full flex items-center gap-2 px-2 py-1 text-left text-ui hover:bg-control'
                onClick={() => { setActiveTab(t.id); close() }}>
                <Dot className='bg-warning shrink-0' /><span className='truncate'>{t.title}</span>
              </button>
            ))}
          </div>
          <div className='flex items-center justify-between gap-2 px-2 py-1.5 border-t border-border'>
            <span className={hintClass}>Ctrl+Shift+S</span>
            <Button size='sm' variant='primary' onClick={() => { void saveAll(); close() }}>Save all</Button>
          </div>
        </div>
      )}
    </Popover>
  )
}

// --- Play ----------------------------------------------------------------------------------------------

/** The application Studio runs: Playing, Simulating or Paused in the viewport (with its time scale), or in its own window. */
export function PlayStatus() {
  const { isPlayMode, isSimulating } = usePlayback()
  const { instance, eventEmitter } = useEngineHost()
  const windowSession = useWindowPlay()
  const debugSession = useScriptDebugger()
  const [phase, setPhase] = useState<PlayPhase>(isPlayMode ? (isSimulating ? 'simulating' : 'playing') : 'stopped')
  const [timeScale, setTimeScale] = useState(1)

  useEffect(() => {
    if (!eventEmitter) return
    const onState = (state: 'play' | 'simulate' | 'pause' | 'stop') => {
      setPhase(state === 'play' ? 'playing' : state === 'simulate' ? 'simulating' : state === 'pause' ? 'paused' : 'stopped')
    }
    eventEmitter.on('SET_PLAY_STATE', onState)
    return () => { eventEmitter.off('SET_PLAY_STATE', onState) }
  }, [eventEmitter])
  // A session that ended without the event (a project switch) is over all the same.
  useEffect(() => { if (!isPlayMode) setPhase('stopped') }, [isPlayMode])
  // The time scale is a field the application's scripts set: read four times a second, only while an application runs.
  useEffect(() => {
    if (phase === 'stopped' || !instance) { setTimeScale(1); return }
    const read = () => setTimeScale(instance.timeScale)
    read()
    const id = window.setInterval(read, 250)
    return () => window.clearInterval(id)
  }, [phase, instance])

  const stoppedInDebugger = windowSession.active && debugSession.phase === 'paused'
  const label = playLabel({
    phase, simulating: isSimulating, timeScale, stoppedInDebugger,
    window: windowSession.active || windowSession.status === 'failed' ? windowSession : null,
  })
  if (!label) return null
  const icon = label.tone === 'busy' ? <StatusSpinner />
    : label.tone === 'bad' ? <ErrorIcon />
    : label.tone === 'paused' ? <PauseIcon />
    : <PlayIcon />
  return (
    <StatusItem icon={icon} title={label.title} className={TONE_TEXT[label.tone]}
      onClick={stoppedInDebugger ? () => scriptDebugger().selectFrame(debugSession.selectedFrame) : undefined}>
      {label.text}
    </StatusItem>
  )
}

// --- Selection -----------------------------------------------------------------------------------------

const selectionStore = {
  subscribe: (cb: () => void) => subscribePanelSelection(() => cb()),
  getSnapshot: panelSelection,
}

/** The selected node, or how many are selected and which one the inspector shows. */
export function SelectionStatus() {
  const { selectedNode } = useSelection()
  const { editorScene } = useCleoEngine()
  const ids = useSyncExternalStore(selectionStore.subscribe, selectionStore.getSnapshot)
  // The primary first, then the rest of the set in the order they were picked.
  const ordered = selectedNode ? [selectedNode, ...ids.filter(id => id !== selectedNode)] : [...ids]
  const names = ordered.flatMap(id => {
    const node = editorScene?.getNodeById(id)
    return node ? [node.name || 'Unnamed'] : []
  })
  const label = selectionLabel(names)
  if (!label) return null
  return <StatusItem title={label.title}><span className='max-w-[240px] truncate'>{label.text}</span></StatusItem>
}
