import { useMemo, useState } from 'react'
import { clipLength } from 'cleo'
import {
  Button, ComboSelect, DocScope, PauseIcon, PlayIcon, RestartIcon, SegmentedControl, TextInput, cn,
  JOINED_GROUP_CLASS, JOINED_DIVIDER_CLASS,
} from '@cleo/app-kit/ui'
import { useCleoEngine } from '../EngineContext'
import TileGrid, { MAX_TILE_ZOOM, MIN_TILE_ZOOM, type TileSelectMods } from '../tileset/TileGrid'
import { HideEmptyIcon } from '../tileset/tilesetIcons'
import { setHideEmpty, useEmptyTiles, useHideEmpty } from '../tileset/emptyTiles'
import { ToolbarIconButton, ToolbarDivider } from '../../components/ToolGrid'
import { DuplicateIcon } from '../sceneInspector/menuIcons'
import { DeleteIcon } from '../topbarIcons'
import { frameBadges } from '../../utils/tilesets'
import {
  addClip, duplicateClip, insertFrames, moveClip, patchClip, patchFrames, removeClip,
} from '../../utils/spriteClipEdits'
import { useSpriteAnim, type SpriteAnimView } from './SpriteAnimContext'
import SpritePreviewCanvas from './SpritePreviewCanvas'
import SpriteClipTimeline from './SpriteClipTimeline'
import SpriteStateGraph from './SpriteStateGraph'
import {
  AddClipIcon, AddFramesIcon, DefaultClipIcon, HitboxIcon, OnionIcon, PivotPickIcon, ReplaceFramesIcon,
} from './spriteAnimIcons'

// The sprite animation tab, in the viewport's place. Clips: the clip list, the preview playing the clip, the tileset to
// pick frames from, and the selected clip's frames along time under them. States: the machine's graph beside the
// preview, which plays the machine as a sprite would (its parameters set from Properties). Settings of the selected
// clip, frame, state or transition are in Properties.

/** `selection` after a gesture that picked `indices`, by its modifiers (as on the tileset tab). */
function mergeSelection(selection: number[], indices: number[], mods: TileSelectMods): number[] {
  if (mods.toggle) {
    const set = new Set(selection)
    const allIn = indices.every(i => set.has(i))
    for (const i of indices) { if (allIn) set.delete(i); else set.add(i) }
    return [...selection.filter(i => set.has(i)), ...indices.filter(i => set.has(i) && !selection.includes(i))]
  }
  if (mods.additive) return [...selection, ...indices.filter(i => !selection.includes(i))]
  return indices
}

