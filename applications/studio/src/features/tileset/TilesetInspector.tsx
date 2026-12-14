import { useEffect, useMemo, useState } from 'react'
import { Logger, MAX_TILESET_OVERDRIVE } from 'cleo'
import type { WangKind } from 'cleo'
import Collapsable from '@cleo/app-kit/ui/Collapsable'
import {
  Button, ButtonWithConfirm, ColorInput, DiceIcon, Glyph, Hint, LinkIcon, PropertyRow, PropertyTable, RestartIcon,
  SegmentedControl, Select, Slider, TextInput, Toggle, VectorInput, cn, labelClass, valueClass,
} from '@cleo/app-kit/ui'
import { TextureSlotFrame, TextureSlotGrid } from '@cleo/app-kit/materials/TextureSlots'
import { vec3ToHex } from '../../utils/UtilFunctions'
import { awaitTextureImage } from '../../utils/textureReady'
import {
  TILESET_LIGHTING_MAPS, clearTileMeta, copyableTileMeta, leftoverPixels, moveFrame,
  pasteTileMeta, selectionFieldState, tileCount, tilesetTextureIds, TILE_COLLISION_PRESETS, tileCollisionPreset,
  tileCollisionPatch, tilePlaceLabel,
} from '../../utils/tilesets'
import type { TileMeta, TilesetAsset, TilesetLightingMap, TileCollisionPreset } from '../../utils/tilesets'
import { remapSummary, sameSlicing, sliceRemap, tileRects } from '../../utils/sliceRemap'
import { detectIslands } from '../../utils/spriteSheets'
import { changeTerrainKind, terrainColour } from '../../utils/terrainPeering'
import { TILE_SHAPE_PRESETS } from '../../utils/tileShapes'
import { useTileset } from './TilesetContext'
import { atlasTileSize, useAtlasTileSize } from './atlasGrid'
import TextureSlotPicker from '../texture/TextureSlotPicker'
import { TilePreview, TileThumb, useAtlasImage, useAtlasSrc } from './TileThumb'
import { atlasPixels } from './emptyTiles'
import TileShapeEditor from './TileShapeEditor'
import TileDataEditor from './TileDataEditor'
import { LightIcon, SkyboxIcon, SpriteIcon, SurfaceIcon, TilesetIcon } from '../nodeInspector/sectionIcons'
import { useEventBus } from '../EventBusContext'
import { makeTilesetNormalMap } from './makeNormalMap'

// The tileset tab's Properties panel: how the atlas is sliced, what the selected tiles mean (solid,
// animated, tinted, depth-anchored), the maps lit sprites shade with, and the variant and auto-tile sets
// built out of the tiles. What each field does is in docs/studio/tilemap-2d.md › Tilesets, which the
// labels' hover cards read.

/** Tile sizes offered as one-click presets. Atlases are overwhelmingly one of these. */
const TILE_SIZE_PRESETS = [8, 16, 24, 32, 48, 64]
/** The overdrive track's end. Higher values are legal (typed) but rarely useful: ~3-4 is a strong glow. */
const OVERDRIVE_TRACK_MAX = 8

const isWhite = (c: readonly number[] | undefined) => !c || (c[0] === 1 && c[1] === 1 && c[2] === 1)

/** A small "back to the default" button for a row whose value has been changed. */
function ResetButton({ onClick, title, hidden }: { onClick: () => void; title: string; hidden?: boolean }) {
  return (
    <Button variant='ghost' size='icon' className={cn('h-6 w-6 p-1 shrink-0', hidden && 'invisible')} title={title}
      onClick={onClick} disabled={hidden}>
      <RestartIcon />
    </Button>
  )
}

/** Shown beside a field when the selected tiles disagree on it: the field displays the first tile's value. */
function Mixed({ on }: { on: boolean }) {
  if (!on) return null
  return <span className='shrink-0 px-1 rounded bg-border-subtle text-ui-2xs text-muted' title='The selected tiles differ here; the field shows the first one'>mixed</span>
}

/** A scalar with a draggable handle: drag `unit` sideways to scrub, or click the box to type. */
function Scrub({ value, onChange, unit, step = 1, min, max, precision = 0, reset }: {
  value: number; onChange: (v: number) => void; unit: string; step?: number; min?: number; max?: number
  precision?: number; reset?: number
}) {
  return (
    <VectorInput value={[value]} labels={[unit]} axisColors={false} step={step} min={min} max={max}
      precision={precision} reset={reset === undefined ? undefined : [reset]}
      onChange={([v]) => onChange(precision === 0 ? Math.round(v) : Number(v.toFixed(precision)))} />
  )
}

// --- Atlas ---------------------------------------------------------------------------------------------

/** How a sheet is cut: a grid of equal tiles, or free regions (one per picture). */
const CUT_MODES: { value: 'grid' | 'regions'; label: string }[] = [
  { value: 'grid', label: 'Grid' },
  { value: 'regions', label: 'Regions' },
]

/** How far apart (px) two pictures may be and still be read as one when regions are detected. */
const DETECT_GAP_MAX = 16

