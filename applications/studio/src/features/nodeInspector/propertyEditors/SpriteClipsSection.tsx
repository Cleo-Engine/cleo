import { useEffect, useMemo, useState } from 'react'
import { AnimatedSpriteNode, clipLength, isInlineTilesetId } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import { ComboSelect, Hint, LinkIcon, PropertyRow, PropertyTable, Select, Toggle, cn } from '@cleo/app-kit/ui'
import { FramesIcon } from '../sectionIcons'
import { useCleoEngine } from '../../EngineContext'
import { useEventBus } from '../../EventBusContext'
import { useAssetDrop } from '../../../utils/useAssetDrop'
import { SPRITE_ANIM_DRAG_MIME } from '../../../utils/spriteAnimAssets'
import { SaveTemplateIcon } from '../../sceneInspector/menuIcons'

// The Clips section of an animated sprite: the sprite animation it plays (a `.spriteanim` asset, copied onto the sprite
// with its tileset and kept in step when the asset is saved), what is playing, and a preview of any clip in the
// viewport (an editing scene runs, so the sprite plays it). A sprite whose clips are its own can save them to the
// library, and link the other sprites carrying the same clips to it.

const PencilGlyph = () => (
  <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round' className='h-3.5 w-3.5'>
    <path d='M4 20h4L19 9l-4-4L4 16z' /><path d='M13.5 6.5l4 4' />
  </svg>
)

/** The animated sprites of the open scene, but `node`, that play these very clips and link no asset. */
function samePlayers(node: AnimatedSpriteNode): AnimatedSpriteNode[] {
  const scene = node.scene
  if (!scene || !node.animationSet) return []
  const mine = JSON.stringify({ ...node.animationSet, id: '', name: '' })
  return (Array.from(scene.sprites) as unknown[]).filter((n): n is AnimatedSpriteNode =>
    n instanceof AnimatedSpriteNode && n !== node && !n.animationSetId && !!n.animationSet
    && JSON.stringify({ ...n.animationSet, id: '', name: '' }) === mine)
}