export default function SpriteAnimTabView() {
  const { editorMode, tilesets } = useCleoEngine()
  const { asset, tileset, update, dirty, save, view, setView, clip: clipName, frames: selectedFrames, selectFrames, preview } = useSpriteAnim()
  const [onion, setOnion] = useState(false)
  const [hitboxes, setHitboxes] = useState(true)
  const [pickingPivot, setPickingPivot] = useState(false)
  const tilesetChoices = useMemo(() => tilesets.map(t => ({ value: t.id, label: t.name })), [tilesets])
  if (editorMode !== 'spriteAnim' || !asset) return null
  const clip = asset.set.clips.find(c => c.name === clipName) ?? null

  const pickPivot = pickingPivot && clip
    ? (pivot: [number, number]) => {
      // The selected frames' own pivot, else the clip's.
      if (selectedFrames.length) update(a => patchFrames(a, clip.name, selectedFrames, { pivot }), 'Frame pivot')
      else update(a => patchClip(a, clip.name, { pivot }), 'Clip pivot')
    }
    : null

  return (
    <DocScope page='studio/sprite-animation'>
      <div className='absolute inset-0 flex flex-col bg-surface-sunken text-fg'>
        <div className='h-[30px] shrink-0 flex items-center gap-2 px-2 border-b border-border bg-surface-raised'>
          <TextInput className='w-44' value={asset.name} title='The sprite animation’s name'
            onChange={name => update(a => ({ ...a, name, set: { ...a.set, name } }), 'Rename sprite animation', 'name')} />
          <div className='w-44'>
            <ComboSelect value={asset.tilesetId ?? ''} choices={tilesetChoices} noun='tileset' allowCustom={false}
              title='The tileset its frames are tiles of. A sprite linking this animation shows that tileset.'
              onChange={id => update(a => ({ ...a, tilesetId: id || null }), 'Sprite animation tileset')} />
          </div>
          <SegmentedControl<SpriteAnimView> size='sm' joined
            options={[
              { value: 'clips', label: 'Clips', doc: 'studio/sprite-animation#the-sprite-animation-tab::Clips' },
              { value: 'states', label: 'States', doc: 'studio/sprite-animation#the-sprite-animation-tab::States' },
            ]}
            value={view} onChange={setView} />
          <div className={JOINED_GROUP_CLASS}>
            <button type='button' className='px-2 py-1 text-dim hover:text-fg' title={preview.playing ? 'Pause the preview' : 'Play the preview'}
              onClick={() => preview.setPlaying(!preview.playing)}>
              <span className='block h-3.5 w-3.5'>{preview.playing ? <PauseIcon /> : <PlayIcon />}</span>
            </button>
            <button type='button' className={cn(JOINED_DIVIDER_CLASS, 'px-2 py-1 text-dim hover:text-fg')}
              title={view === 'states' ? 'Start the machine over from its entry state' : 'Play the clip from its first frame'}
              onClick={preview.restart}><span className='block h-3.5 w-3.5'><RestartIcon /></span></button>
          </div>
          <ToolbarDivider />
          <ToolbarIconButton active={onion} title='Onion skin: the frames either side, faint behind the one on screen' onClick={() => setOnion(!onion)}><OnionIcon /></ToolbarIconButton>
          <ToolbarIconButton active={hitboxes} title='Show the frame’s hitboxes' onClick={() => setHitboxes(!hitboxes)}><HitboxIcon /></ToolbarIconButton>
          {view === 'clips' && (
            <ToolbarIconButton active={pickingPivot} disabled={!clip}
              title={selectedFrames.length ? 'Pick the selected frames’ pivot: click where the sprite stands' : 'Pick the clip’s pivot: click where the sprite stands'}
              onClick={() => setPickingPivot(!pickingPivot)}><PivotPickIcon /></ToolbarIconButton>
          )}
          <div className='ml-auto flex items-center gap-1'>
            <Button size='sm' onClick={save} disabled={!dirty} title='Save it (Ctrl+S) and update every sprite that plays it'>Save</Button>
          </div>
        </div>

        {view === 'clips' ? (
          <>
            <div className='flex-1 min-h-0 flex'>
              <ClipList />
              <SpritePreviewCanvas className='flex-1 min-w-0' onion={onion} showHitboxes={hitboxes} pickPivot={pickPivot} />
              <TilePicker />
            </div>
            <div className='h-[128px] shrink-0 border-t border-border bg-surface'>
              <SpriteClipTimeline />
            </div>
          </>
        ) : (
          <div className='flex-1 min-h-0 flex'>
            <div className='flex-1 min-w-0 relative'><SpriteStateGraph /></div>
            <SpritePreviewCanvas className='w-[32%] min-w-[180px] border-l border-border' onion={onion} showHitboxes={hitboxes} />
          </div>
        )}

        <div className='h-[22px] shrink-0 flex items-center gap-3 px-2 text-ui-sm text-muted border-t border-border'>
          {!tileset ? <span>Pick the tileset the frames come from.</span>
            : clip ? (
              <span className='truncate tabular-nums'>
                {clip.name}: {clip.frames.length} frame{clip.frames.length === 1 ? '' : 's'} · {clipLength(clip).toFixed(2)} s at {clip.fps} fps · {clip.loop === 'once' ? 'once' : clip.loop === 'pingpong' ? 'back and forth' : 'loops'}
                {selectedFrames.length > 0 && ` · ${selectedFrames.length} selected`}
              </span>
            ) : null}
          {pickingPivot && <span className='ml-auto text-warning'>Click the preview where the sprite stands.</span>}
        </div>
      </div>
    </DocScope>
  )
}