function AtlasCard({ asset }: { asset: TilesetAsset }) {
  const { patch, importAtlas, saved, setRegions, setRegionEdit } = useTileset()
  const image = useAtlasImage(asset.textureId)
  const [gap, setGap] = useState(0)
  const regions = asset.regions?.length ? asset.regions : null
  // What saving does to the tiles' numbers: the maps, sprites and animations using the tileset follow it.
  const resliced = useMemo(() => {
    if (!saved || sameSlicing(saved, asset)) return null
    const s = remapSummary(sliceRemap(saved, asset))
    return s.moved > 0 || s.dropped > 0 ? s : null
  }, [saved, asset])

  /** Cut the sheet into the pictures on it; the grid's cells when it has none apart (an opaque image). */
  const detect = (label: string) => {
    const pixels = image ? atlasPixels(image) : null
    const found = pixels ? detectIslands(pixels, { gap }) : []
    setRegions(found.length ? found : tileRects({ ...asset, regions: undefined }), label, undefined, true)
  }
  // Square tiles are the common case, so the lock starts on for a tileset that has them.
  const [square, setSquare] = useState(asset.tileWidth === asset.tileHeight)
  useEffect(() => { setSquare(asset.tileWidth === asset.tileHeight) }, [asset.id])

  const assign = async (id: string | null) => {
    if (!id) return
    // The dimensions are STORED, not re-derived at load, so they must come from a DECODED image:
    // TextureManager registers an id immediately and decodes afterwards, and `naturalWidth` during that
    // window is 0, which would bake a 1x1 grid into the asset permanently.
    const image = await awaitTextureImage(id)
    if (!image) {
      Logger.warn(`"${id}" is not a usable image — it may still be loading, or may have failed to decode`, 'Studio')
      return
    }
    // A tileset's first atlas (one made empty with + Add) is cut by the grid read from its pixels, as an uploaded
    // one is (TilesetContext `importAtlas`); a replaced one keeps its cut.
    const tile = asset.textureId ? undefined : atlasTileSize(id, image.naturalWidth, image.naturalHeight)
    patch({ textureId: id, imageWidth: image.naturalWidth, imageHeight: image.naturalHeight, ...(tile ?? {}) })
  }

  const setTileSize = ([w, h]: number[]) => {
    const tw = Math.max(1, Math.round(w)), th = Math.max(1, Math.round(h))
    if (!square) { patch({ tileWidth: tw, tileHeight: th }); return }
    // Locked: whichever side moved drives both.
    const v = tw !== asset.tileWidth ? tw : th
    patch({ tileWidth: v, tileHeight: v })
  }

  const left = leftoverPixels(asset)
  const overdrive = asset.overdrive ?? 1
  // The grid read from the atlas's pixels: frames floating in their cells, tiles, non-square cells.
  const guess = useAtlasTileSize(asset.textureId, asset.imageWidth, asset.imageHeight)

  return (
    <Collapsable title='Atlas' icon={<SpriteIcon />} persistKey='tileset.atlas'>
      <div className='w-full p-2 space-y-2'>
        <div className='flex items-start gap-3'>
          <TextureSlotFrame label='Image' caption={asset.textureId ? `${asset.imageWidth} × ${asset.imageHeight} px` : undefined}>
            <TextureSlotPicker value={asset.textureId || null} clearable={false} fit='contain' pixelated
              accept='.png,.jpg,.jpeg,.bmp,.gif,.webp' onChange={(id) => void assign(id)}
              onUpload={(file) => importAtlas(file)} />
          </TextureSlotFrame>
          <div className='min-w-0 flex-1 pt-4 space-y-1'>
            <p className={cn(valueClass, 'truncate')} title={asset.textureId}>{asset.textureId || 'No atlas yet'}</p>
            <p className='text-ui-sm text-muted tabular-nums'>
              {regions ? `${regions.length} region${regions.length === 1 ? '' : 's'}` : `${asset.columns} × ${asset.rows} = ${tileCount(asset)} tiles`}
            </p>
            {!regions && asset.textureId && (left.right > 0 || left.bottom > 0) && (
              <p className='text-ui-xs text-warning'
                title='The slicing does not divide the image: check the tile size, margin and spacing against the dimmed strip on the atlas.'>
                {left.right} px unused right · {left.bottom} px bottom
              </p>
            )}
          </div>
        </div>

        {resliced && (
          <Hint>
            Saving renumbers the tiles: {resliced.moved} move{resliced.dropped > 0 && <>, {resliced.dropped} are gone</>}.
            The maps, sprites and animations using this tileset follow{resliced.dropped > 0 && '; cells showing a tile that is gone are cleared'}.
          </Hint>
        )}

        <PropertyTable columns={['32%', '68%']}>
          <PropertyRow label='Cut'>
            <SegmentedControl size='sm' grow options={CUT_MODES} value={regions ? 'regions' : 'grid'}
              onChange={(mode) => {
                if (mode === 'grid') { setRegionEdit(false); setRegions(undefined, 'Cut by grid', undefined, true) }
                else detect('Cut into regions')
              }} />
          </PropertyRow>
          {regions && (
            <PropertyRow label='Regions'>
              <div className='flex items-center gap-1'>
                <Scrub value={gap} unit='gap px' min={0} max={DETECT_GAP_MAX} reset={0}
                  onChange={(v) => setGap(Math.min(DETECT_GAP_MAX, Math.max(0, v)))} />
                <Button size='sm' className='px-1.5 py-0 text-ui-sm shrink-0' disabled={!image}
                  title='Find the pictures on the sheet again, replacing the regions: pictures closer than the gap are one (undo brings yours back)'
                  onClick={() => detect('Detect regions')}>Detect</Button>
              </div>
            </PropertyRow>
          )}
          {!regions && (<>
          <PropertyRow label='Tile size'>
            <div className='flex items-center gap-1'>
              <VectorInput value={[asset.tileWidth, asset.tileHeight]} labels={['W', 'H']} step={1} min={1}
                precision={0} reset={[guess.tileWidth, guess.tileHeight]} onChange={setTileSize} />
              <Button variant='ghost' size='icon' active={square} className='h-6 w-6 p-1 shrink-0'
                title={square ? 'Square tiles: width and height move together (click to unlock)' : 'Lock width and height together'}
                onClick={() => {
                  setSquare(s => !s)
                  if (!square && asset.tileWidth !== asset.tileHeight) patch({ tileHeight: asset.tileWidth })
                }}>
                <LinkIcon />
              </Button>
            </div>
            <div className='flex flex-wrap items-center gap-1 mt-1'>
              {TILE_SIZE_PRESETS.map(s => (
                <Button key={s} size='sm' className='px-1.5 py-0 text-ui-sm tabular-nums'
                  active={asset.tileWidth === s && asset.tileHeight === s}
                  onClick={() => { setSquare(true); patch({ tileWidth: s, tileHeight: s }) }}>{s}</Button>
              ))}
              <Button size='sm' variant='ghost' className='px-1.5 py-0 text-ui-sm' disabled={!asset.textureId}
                title={`Guess from the image: ${guess.tileWidth} × ${guess.tileHeight} px`}
                onClick={() => { setSquare(guess.tileWidth === guess.tileHeight); patch(guess) }}>Guess</Button>
            </div>
          </PropertyRow>
          <PropertyRow label='Margin'>
            <Scrub value={asset.margin} unit='px' min={0} reset={0} onChange={(v) => patch({ margin: Math.max(0, v) })} />
          </PropertyRow>
          <PropertyRow label='Spacing'>
            <Scrub value={asset.spacing} unit='px' min={0} reset={0} onChange={(v) => patch({ spacing: Math.max(0, v) })} />
          </PropertyRow>
          </>)}
          <PropertyRow label='Pixels per unit' hint='Art pixels in a world unit: sprites drawn from this tileset are their tile’s pixel size over this (a 16 px tile at 16 is one unit). Off: a sprite is a unit quad sized by its scale.'>
            <div className='flex items-center gap-1'>
              <Scrub value={asset.pixelsPerUnit ?? 0} unit='px' min={0} reset={0}
                onChange={(v) => { const p = Math.max(0, Math.round(v)); patch({ pixelsPerUnit: p > 0 ? p : undefined }) }} />
              <Button size='sm' className='px-1.5 py-0 text-ui-sm tabular-nums' active={asset.pixelsPerUnit === asset.tileWidth}
                title='One tile is one world unit' onClick={() => patch({ pixelsPerUnit: asset.tileWidth })}>= tile</Button>
            </div>
          </PropertyRow>
          <PropertyRow label='Overdrive'>
            <div className='flex items-center gap-1'>
              <Slider className='flex-1 my-0' min={0} max={OVERDRIVE_TRACK_MAX} step={0.05} hardMax={MAX_TILESET_OVERDRIVE}
                value={overdrive}
                onChange={(v) => {
                  const o = Math.min(MAX_TILESET_OVERDRIVE, Math.max(0, v))
                  patch({ overdrive: o === 1 ? undefined : o })
                }} />
              <ResetButton title='Back to 1 (the texture as drawn)' hidden={overdrive === 1}
                onClick={() => patch({ overdrive: undefined })} />
            </div>
          </PropertyRow>
        </PropertyTable>
      </div>
    </Collapsable>
  )
}

