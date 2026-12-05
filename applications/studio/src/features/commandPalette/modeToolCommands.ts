import type { EditorMode } from '../engineContextTypes'
import type { PaletteCommand } from './CommandPalette'
import { chordLabel } from '../keymap/studioKeymap'
import { ORIENT_ACTIONS, TILEMAP_TOOLS, applyOrientAction, resetTurn } from '../tilemap/tilemapTools'
import { setTilemapBrush } from '../tilemap/tilemapBrushStore'
import { MODES, PAINT_TOOLS, SCULPT_TOOLS } from '../landscape/landscapeTools'
import { setBrush } from '../landscape/landscapeBrushStore'

// The painting modes' tools in the command palette, while their mode is open: the same lists the tools panels and
// the keys read (tilemap/tilemapTools.tsx, landscape/landscapeTools.tsx), with the keys the keymap gives them now.

const keyOf = (action?: Parameters<typeof chordLabel>[0]) => (action ? chordLabel(action) || undefined : undefined)

export function modeToolCommands(mode: EditorMode): PaletteCommand[] {
  if (mode === 'tilemap') {
    const path = 'Tilemap'
    return [
      ...TILEMAP_TOOLS.map(t => ({
        id: `tilemap/${t.id}`, label: t.label, path, title: t.hint, shortcut: keyOf(t.keyAction),
        run: () => setTilemapBrush({ tool: t.id }),
      })),
      ...ORIENT_ACTIONS.map(o => ({
        id: `tilemap/${o.id}`, label: o.label, path, title: o.hint, shortcut: keyOf(o.keyAction),
        run: () => applyOrientAction(o.id),
      })),
      { id: 'tilemap/resetTurn', label: 'Reset turn', path, title: 'Place the tiles as the tileset draws them', run: resetTurn },
    ]
  }
  if (mode === 'landscape') {
    const path = 'Landscape'
    return [
      ...MODES.map(m => ({
        id: `landscape/${m.id}`, label: m.label, path, title: m.hint, shortcut: keyOf(m.keyAction),
        run: () => setBrush({ mode: m.id }),
      })),
      ...SCULPT_TOOLS.map(t => ({
        id: `landscape/sculpt/${t.id}`, label: t.label, path: `${path} ▸ Sculpt`, title: t.hint, shortcut: keyOf(t.keyAction),
        run: () => setBrush({ mode: 'sculpt', sculptTool: t.id }),
      })),
      ...PAINT_TOOLS.map(t => ({
        id: `landscape/paint/${t.id}`, label: t.label, path: `${path} ▸ Paint`, title: t.hint, shortcut: keyOf(t.keyAction),
        run: () => setBrush({ mode: 'paint', paintTool: t.id }),
      })),
    ]
  }
  return []
}