export default function SpriteClipsSection(props: { node: AnimatedSpriteNode }) {
  const n = props.node
  const { spriteAnimAssets, linkSpriteAnimAssetToNode, enterSpriteAnimEditor } = useCleoEngine()
  const eventEmitter = useEventBus()
  const [, tick] = useState(0)
  // What plays changes every frame; a slow poll keeps the readout honest without re-rendering per frame.
  useEffect(() => {
    const id = window.setInterval(() => tick(x => x + 1), 250)
    return () => window.clearInterval(id)
  }, [n])
  const choices = useMemo(() => spriteAnimAssets.map(a => ({ value: a.id, label: a.name })), [spriteAnimAssets])
  const changed = () => { eventEmitter.emit('SCENE_CHANGED', { kind: 'component', node: n }); eventEmitter.emit('TEXTURES_CHANGED'); tick(x => x + 1) }
  const link = (id: string) => { linkSpriteAnimAssetToNode(n, id || null); changed() }
  const { dragOver, dropProps } = useAssetDrop(SPRITE_ANIM_DRAG_MIME, link, { dropEffect: 'link', stopPropagation: true })
  const set = n.animationSet
  const others = set ? samePlayers(n) : []

  /** Save the sprite's own clips as a library asset, and link this sprite to it. */
  const saveToLibrary = () => {
    if (!set) return
    const tilesetId = n.tileset && !isInlineTilesetId(n.tileset.id) ? n.tileset.id : null
    const made = enterSpriteAnimEditor(undefined, undefined, set.name || `${n.name} animation`, { tilesetId, set })
    if (!made) return
    // The sprites playing the same clips link it too: one asset for them all, as they were one set.
    for (const o of others) linkSpriteAnimAssetToNode(o, made.id)
    link(made.id)
  }

  return (
    <Collapsable title='Clips' icon={<FramesIcon />} persistKey='animatedSprite.clips' defaultOpen>
      <div className='w-full p-2 flex flex-col gap-2'>
        <div className={cn('flex items-center gap-1 rounded', dragOver && 'ring-1 ring-highlight')} {...dropProps}>
          <div className='min-w-0 flex-1'>
            <ComboSelect value={n.animationSetId ?? ''} choices={choices} noun='sprite animation' allowCustom={false} onChange={link}
              title='The sprite animation it plays: a .spriteanim asset, copied onto the sprite with its tileset (drop one from the Assets panel)' />
          </div>
          {!n.animationSetId && set && (
            <button type='button' className='p-1 text-dim hover:text-fg' title='Save these clips to the library as a sprite animation, and play that'
              onClick={saveToLibrary}><span className='block h-3.5 w-3.5'><SaveTemplateIcon /></span></button>
          )}
          <button type='button' className='p-1 text-dim hover:text-fg'
            title={n.animationSetId ? 'Open the sprite animation' : 'Make a new sprite animation for it'}
            onClick={() => {
              if (n.animationSetId) { enterSpriteAnimEditor(n.animationSetId); return }
              if (set) { saveToLibrary(); return }
              const tilesetId = n.tileset && !isInlineTilesetId(n.tileset.id) ? n.tileset.id : null
              const made = enterSpriteAnimEditor(undefined, undefined, `${n.name} animation`, { tilesetId })
              if (made) link(made.id)
            }}>
            <PencilGlyph />
          </button>
        </div>
        {n.animationSetId && others.length === 0 && !spriteAnimAssets.some(a => a.id === n.animationSetId) && (
          <Hint>Its sprite animation is gone from the library; it keeps playing the copy it has.</Hint>
        )}
        {others.length > 0 && (
          <div className='flex items-center gap-2 text-ui-sm text-muted'>
            <span className='flex-1'>
              {others.length} other sprite{others.length === 1 ? '' : 's'} here play{others.length === 1 ? 's' : ''} the same clips
              {n.animationSetId ? '.' : ': saving to the library links them too.'}
            </span>
            {n.animationSetId && (
              <button type='button' className='p-1 text-dim hover:text-fg' title='Link them to this sprite animation as well'
                onClick={() => { for (const o of others) linkSpriteAnimAssetToNode(o, n.animationSetId); changed() }}>
                <span className='block h-3.5 w-3.5'><LinkIcon /></span>
              </button>
            )}
          </div>
        )}
        {set && (
          <>
            <PropertyTable columns={['40%', '60%']}>
              <PropertyRow label='Playing' hint='The clip on screen, and the machine state that chose it.'>
                <span className='text-ui-sm tabular-nums'>{n.clip ?? '—'}{n.state ? ` (${n.state})` : ''} · frame {n.clipFrame + 1}</span>
              </PropertyRow>
              <PropertyRow label='Preview' hint='Play a clip in the viewport. The machine takes over again from its entry state.'>
                <Select value={n.clip ?? ''} onChange={(e) => n.play(e.target.value, true)}>
                  {set.clips.map(c => <option key={c.name} value={c.name}>{c.name}</option>)}
                </Select>
              </PropertyRow>
              {set.machine && (
                <PropertyRow label='Machine'>
                  <Toggle checked={n.state !== null} onChange={(c) => { if (c) n.resumeMachine(); else n.play(n.clip ?? set.defaultClip, true) }} />
                </PropertyRow>
              )}
            </PropertyTable>
            <div className='space-y-0.5'>
              {set.clips.map(c => (
                <div key={c.name} className='flex items-center justify-between text-ui-sm'>
                  <span>{c.name}</span>
                  <span className='text-muted tabular-nums'>{c.frames.length} frames · {clipLength(c).toFixed(2)} s · {c.loop}</span>
                </div>
              ))}
            </div>
            {set.machine && (
              <Hint>{set.machine.states.length} states, {set.machine.transitions.length} transitions; entry {set.machine.entry}.</Hint>
            )}
          </>
        )}
        {!set && <Hint>No clips: it plays its frame list below. Pick a sprite animation for clips and a state machine.</Hint>}
      </div>
    </Collapsable>
  )
}