// --- Selected tiles ------------------------------------------------------------------------------------

/**
 * The frames of one tile's animation as chips in play order: each shows its position and the tile, and can
 * be nudged earlier/later or removed. Frames are ADDED by picking tiles on the atlas, not typed.
 */
function FrameStrip({ asset, tile, frames, fps, src }: { asset: TilesetAsset; tile: number; frames: number[]; fps: number; src: string }) {
  const { setTileMeta, framePick, startFramePick, finishFramePick, cancelFramePick } = useTileset()
  const picking = framePick === tile
  const write = (next: number[]) =>
    setTileMeta(tile, { ...(asset.tiles[tile] ?? {}), animation: { frames: next, fps } })

  return (
    <div className='space-y-1.5'>
      <div className='flex items-center justify-between gap-1'>
        <span className={labelClass}>Frames ({frames.length})</span>
        <span className='flex gap-1'>
          <Button size='sm' variant={picking ? 'primary' : 'default'}
            title='Click tiles on the atlas to add them as frames, in order. Right-click a tile removes its last use.'
            onClick={() => picking ? finishFramePick() : startFramePick(tile)}>
            {picking ? 'Done picking' : 'Pick on atlas'}
          </Button>
          {picking && (
            <Button size='sm' variant='ghost' title='Discard the frames picked this time (Esc)' onClick={cancelFramePick}>
              Cancel
            </Button>
          )}
          <ButtonWithConfirm size='sm' disabled={frames.length === 0} onClick={() => write([])}>Clear</ButtonWithConfirm>
        </span>
      </div>
      {frames.length === 0
        ? <Hint>No frames yet. Press “Pick on atlas”, then click the tiles in the order they play.</Hint>
        : (
          <div className='flex flex-wrap gap-1'>
            {frames.map((f, i) => (
              <span key={i}
                className='inline-flex items-center gap-1 rounded border border-border bg-surface-sunken pl-1 text-ui-sm'
                title={`Frame ${i + 1}: tile ${f}`}>
                <span className='text-warning font-semibold tabular-nums'>{i + 1}</span>
                <TileThumb asset={asset} index={f} size={20} src={src} />
                <button className='px-0.5 text-muted hover:text-fg disabled:opacity-30' disabled={i === 0}
                  title='Play earlier' onClick={() => write(moveFrame(frames, i, i - 1))}>‹</button>
                <button className='px-0.5 text-muted hover:text-fg disabled:opacity-30' disabled={i === frames.length - 1}
                  title='Play later' onClick={() => write(moveFrame(frames, i, i + 1))}>›</button>
                <button className='px-1 text-muted hover:text-danger-fg' title='Remove this frame'
                  onClick={() => write(frames.filter((_, k) => k !== i))}>×</button>
              </span>
            ))}
          </div>
        )}
      {frames.length === 1 && <Hint>Add at least one more frame for the tile to animate.</Hint>}
    </div>
  )
}

