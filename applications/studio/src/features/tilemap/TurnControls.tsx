import { toolTitle, ToolbarIconButton } from '../../components/ToolGrid'
import { ORIENT_ACTIONS, ResetTurnIcon, applyOrientAction, resetTurn } from './tilemapTools'
import { useTilemapBrush } from './tilemapBrushStore'
import { describeTurn, isTurned, turnCss } from './brushOps'

// How the brush turns what it places: a preview of the turn (a letter F turned as the tiles will be), the three
// actions (Flip X, Flip Y, a quarter turn clockwise) and a reset. Shared by the Tilemap Tools panel and the toolbar.

/** A letter F, turned as the brush turns its tiles: it reads the same way the placed tiles will. */
export function TurnPreview() {
  const { orient } = useTilemapBrush()
  return (
    <span className='inline-flex h-6 w-6 items-center justify-center rounded border border-control bg-surface text-fg'
      title={`Placed: ${describeTurn(orient).toLowerCase()}`}>
      <svg viewBox='0 0 16 16' width='14' height='14' style={{ transform: turnCss(orient) }} aria-hidden>
        <path d='M4 2h8v3H7v2h4v3H7v4H4z' fill='currentColor' />
      </svg>
    </span>
  )
}

export default function TurnControls() {
  const { orient } = useTilemapBrush()
  return (
    <span className='flex items-center gap-1'>
      <TurnPreview />
      {ORIENT_ACTIONS.map(o => (
        <ToolbarIconButton key={o.id} active={false} title={toolTitle(o)} onClick={() => applyOrientAction(o.id)}><o.icon /></ToolbarIconButton>
      ))}
      <ToolbarIconButton active={false} disabled={!isTurned(orient)} title='Reset turn: place the tiles as the tileset draws them'
        onClick={resetTurn}><ResetTurnIcon /></ToolbarIconButton>
    </span>
  )
}
