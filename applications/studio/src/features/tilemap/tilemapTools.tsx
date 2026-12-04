import React from 'react'
import { Glyph as S } from '../sceneInspector/iconBase'
import type { ToolInfo } from '../../components/ToolGrid'
import { matchingAction, type KeyLike, type TilemapKeyActionId } from '../keymap/studioKeymap'
import type { TilemapTool } from './tilemapBrushStore'
import { FlipXIcon, FlipYIcon } from '../sprites/PivotPicker'

// Tilemap mode's tools as data, the way landscapeTools.tsx has Landscape's: what each is called, what a stroke does,
// its key and its glyph. The tools panel, the floating toolbar, the key handler and the command palette all read this
// list. The keys are the keymap's (keymap/studioKeymap.ts): the digits, as Landscape's tools have them.

// --- icons ----------------------------------------------------------------------------------------

const BrushIcon = () => <S><rect x="3" y="13" width="8" height="8" rx="1" fill="currentColor" fillOpacity="0.25" /><path d="M14 4l6 6-7 7-6-6z" /><path d="M7 11l6 6" /></S>
const EraserIcon = () => <S><path d="M16 4l5 5-9 9H7l-3-3z" fill="currentColor" fillOpacity="0.25" /><path d="M11 9l5 5M7 21h13" /></S>
const RectIcon = () => <S><rect x="4" y="5" width="16" height="14" rx="1" strokeDasharray="3 2" /><rect x="7" y="8" width="10" height="8" fill="currentColor" fillOpacity="0.3" stroke="none" /></S>
const BucketIcon = () => <S><path d="M5 11l7-7 7 7-7 7z" fill="currentColor" fillOpacity="0.25" /><path d="M19 13c1 1.6 1.6 2.6 1.6 3.4a1.6 1.6 0 0 1-3.2 0c0-.8.6-1.8 1.6-3.4z" /></S>
const PickIcon = () => <S><path d="M19 5l-1.5-1.5a2 2 0 0 0-2.8 0L12 6.2 17.8 12l2.7-2.7a2 2 0 0 0 0-2.8z" fill="currentColor" fillOpacity="0.25" /><path d="M13 7l-8.5 8.5L4 20l4.5-.5L17 11" /></S>
const RandomIcon = () => <S><rect x="4" y="4" width="16" height="16" rx="3" /><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" /><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></S>
const TerrainIcon = () => <S><rect x="3.5" y="3.5" width="17" height="17" rx="1" /><path d="M3.5 14c3 0 4-5 8.5-5s5.5 5 8.5 5v6.5h-17z" fill="currentColor" fillOpacity="0.3" /></S>

export const RotateIcon = () => <S><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></S>

// --- catalog --------------------------------------------------------------------------------------

export const TILEMAP_TOOLS: (ToolInfo<TilemapTool> & { keyAction: TilemapKeyActionId })[] = [
  { id: 'brush', label: 'Brush', keyAction: 'tileBrush', icon: BrushIcon,
    hint: 'Paint the tiles picked in the palette; a block of them is laid as a block. Shift erases.' },
  { id: 'eraser', label: 'Eraser', keyAction: 'tileEraser', icon: EraserIcon, hint: 'Clear cells on the layer being painted.' },
  { id: 'rect', label: 'Rect', keyAction: 'tileRect', icon: RectIcon, hint: 'Drag a rectangle and fill it with the picked tile. Shift clears it.' },
  { id: 'bucket', label: 'Bucket', keyAction: 'tileBucket', icon: BucketIcon, hint: 'Fill the joined cells that match the one clicked. Shift clears them.' },
  { id: 'eyedropper', label: 'Pick', keyAction: 'tilePick', icon: PickIcon, hint: 'Take the tile under the pointer, and go back to the Brush.' },
  { id: 'randomize', label: 'Random', keyAction: 'tileRandom', icon: RandomIcon, hint: 'Paint tiles drawn from a variant set of the tileset.' },
  { id: 'autotile', label: 'Terrain', keyAction: 'tileTerrain', icon: TerrainIcon, hint: 'Paint a terrain; its edges and corners join on their own.' },
]

/** What turns the tiles the brush places, with their keys. */
export const ORIENT_ACTIONS: { id: 'flipX' | 'flipY' | 'rot90'; label: string; keyAction: TilemapKeyActionId; icon: () => React.ReactElement; hint: string }[] = [
  { id: 'flipX', label: 'Flip X', keyAction: 'tileFlipX', icon: FlipXIcon, hint: 'Mirror what the brush places across' },
  { id: 'flipY', label: 'Flip Y', keyAction: 'tileFlipY', icon: FlipYIcon, hint: 'Mirror what the brush places up and down' },
  { id: 'rot90', label: 'Turn', keyAction: 'tileRotate', icon: RotateIcon, hint: 'Turn what the brush places a quarter' },
]

/** The tool a key press selects, or undefined. */
export function tilemapToolForKey(e: KeyLike): TilemapTool | undefined {
  const hit = matchingAction(e, TILEMAP_TOOLS.map(t => t.keyAction))
  return hit ? TILEMAP_TOOLS.find(t => t.keyAction === hit)?.id : undefined
}

/** The orientation switch a key press flips, or undefined. */
export function orientForKey(e: KeyLike): 'flipX' | 'flipY' | 'rot90' | undefined {
  const hit = matchingAction(e, ORIENT_ACTIONS.map(o => o.keyAction))
  return hit ? ORIENT_ACTIONS.find(o => o.keyAction === hit)?.id : undefined
}

/** Display info for a tool id. */
export function tilemapToolInfo(id: TilemapTool): ToolInfo<TilemapTool> | undefined {
  return TILEMAP_TOOLS.find(t => t.id === id)
}

/** What a stroke of a tool is called in the undo history. */
export const STROKE_LABEL: Record<TilemapTool, string> = {
  brush: 'Paint tiles',
  eraser: 'Erase tiles',
  rect: 'Fill rectangle',
  bucket: 'Bucket fill',
  eyedropper: 'Pick tile',
  randomize: 'Scatter tiles',
  autotile: 'Paint terrain',
}
