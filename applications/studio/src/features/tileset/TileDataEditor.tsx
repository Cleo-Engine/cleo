import { useEffect, useState } from 'react'
import { Button, Hint, Select, Toggle, cn, controlClass, labelClass } from '@cleo/app-kit/ui'
import type { TilesetAsset } from '../../utils/tilesets'
import {
  addTileTag, asPropKind, freshPropKey, propKind, propsOf, removeTileProp, removeTileTag, renameTileProp, setTileProp,
  tagsOf, type TilePropKind, type TilePropValue,
} from '../../utils/tileData'
import { useTileset } from './TilesetContext'

// The Data part of the Selected tiles card: tags and properties a script reads off a placed tile
// (`tilemap.tileAt(...)`). Every edit applies to each selected tile, so tiles that differ keep what else they have.

/** A text box that commits on Enter or leaving it, and goes back on Escape: one undo step per change. */
function DraftInput({ value, onCommit, placeholder, className, numeric, title }: {
  value: string; onCommit: (v: string) => void; placeholder?: string; className?: string; numeric?: boolean; title?: string
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => { if (draft !== value) onCommit(draft) }
  return (
    <input type='text' inputMode={numeric ? 'decimal' : undefined} value={draft} placeholder={placeholder} title={title}
      className={cn(controlClass, 'w-full min-w-0', numeric && 'tabular-nums', className)}
      onChange={(e) => setDraft(e.target.value)} onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); (e.target as HTMLInputElement).blur() }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(value); (e.target as HTMLInputElement).blur() }
        e.stopPropagation()
      }} />
  )
}

const KINDS: { value: TilePropKind; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'flag', label: 'Yes / no' },
]

export default function TileDataEditor({ asset, tiles }: { asset: TilesetAsset; tiles: readonly number[] }) {
  const { edit } = useTileset()
  const tags = tagsOf(asset.tiles, tiles)
  const props = propsOf(asset.tiles, tiles)
  const [tagDraft, setTagDraft] = useState('')
  const some = (count: number) => tiles.length > 1 && count < tiles.length

  const writeProp = (key: string, value: TilePropValue) => edit(prev => setTileProp(prev, tiles, key, value), 'Tile property')

  return (
    <div className='space-y-2'>
      <div className='space-y-1'>
        <span className={labelClass}>Tags</span>
        <div className='flex flex-wrap items-center gap-1'>
          {tags.map(({ tag, count }) => (
            <span key={tag}
              className={cn('inline-flex items-center gap-0.5 rounded border border-border bg-surface-sunken pl-1.5 text-ui-sm', some(count) && 'opacity-60')}
              title={some(count) ? `${count} of the ${tiles.length} selected tiles have this tag` : undefined}>
              {tag}
              <button className='px-1 text-muted hover:text-danger-fg' title='Remove this tag from the selected tiles'
                onClick={() => edit(prev => removeTileTag(prev, tiles, tag), 'Tile tag')}>×</button>
            </span>
          ))}
          <input type='text' value={tagDraft} placeholder={tags.length ? 'Add…' : 'Add a tag…'}
            className={cn(controlClass, 'w-24 min-w-0 flex-1')}
            title='Type a tag and press Enter to add it to every selected tile'
            onChange={(e) => setTagDraft(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation()
              if (e.key !== 'Enter' || !tagDraft.trim()) return
              e.preventDefault()
              const tag = tagDraft
              edit(prev => addTileTag(prev, tiles, tag), 'Tile tag')
              setTagDraft('')
            }} />
        </div>
      </div>

      <div className='space-y-1'>
        <div className='flex items-center justify-between'>
          <span className={labelClass}>Properties</span>
          <Button size='sm' variant='ghost' className='px-1.5 py-0 text-ui-sm' title='Add a property to the selected tiles'
            onClick={() => writeProp(freshPropKey(asset.tiles, tiles), '')}>+ Property</Button>
        </div>
        {props.length === 0 && <Hint>None yet. A property is a value a script reads off a placed tile, such as a hazard’s damage.</Hint>}
        {props.map(row => {
          const kind = propKind(row.value)
          return (
            <div key={row.key} className={cn('flex items-center gap-1', some(row.count) && 'opacity-70')}
              title={some(row.count) ? `${row.count} of the ${tiles.length} selected tiles have this property` : undefined}>
              <DraftInput className='w-[34%] shrink-0' value={row.key} title='Name'
                onCommit={(to) => edit(prev => renameTileProp(prev, tiles, row.key, to), 'Tile property')} />
              <Select className='w-[26%] shrink-0' value={kind}
                onChange={(e) => writeProp(row.key, asPropKind(row.value, e.target.value as TilePropKind))}>
                {KINDS.map(k => <option key={k.value} value={k.value}>{k.label}</option>)}
              </Select>
              <div className='flex-1 min-w-0 flex items-center'>
                {kind === 'flag'
                  ? <Toggle checked={row.value === true} onChange={(c) => writeProp(row.key, c)} />
                  : <DraftInput value={String(row.value)} numeric={kind === 'number'}
                      onCommit={(v) => writeProp(row.key, asPropKind(v, kind))} />}
                {row.mixed && <span className='ml-1 shrink-0 px-1 rounded bg-border-subtle text-ui-2xs text-muted' title='The selected tiles differ here; the field shows the first one'>mixed</span>}
              </div>
              <Button variant='remove' size='icon' className='h-6 w-6 p-0 shrink-0' title='Remove this property from the selected tiles'
                onClick={() => edit(prev => removeTileProp(prev, tiles, row.key), 'Tile property')}>✕</Button>
            </div>
          )
        })}
      </div>
    </div>
  )
}