/** The clips, in order: click to edit one, drag to reorder; new, duplicate and delete above. */
function ClipList() {
  const { asset, update, clip: current, selectClip, selectFrames, renameClipTo } = useSpriteAnim()
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  if (!asset) return null
  const clips = asset.set.clips

  const add = () => {
    let made = ''
    update(a => {
      const next = addClip(a, 'clip', [], a.set.clips.find(c => c.name === current)?.fps ?? 8)
      made = next.set.clips[next.set.clips.length - 1].name
      return next
    }, 'Add clip')
    if (made) { selectClip(made); selectFrames([]) }
  }

  return (
    <div className='w-48 shrink-0 flex flex-col border-r border-border bg-surface'>
      <div className='h-7 shrink-0 flex items-center gap-0.5 px-1 border-b border-border'>
        <span className='text-ui-sm text-muted flex-1 pl-1'>Clips</span>
        <ToolbarIconButton active={false} title='Add a clip' onClick={add}><AddClipIcon /></ToolbarIconButton>
        <ToolbarIconButton active={false} disabled={!current} title='Duplicate the clip'
          onClick={() => {
            if (!current) return
            let made = ''
            update(a => { const next = duplicateClip(a, current); made = next.set.clips[next.set.clips.findIndex(c => c.name === current) + 1]?.name ?? ''; return next }, 'Duplicate clip')
            if (made) selectClip(made)
          }}><DuplicateIcon /></ToolbarIconButton>
        <ToolbarIconButton active={false} disabled={!current || clips.length < 2} title={clips.length < 2 ? 'A set keeps at least one clip' : 'Delete the clip (states playing it play the default clip)'}
          onClick={() => current && update(a => removeClip(a, current), 'Delete clip')}><DeleteIcon /></ToolbarIconButton>
      </div>
      <div className='flex-1 min-h-0 overflow-y-auto py-0.5'>
        {clips.map((c, i) => (
          <div key={c.name}
            className={cn('group mx-0.5 flex items-center gap-1 rounded px-1.5 py-1 text-ui-sm cursor-pointer select-none',
              c.name === current ? 'bg-primary/25 text-fg' : 'text-muted hover:bg-control-hover hover:text-fg',
              dragging && dragging !== c.name && 'hover:ring-1 hover:ring-highlight')}
            draggable={renaming !== c.name}
            onDragStart={e => { setDragging(c.name); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.name) }}
            onDragEnd={() => setDragging(null)}
            onDragOver={e => { if (dragging) e.preventDefault() }}
            onDrop={e => { e.preventDefault(); if (dragging && dragging !== c.name) update(a => moveClip(a, dragging, i), 'Reorder clips'); setDragging(null) }}
            onClick={() => { if (c.name !== current) { selectClip(c.name); selectFrames([]) } }}
            onDoubleClick={() => setRenaming(c.name)}
            title={`${c.frames.length} frames · ${clipLength(c).toFixed(2)} s · double-click to rename, drag to reorder`}>
            {renaming === c.name ? (
              <input autoFocus defaultValue={c.name} className='min-w-0 flex-1 rounded border border-border bg-control px-1 text-ui-sm'
                onClick={e => e.stopPropagation()}
                onBlur={e => { renameClipTo(c.name, e.target.value); setRenaming(null) }}
                onKeyDown={e => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                  else if (e.key === 'Escape') setRenaming(null)
                  e.stopPropagation()
                }} />
            ) : <span className='min-w-0 flex-1 truncate'>{c.name}</span>}
            {asset.set.defaultClip === c.name && <span className='h-3 w-3 shrink-0 text-success' title='The default clip: what plays when nothing picks another'><DefaultClipIcon /></span>}
            <span className='shrink-0 text-ui-2xs tabular-nums text-dim'>{c.frames.length}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

/** The tileset, to pick frames from: the clip's frames are numbered on their tiles. */
function TilePicker() {
  const { asset, tileset, update, clip: clipName, frames: selectedFrames, selectFrames } = useSpriteAnim()
  const [picked, setPicked] = useState<number[]>([])
  const [zoom, setZoom] = useState(2)
  // Each tile about 64 px across when a tileset comes in: a character's large frames shrink, small tiles grow.
  const [fittedFor, setFittedFor] = useState<string | null>(null)
  if (tileset && fittedFor !== tileset.id) {
    setFittedFor(tileset.id)
    setZoom(Math.min(4, Math.max(MIN_TILE_ZOOM, 64 / Math.max(1, tileset.tileWidth, tileset.tileHeight))))
    setPicked([])
  }
  const hideEmpty = useHideEmpty()
  const empty = useEmptyTiles(tileset, hideEmpty)
  const clip = asset?.set.clips.find(c => c.name === clipName) ?? null
  const badges = useMemo(() => frameBadges(clip?.frames.map(f => f.tile) ?? []), [clip])
  if (!asset) return null

  const add = () => {
    if (!clip || picked.length === 0) return
    // After the last selected frame, else at the end; the new frames become the selection.
    const at = selectedFrames.length ? Math.max(...selectedFrames) + 1 : clip.frames.length
    update(a => insertFrames(a, clip.name, picked, at), picked.length > 1 ? 'Add frames' : 'Add frame')
    selectFrames(picked.map((_, k) => at + k))
  }
  const replace = () => {
    if (!clip || picked.length === 0 || selectedFrames.length === 0) return
    // One picked tile for every selected frame (the last one repeats when there are fewer).
    const order = [...selectedFrames].sort((a, b) => a - b)
    update(a => order.reduce((next, frame, k) => patchFrames(next, clip.name, [frame], { tile: picked[Math.min(k, picked.length - 1)] }), a), 'Change frame tiles')
  }

  return (
    <div className='w-[36%] min-w-[220px] shrink-0 flex flex-col border-l border-border bg-surface'>
      <div className='h-7 shrink-0 flex items-center gap-0.5 px-1 border-b border-border'>
        <ToolbarIconButton active={false} disabled={!clip || !picked.length}
          title={selectedFrames.length ? 'Add the picked tiles as frames after the selected ones (or double-click a tile)' : 'Add the picked tiles as frames at the end (or double-click a tile)'}
          onClick={add}><AddFramesIcon /></ToolbarIconButton>
        <ToolbarIconButton active={false} disabled={!clip || !picked.length || !selectedFrames.length}
          title='Show the picked tiles on the selected frames instead, keeping their timing and events'
          onClick={replace}><ReplaceFramesIcon /></ToolbarIconButton>
        <ToolbarIconButton active={hideEmpty} title={hideEmpty ? 'Show the empty tiles' : 'Hide the empty tiles: those with no visible pixel'}
          onClick={() => setHideEmpty(!hideEmpty)}><HideEmptyIcon /></ToolbarIconButton>
        <span className='ml-auto text-ui-xs text-dim truncate'>{picked.length ? `${picked.length} picked` : 'Pick tiles: drag for a row'}</span>
        <Button size='sm' variant='ghost' onClick={() => setZoom(z => Math.max(MIN_TILE_ZOOM, z / 1.5))} title='Zoom out'>-</Button>
        <Button size='sm' variant='ghost' onClick={() => setZoom(z => Math.min(MAX_TILE_ZOOM, z * 1.5))} title='Zoom in'>+</Button>
      </div>
      {tileset ? (
        <div className='flex-1 min-h-0 flex' onDoubleClick={() => add()}>
          <TileGrid className='flex-1 p-2' asset={tileset} selection={picked} rectSelect
            onSelect={(indices, _rect, mods) => setPicked(prev => mergeSelection(prev, indices, mods))}
            badges={badges} hidden={empty} zoom={zoom} onZoomChange={setZoom} cursor='copy' />
        </div>
      ) : (
        <div className='flex-1 flex items-center justify-center p-4 text-center text-ui-sm text-dim'>
          Pick the tileset in the bar above: its tiles are the frames.
        </div>
      )}
    </div>
  )
}