function SelectedTilesCard({ asset }: { asset: TilesetAsset }) {
  const {
    selection, setSelection, setTileMeta, setTilesMeta, edit, clipboard, setClipboard, framePick, startFramePick,
    finishFramePick,
  } = useTileset()
  const src = useAtlasSrc(asset.textureId)
  // During frame picking the atlas selects nothing; the card keeps showing the tile being animated.
  const tiles = framePick !== null ? [framePick] : selection

  const body = (() => {
    if (tiles.length === 0) return <Hint>Select one or more tiles on the atlas to edit what they mean.</Hint>

    const { primary, mixed } = selectionFieldState(asset, tiles)
    const set = (p: Partial<TileMeta>) => setTilesMeta(tiles, p)
    const first = tiles[0]
    const frames = primary.animation?.frames ?? []
    const ownOverdrive = primary.overdrive !== undefined
    const overdrive = primary.overdrive ?? asset.overdrive ?? 1
    const collision = tileCollisionPreset(primary)
    const setCollision = (preset: TileCollisionPreset) => {
      const p = tileCollisionPatch(preset)
      // A custom outline starts from the one the tile has (a slope's), else the whole tile.
      set(preset === 'custom' ? { ...p, shape: primary.shape?.length ? [...primary.shape] : [...TILE_SHAPE_PRESETS[0].points] } : p)
    }

    return (
      <>
        <div className='flex items-center gap-2 mb-2'>
          <TilePreview asset={asset} index={first} size={56} />
          <div className='min-w-0 flex-1'>
            <p className={valueClass}>{tiles.length === 1 ? `Tile ${first}` : `${tiles.length} tiles`}</p>
            <p className='text-ui-xs text-muted tabular-nums'>
              {tiles.length === 1
                ? tilePlaceLabel(asset, first)
                : `showing tile ${first}; edits apply to all`}
            </p>
            <div className='flex gap-1 mt-1'>
              <Button size='sm' title='Copy this tile’s metadata (Ctrl+C on the atlas)'
                onClick={() => setClipboard(copyableTileMeta(asset.tiles[first]))}>Copy</Button>
              <Button size='sm' disabled={!clipboard} title='Paste the copied metadata onto the selected tiles (Ctrl+V on the atlas)'
                onClick={() => clipboard && edit(prev => pasteTileMeta(prev, tiles, clipboard), 'Paste tile metadata')}>Paste</Button>
              <ButtonWithConfirm size='sm' variant='default' title='Clear the selected tiles’ metadata (Delete on the atlas)'
                onClick={() => edit(prev => clearTileMeta(prev, tiles), 'Clear tile metadata')}>Clear</ButtonWithConfirm>
            </div>
          </div>
        </div>

        <PropertyTable columns={['32%', '68%']}>
          <PropertyRow label='Collision' hint='What a body meets here: a solid block, a one-way platform (stood on from above, passed from below), a slope or half block, solid below its line, or a custom outline drawn over the tile.'>
            <div className='flex items-center gap-2'>
              <Select className='flex-1' value={collision}
                onChange={(e) => setCollision(e.target.value as TileCollisionPreset)}>
                {TILE_COLLISION_PRESETS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
              </Select>
              <Mixed on={mixed.has('solid') || mixed.has('oneWay') || mixed.has('slope') || mixed.has('shape')} />
            </div>
          </PropertyRow>
          {collision === 'custom' && (
            <tr>
              <td colSpan={2} className='pb-2'>
                <TileShapeEditor asset={asset} tile={first} shape={primary.shape}
                  onChange={(shape) => set({ solid: true, shape })} />
              </td>
            </tr>
          )}
          <PropertyRow label='Receive shadows' hint='On a lit layer, the shadows of Light Occluder 2Ds darken this tile where a light that Casts Shadows does not reach it. Off: lights reach it through every occluder.'>
            <div className='flex items-center gap-2'>
              <Toggle checked={(primary.shadowIntensity ?? 1) > 0} onChange={(c) => set({ shadowIntensity: c ? undefined : 0 })} />
              <Mixed on={mixed.has('shadowIntensity')} />
            </div>
          </PropertyRow>
          {(primary.shadowIntensity ?? 1) > 0 && (
            <PropertyRow label='Shadow intensity' hint='How dark its shadows are: at 1, a spot no light reaches shows the 2D ambient; at 0.5, half the blocked light still reaches it.'>
              <div className='flex items-center gap-1'>
                <Slider className='flex-1 my-0' min={0} max={1} step={0.05} value={primary.shadowIntensity ?? 1}
                  onChange={(v) => set({ shadowIntensity: v >= 1 ? undefined : Math.max(0, v) })} />
                <Mixed on={mixed.has('shadowIntensity')} />
              </div>
            </PropertyRow>
          )}
          <PropertyRow label='Anchor row'>
            <div className='flex items-center gap-1'>
              <Scrub value={primary.anchorRow ?? 0} unit='rows' reset={0} onChange={(v) => set({ anchorRow: v || undefined })} />
              <Mixed on={mixed.has('anchorRow')} />
            </div>
          </PropertyRow>
          <PropertyRow label='Z bias'>
            <div className='flex items-center gap-1'>
              <Scrub value={primary.zBias ?? 0} unit='z' step={0.05} precision={2} reset={0}
                onChange={(v) => set({ zBias: v || undefined })} />
              <Mixed on={mixed.has('zBias')} />
            </div>
          </PropertyRow>
          <PropertyRow label='Span' divider>
            <div className='flex items-center gap-1'>
              <VectorInput value={[primary.spanX ?? 1, primary.spanY ?? 1]} labels={['X', 'Y']} step={1} min={1}
                precision={0} reset={[1, 1]}
                onChange={([x, y]) => {
                  const sx = Math.max(1, Math.round(x)), sy = Math.max(1, Math.round(y))
                  set({ spanX: sx > 1 ? sx : undefined, spanY: sy > 1 ? sy : undefined })
                }} />
              <Mixed on={mixed.has('spanX') || mixed.has('spanY')} />
            </div>
          </PropertyRow>

          <PropertyRow label='Tint'>
            <div className='flex items-center gap-1'>
              <ColorInput color={vec3ToHex(primary.tint ?? [1, 1, 1])}
                onChange={(c) => set({ tint: isWhite(c) ? undefined : c })} />
              <ResetButton title='Back to white (no tint)' hidden={isWhite(primary.tint)} onClick={() => set({ tint: undefined })} />
              <Mixed on={mixed.has('tint')} />
            </div>
          </PropertyRow>
          <PropertyRow label='Opacity'>
            <div className='flex items-center gap-1'>
              <Slider className='flex-1 my-0' min={0} max={1} step={0.01} value={primary.opacity ?? 1}
                onChange={(v) => set({ opacity: v >= 1 ? undefined : v })} />
              <Mixed on={mixed.has('opacity')} />
            </div>
          </PropertyRow>
          <PropertyRow label='Overdrive' divider>
            <div className='flex items-center gap-1'>
              <Slider className={cn('flex-1 my-0', !ownOverdrive && 'opacity-60')} min={0} max={OVERDRIVE_TRACK_MAX}
                step={0.05} hardMax={MAX_TILESET_OVERDRIVE} value={overdrive}
                onChange={(v) => set({ overdrive: Math.min(MAX_TILESET_OVERDRIVE, Math.max(0, v)) })} />
              {ownOverdrive
                ? <ResetButton title='Follow the tileset’s overdrive again' onClick={() => set({ overdrive: undefined })} />
                : <span className='shrink-0 text-ui-2xs text-dim' title='This tile follows the tileset’s overdrive. Move the slider to give it its own.'>tileset</span>}
              <Mixed on={mixed.has('overdrive')} />
            </div>
          </PropertyRow>

          <PropertyRow label='Animated'>
            <div className='flex items-center gap-2'>
              <Toggle
                checked={!!primary.animation}
                onChange={(c) => {
                  if (!c) { if (framePick !== null) finishFramePick(); set({ animation: undefined }); return }
                  // An animation belongs to ONE tile: turning it on narrows to the first selected tile, seeds it
                  // as frame 1 and goes straight to picking the rest on the atlas.
                  // Cancel restores the tile from BEFORE the seed, so cancelling also turns Animated back off.
                  const before = asset.tiles[first] ?? null
                  setSelection([first])
                  setTileMeta(first, { ...(asset.tiles[first] ?? {}), animation: { frames: [first], fps: 8 } })
                  startFramePick(first, before)
                }}
              />
              <Mixed on={mixed.has('animation')} />
            </div>
          </PropertyRow>
          {primary.animation && tiles.length === 1 && (
            <PropertyRow label='FPS'>
              <Slider className='my-0' min={1} max={30} step={1} hardMax={120} value={primary.animation.fps ?? 8}
                onChange={(v) => set({ animation: { frames, fps: Math.max(1, Math.round(v)) } })} />
            </PropertyRow>
          )}
        </PropertyTable>

        {primary.animation && (
          <div className='mt-2'>
            {tiles.length > 1
              ? <Hint>Select a single tile to edit its animation frames.</Hint>
              : <FrameStrip asset={asset} tile={first} frames={frames} fps={primary.animation.fps ?? 8} src={src} />}
          </div>
        )}

        <div className='mt-2 pt-2 border-t border-border-subtle'>
          <TileDataEditor asset={asset} tiles={tiles} />
        </div>
      </>
    )
  })()

  return (
    <Collapsable title='Selected tiles' icon={<TilesetIcon />} persistKey='tileset.tile' badge={tiles.length || undefined}>
      <div className='w-full p-2'>{body}</div>
    </Collapsable>
  )
}

// --- Lighting maps -------------------------------------------------------------------------------------

const LIGHTING_MAP_LABELS: Record<TilesetLightingMap, { label: string; title: string }> = {
  sixWayPositiveTextureId: { label: 'Six-way +', title: 'The FX Creator\'s Six-way + output: lit from the right, top and back (RGB), coverage (A).' },
  sixWayNegativeTextureId: { label: 'Six-way −', title: 'The FX Creator\'s Six-way − output: lit from the left, bottom and front (RGB), emission (A).' },
  normalTextureId: { label: 'Normal', title: 'A tangent-space normal map (OpenGL: R right, G up, B toward the viewer). The atlas is then the base colour.' },
  ormTextureId: { label: 'ORM', title: 'Occlusion (R), roughness (G) and metallic (B), beside the normal map.' },
}

/**
 * The atlases a LIT sprite (Sprite.lit) or a lit tilemap layer shades with, cut into the same cells as the atlas:
 * six-way lightmaps for smoke and the like, or a normal (and ORM) map for a surface. The asset's `textureIds`
 * follow, so the maps ship with whatever uses the tileset. The Normal slot can make its map from the atlas.
 */
function LightingMapsCard({ asset }: { asset: TilesetAsset }) {
  const { patch } = useTileset()
  const bus = useEventBus()
  const [making, setMaking] = useState(false)
  const sixWay = !!asset.sixWayPositiveTextureId && !!asset.sixWayNegativeTextureId
  const mode = sixWay ? 'Six-way' : asset.normalTextureId ? 'Surface' : 'Flat'
  const set = (key: TilesetLightingMap, id: string | null) => {
    const next = { ...asset, [key]: id || undefined }
    patch({ [key]: id || undefined, textureIds: tilesetTextureIds(next) })
  }
  const generate = async () => {
    setMaking(true)
    try {
      const id = await makeTilesetNormalMap(asset)
      if (!id) return
      bus.emit('TEXTURES_CHANGED')
      set('normalTextureId', id)
    } finally { setMaking(false) }
  }
  const generateButton = (
    <Button variant='ghost' size='icon' className='h-5 w-5 p-0.5' disabled={making} onClick={() => { void generate() }}
      title="Generate from the atlas: a normal map with a bevel round each tile's transparent edge and relief from its paint, tile by tile">
      <SurfaceIcon />
    </Button>
  )
  return (
    <Collapsable title='Lighting maps' icon={<LightIcon />} persistKey='tileset.lighting' defaultOpen={false} badge={mode}>
      <div className='w-full p-2'>
        <TextureSlotGrid>
          {TILESET_LIGHTING_MAPS.map(key => (
            <TextureSlotFrame key={key} label={LIGHTING_MAP_LABELS[key].label} title={LIGHTING_MAP_LABELS[key].title}
              caption={key === 'normalTextureId' ? generateButton : undefined}>
              <TextureSlotPicker value={asset[key] ?? null} fit='contain' onChange={(id) => set(key, id)} />
            </TextureSlotFrame>
          ))}
        </TextureSlotGrid>
      </div>
    </Collapsable>
  )
}

// --- Variants ------------------------------------------------------------------------------------------

/** Variant sets: interchangeable tiles the Random brush scatters, by weight. */
function VariantsCard({ asset }: { asset: TilesetAsset }) {
  const { patch, selection, setSelection } = useTileset()
  const src = useAtlasSrc(asset.textureId)
  const write = (i: number, next: TilesetAsset['variantSets'][number]) => {
    const sets = [...asset.variantSets]
    sets[i] = next
    patch({ variantSets: sets })
  }

  return (
    <Collapsable title='Variants' icon={<DiceIcon />} persistKey='tileset.variants' defaultOpen={false}
      badge={asset.variantSets.length || undefined}>
      <div className='w-full p-2 space-y-2'>
        {asset.variantSets.map((set, i) => {
          const total = set.tiles.reduce((s, t) => s + t.weight, 0)
          return (
            <div key={set.id} className='border border-border rounded p-2 space-y-1.5'>
              <div className='flex items-center gap-1'>
                <TextInput className='flex-1' value={set.name} onChange={(name) => write(i, { ...set, name })} />
                <ButtonWithConfirm variant='remove' title='Delete this variant set'
                  onClick={() => patch({ variantSets: asset.variantSets.filter(v => v.id !== set.id) })}>✕</ButtonWithConfirm>
              </div>
              {set.tiles.map((t, k) => (
                <div key={t.index} className='flex items-center gap-2'>
                  <TileThumb asset={asset} index={t.index} size={24} src={src} title={`Tile ${t.index}`} />
                  <Slider className='flex-1 my-0' min={0} max={5} step={0.1} hardMax={100} value={t.weight}
                    onChange={(v) => {
                      const tiles = [...set.tiles]
                      tiles[k] = { ...t, weight: Math.max(0, v) }
                      write(i, { ...set, tiles })
                    }} />
                  <span className='w-9 shrink-0 text-right text-ui-xs text-muted tabular-nums'
                    title='How often the Random brush picks this tile'>
                    {total > 0 ? Math.round((t.weight / total) * 100) : 0}%
                  </span>
                  <Button variant='remove' size='icon' className='h-6 w-6 p-0 shrink-0' title='Remove this tile from the set'
                    onClick={() => write(i, { ...set, tiles: set.tiles.filter((_, j) => j !== k) })}>✕</Button>
                </div>
              ))}
              <div className='flex gap-1'>
                <Button size='sm' variant='ghost' className='flex-1' disabled={selection.length === 0}
                  onClick={() => {
                    const existing = new Set(set.tiles.map(t => t.index))
                    const tiles = [...set.tiles, ...selection.filter(x => !existing.has(x)).map(index => ({ index, weight: 1 }))]
                    write(i, { ...set, tiles })
                  }}>
                  Add {selection.length || 'no'} selected
                </Button>
                <Button size='sm' variant='ghost' disabled={set.tiles.length === 0} title='Select this set’s tiles on the atlas'
                  onClick={() => setSelection(set.tiles.map(t => t.index))}>Select on atlas</Button>
              </div>
            </div>
          )
        })}
        <Button size='sm' variant='ghost' className='w-full'
          onClick={() => {
            const id = (asset.variantSets.reduce((m, v) => Math.max(m, v.id), 0) + 1) || 1
            patch({ variantSets: [...asset.variantSets, { id, name: `Variants ${id}`, tiles: [] }] })
          }}>
          + Variant set
        </Button>
      </div>
    </Collapsable>
  )
}

// --- Auto-tiling ---------------------------------------------------------------------------------------

const WANG_KINDS: { value: WangKind; label: string }[] = [
  { value: 'edge', label: 'Edge' },
  { value: 'corner', label: 'Corner' },
  { value: 'blob', label: 'Blob' },
]

/** A terrain set's tiles in mask order, each once. */
const ruleTilesInOrder = (rules: Record<number, number[]>): { mask: number; index: number }[] => {
  const seen = new Set<number>()
  const out: { mask: number; index: number }[] = []
  for (const mask of Object.keys(rules).map(Number).sort((a, b) => a - b)) {
    for (const index of rules[mask] ?? []) {
      if (seen.has(index)) continue
      seen.add(index)
      out.push({ mask, index })
    }
  }
  return out
}

/** How many different shapes a full set of each kind has: every side, or corner, in or out; blob's 47. */
const KIND_SHAPES: Record<WangKind, number> = { edge: 16, corner: 16, blob: 47 }
/** The parts of a tile that mark its neighbours, by terrain kind. */
const KIND_PARTS: Record<WangKind, string> = { edge: 'sides', corner: 'corners', blob: 'sides and corners' }

/** A tile split three by three, its middle and sides marked: painting a terrain's bits. */
const TerrainBitsIcon = () => (
  <Glyph>
    <rect x='4' y='4' width='16' height='16' rx='1' />
    <path d='M9.33 4v16M14.67 4v16M4 9.33h16M4 14.67h16' strokeOpacity='0.45' />
    <rect x='9.33' y='9.33' width='5.33' height='5.33' fill='currentColor' stroke='none' />
    <rect x='9.33' y='4' width='5.33' height='5.33' fill='currentColor' fillOpacity='0.45' stroke='none' />
  </Glyph>
)

/** An asset without terrain `setId`: the set, and every tile's membership of it. */
function withoutTerrain(asset: TilesetAsset, setId: number): TilesetAsset {
  const tiles = { ...asset.tiles }
  for (const key of Object.keys(tiles)) {
    const meta = tiles[Number(key)]
    if (meta.terrain?.id !== setId) continue
    const { terrain: _gone, ...rest } = meta
    if (Object.keys(rest).length) tiles[Number(key)] = rest
    else delete tiles[Number(key)]
  }
  return { ...asset, tiles, terrains: asset.terrains.filter(t => t.id !== setId) }
}

/**
 * Auto-tile terrains, authored on the atlas: with a terrain's bits being painted, a click on
 * a tile's middle adds it to the terrain, and clicks on its sides and corners say which of its neighbours are the same
 * terrain. The rules the painter reads follow from the tiles.
 */
function AutoTilingCard({ asset }: { asset: TilesetAsset }) {
  const { patch, edit, setSelection, terrainEdit, setTerrainEdit, setRegionEdit } = useTileset()
  const src = useAtlasSrc(asset.textureId)
  const gridded = !asset.regions?.length
  const rename = (i: number, name: string) => {
    const sets = [...asset.terrains]
    sets[i] = { ...sets[i], name }
    patch({ terrains: sets })
  }
  const addSet = () => {
    const id = (asset.terrains.reduce((m, t) => Math.max(m, t.id), 0) + 1) || 1
    patch({ terrains: [...asset.terrains, { id, name: `Terrain ${id}`, kind: 'blob' as WangKind, tiles: {} }] })
    if (gridded) { setRegionEdit(false); setTerrainEdit(id) }
  }

  return (
    <Collapsable title='Auto-tiling' icon={<SkyboxIcon />} persistKey='tileset.terrains' defaultOpen={false}
      badge={asset.terrains.length || undefined}>
      <div className='w-full p-2 space-y-2'>
        {!gridded && asset.terrains.length > 0 && <Hint>A tileset cut into regions cannot be painted on a tilemap: cut it by grid to use its terrains.</Hint>}
        {asset.terrains.map((set, i) => {
          const ordered = ruleTilesInOrder(set.tiles)
          const shapes = Object.keys(set.tiles).filter(k => (set.tiles[Number(k)] ?? []).length > 0).length
          const painting = terrainEdit === set.id
          const colour = terrainColour(asset.terrains, set.id)
          return (
            <div key={set.id} className={cn('border rounded p-2 space-y-1.5', painting ? 'border-accent' : 'border-border')}>
              <div className='flex items-center gap-1'>
                <span className='h-3 w-3 shrink-0 rounded-sm border border-black/40' style={{ background: colour }}
                  title='This terrain’s colour on the atlas' />
                <TextInput className='flex-1' value={set.name} onChange={(name) => rename(i, name)} />
                <Button variant='ghost' size='icon' className='h-6 w-6 p-1 shrink-0' active={painting} disabled={!gridded}
                  title={painting
                    ? 'Painting this terrain’s bits on the atlas (click to stop, or Esc)'
                    : 'Paint bits: click tiles on the atlas to add them to this terrain and mark which neighbours join them'}
                  onClick={() => { setRegionEdit(false); setTerrainEdit(painting ? null : set.id) }}>
                  <TerrainBitsIcon />
                </Button>
                <ButtonWithConfirm variant='remove' title='Delete this terrain, and its tiles’ bits'
                  onClick={() => {
                    if (painting) setTerrainEdit(null)
                    edit(prev => withoutTerrain(prev, set.id), 'Delete terrain')
                  }}>✕</ButtonWithConfirm>
              </div>
              <SegmentedControl size='sm' grow options={WANG_KINDS} value={set.kind}
                onChange={(kind) => edit(prev => changeTerrainKind(prev, set.id, kind), 'Terrain kind')} />
              <div className='flex items-center justify-between'>
                <span className={labelClass}>Tiles</span>
                <span className='text-ui-xs text-muted tabular-nums'
                  title='Different shapes the tiles cover. Where one is missing the painter lays the nearest tile.'>
                  {ordered.length} tile{ordered.length === 1 ? '' : 's'} · {shapes} of {KIND_SHAPES[set.kind]} shapes
                </span>
              </div>
              {ordered.length > 0
                ? (
                  <div className='flex flex-wrap gap-0.5'>
                    {ordered.map(({ mask, index }) => (
                      <button key={index} className='rounded hover:ring-1 hover:ring-accent' title={`Tile ${index}, shape ${mask}: select it`}
                        onClick={() => setSelection([index])}>
                        <TileThumb asset={asset} index={index} size={22} src={src} />
                      </button>
                    ))}
                  </div>
                )
                : !painting && <Hint>No tiles yet. Turn on Paint bits, then click a tile’s middle to add it and its {KIND_PARTS[set.kind]} to mark its neighbours.</Hint>}
              {painting && (
                <Hint>On the atlas: a tile’s middle adds it to {set.name || 'the terrain'} or takes it out; its {KIND_PARTS[set.kind]} mark the neighbours of the same terrain. Esc stops.</Hint>
              )}
              <Button size='sm' variant='ghost' className='w-full' disabled={ordered.length === 0} title='Select this terrain’s tiles on the atlas'
                onClick={() => setSelection(ordered.map(t => t.index))}>Select on atlas</Button>
            </div>
          )
        })}
        <Button size='sm' variant='ghost' className='w-full' onClick={addSet}>+ Terrain</Button>
      </div>
    </Collapsable>
  )
}

export default function TilesetInspector() {
  const { asset } = useTileset()
  if (!asset) return <div className='p-2 text-ui text-muted'>No tileset open.</div>
  return (
    <div className='flex flex-col text-fg'>
      <AtlasCard asset={asset} />
      <SelectedTilesCard asset={asset} />
      <LightingMapsCard asset={asset} />
      <VariantsCard asset={asset} />
      <AutoTilingCard asset={asset} />
    </div>
  )
}

