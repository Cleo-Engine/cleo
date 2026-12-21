import { useEffect, useMemo, useState } from 'react'
import type { MusicNode } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ComboSelect, DocScope, PlayIcon, StopIcon, JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS, cn, ICON_CATEGORY_TEXT } from '@cleo/app-kit/ui'

const PencilGlyph = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' className='h-3.5 w-3.5'>
    <path d='M4 20h4L19 9l-4-4L4 16z' /><path d='M13.5 6.5l4 4' />
  </svg>
)
import { useCleoEngine } from '../../EngineContext'
import { useEventBus } from '../../EventBusContext'
import { useAssetDrop } from '../../../utils/useAssetDrop'
import { MUSIC_DRAG_MIME } from '../../../utils/musicAssets'
import { MusicIcon } from '../sectionIcons'
import DeclaredSections, { useNodeTick } from '../../properties/DeclaredSections'

// The Music node inspector: the music it plays (a `.music` asset, copied onto the node and kept in step when the asset is
// saved), a transport to hear it from any section, and how it plays (declared rows, documented in music.md). While the
// application plays, the header shows the section and bar heard.

export default function MusicNodeEditor(props: { node: MusicNode }) {
  const { musicAssets, linkMusicAssetToNode, enterMusicEditor, isPlayMode } = useCleoEngine()
  const eventEmitter = useEventBus()
  useNodeTick(props.node)
  const node = props.node
  const [, force] = useState(0)
  const choices = useMemo(() => musicAssets.map(m => ({ value: m.id, label: m.name })), [musicAssets])
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node }); force(v => v + 1) }
  const link = (id: string) => { linkMusicAssetToNode(node, id || null); changed() }
  const { dragOver, dropProps } = useAssetDrop(MUSIC_DRAG_MIME, link, { dropEffect: 'link', stopPropagation: true })

  // The node's clock, driven here while it is heard outside Play (Studio's scene runs no audio pass), and the header's
  // readout of where it is.
  const [where, setWhere] = useState('')
  useEffect(() => {
    const id = window.setInterval(() => {
      // A node whose scene is gone (the play scene a Stop dropped, still shown here) is stepped no more.
      if (!isPlayMode && node.isPlaying && node.scene) node.frame(false)
      setWhere(node.isPlaying && node.section ? `${node.section} · ${node.bar}.${node.beat}` : '')
    }, 50)
    return () => window.clearInterval(id)
  }, [isPlayMode, node])
  useEffect(() => () => { if (!isPlayMode) node.stop(0.1) }, [isPlayMode, node])

  const play = (section?: string) => { if (isPlayMode) node.play(section); else node.audition(section); force(v => v + 1) }

  return (
    <DocScope page='studio/music' section='the-music-node'>
      <Collapsable title='Music' doc='studio/music#the-music-node' icon={<MusicIcon />} iconClassName={ICON_CATEGORY_TEXT.audio} persistKey='musicNodeEditor'
        right={where ? <span className='text-ui-xs tabular-nums text-highlight' title='The section and bar heard now'>{where}</span> : undefined}>
        <div className='w-full p-2 flex flex-col gap-2'>
          <div className={cn('flex items-center gap-1 rounded', dragOver && 'ring-1 ring-highlight')} {...dropProps}>
            <div className='min-w-0 flex-1'>
              <ComboSelect value={node.musicId ?? ''} choices={choices} noun='music' allowCustom={false} onChange={link}
                title='The music it plays: a .music asset, copied onto the node (drop one from the Assets panel)' />
            </div>
            <button type='button' className='p-1 text-dim hover:text-fg' title={node.musicId ? 'Open the music' : 'Make new music for it'}
              onClick={() => {
                if (node.musicId) { enterMusicEditor(node.musicId); return }
                const made = enterMusicEditor(undefined, undefined, `${node.name} Music`)
                if (made) { linkMusicAssetToNode(node, made.id); changed() }
              }}>
              <PencilGlyph />
            </button>
          </div>
          <div className='flex flex-wrap items-center gap-1'>
            <div className={JOINED_GROUP_CLASS}>
              <button type='button' className='px-2 py-1 text-dim hover:text-fg' title='Play from the music’s start' onClick={() => play()}>
                <span className='block h-3.5 w-3.5'><PlayIcon /></span>
              </button>
              <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')} title='Stop, fading out'
                onClick={() => { node.stop(0.4); force(v => v + 1) }}>
                <span className='block h-3.5 w-3.5'><StopIcon /></span>
              </button>
            </div>
            {node.music.sections.map(s => (
              <button key={s.id} type='button' className='rounded border border-border px-1.5 py-0.5 text-ui-xs text-dim hover:text-fg'
                title={`Move to ${s.name} as the music's rules say (or play from it)`}
                onClick={() => (node.isPlaying ? node.goTo(s.id) : play(s.id))}>{s.name}</button>
            ))}
          </div>
          <DeclaredSections node={node} onChange={changed} />
        </div>
      </Collapsable>
    </DocScope>
  )
}
