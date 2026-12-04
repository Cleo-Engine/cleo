import { useEffect, useState } from 'react'
import { Button, SegmentedControl } from '@cleo/app-kit/ui'
import { editorPrefsStore, useEditorPrefs } from '../options/editorPrefs'
import { useSelection } from '../SelectionContext'
import { actionTargets, subscribePanelSelection } from '../sceneInspector/panelSelection'

// Beside the gizmo modes: where the gizmo stands over several selected nodes (on the last one clicked, or at the middle
// of them all), and surface snap (the Move gizmo's centre drops what it drags onto the surface under the pointer).
// Studio preferences, so they hold in every project. The pivot choice only matters to several nodes, so it shows only
// while two or more are selected. The 2D view has no surface to drop onto: there, grid snap (every move lands on the
// grid's cells, not only with Alt) and pixel snap (on whole art pixels) take surface snap's place.

const PivotActiveIcon = () => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
    <rect x='3.5' y='3.5' width='8' height='8' rx='1.2' /><rect x='12.5' y='12.5' width='8' height='8' rx='1.2' strokeOpacity='0.5' />
    <circle cx='7.5' cy='7.5' r='1.6' fill='currentColor' />
  </svg>
)
const PivotCenterIcon = () => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
    <rect x='3.5' y='3.5' width='8' height='8' rx='1.2' strokeOpacity='0.5' /><rect x='12.5' y='12.5' width='8' height='8' rx='1.2' strokeOpacity='0.5' />
    <circle cx='12' cy='12' r='1.8' fill='currentColor' /><path d='M12 7.5v1.8M12 14.7v1.8M7.5 12h1.8M14.7 12h1.8' />
  </svg>
)
const SurfaceSnapIcon = () => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
    <rect x='8' y='3' width='8' height='8' rx='1.2' /><path d='M12 11v5' /><path d='M9.5 13.5 12 16l2.5-2.5' /><path d='M3 20h18' />
  </svg>
)

const GridSnapIcon = () => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round' strokeLinejoin='round'>
    <path d='M3.5 9h17M3.5 15h17M9 3.5v17M15 3.5v17' strokeOpacity='0.5' />
    <rect x='9' y='9' width='6' height='6' fill='currentColor' stroke='none' />
  </svg>
)
const PixelSnapIcon = () => (
  <svg viewBox='0 0 24 24' width='15' height='15' fill='currentColor' stroke='none'>
    <rect x='4' y='4' width='5' height='5' rx='0.6' /><rect x='9.5' y='9.5' width='5' height='5' rx='0.6' fillOpacity='0.55' />
    <rect x='15' y='15' width='5' height='5' rx='0.6' /><rect x='15' y='4' width='5' height='5' rx='0.6' fillOpacity='0.3' />
    <rect x='4' y='15' width='5' height='5' rx='0.6' fillOpacity='0.3' />
  </svg>
)

export function PivotSnapControls({ twoD = false }: { twoD?: boolean }) {
  const prefs = useEditorPrefs()
  // How many nodes are selected (as usePivotProxy reads it), which decides whether the pivot choice shows.
  const { selectedNode } = useSelection()
  const [count, setCount] = useState(() => actionTargets(selectedNode).length)
  useEffect(() => subscribePanelSelection(() => setCount(actionTargets(selectedNode).length)), [selectedNode])
  useEffect(() => { setCount(actionTargets(selectedNode).length) }, [selectedNode])
  return <>
    {count >= 2 && <SegmentedControl<'active' | 'center'>
      joined size='sm'
      options={[
        { value: 'active', label: <PivotActiveIcon />, title: 'Pivot on the node clicked last: several selected nodes turn and scale about it' },
        { value: 'center', label: <PivotCenterIcon />, title: 'Pivot at the middle of the selection: several selected nodes turn and scale about their centre' },
      ]}
      value={prefs.gizmoPivot}
      onChange={gizmoPivot => editorPrefsStore.set({ gizmoPivot })} />}
    {twoD ? <>
      <Button size='icon' active={prefs.gridSnap2D} onClick={() => editorPrefsStore.set({ gridSnap2D: !prefs.gridSnap2D })}
        title={prefs.gridSnap2D
          ? "Grid snap on: a move lands on the grid's cells (the tilemap's under the grid). Click to turn it off; Alt still snaps"
          : "Grid snap: every move lands on the grid's cells, not only while Alt is held"}>
        <GridSnapIcon />
      </Button>
      <Button size='icon' active={prefs.pixelSnap2D} onClick={() => editorPrefsStore.set({ pixelSnap2D: !prefs.pixelSnap2D })}
        title={prefs.pixelSnap2D
          ? 'Pixel snap on: a move lands on whole art pixels (the pixels per unit of the scene). Click to turn it off'
          : 'Pixel snap: a move lands on whole art pixels (the pixels per unit of the scene)'}>
        <PixelSnapIcon />
      </Button>
    </> : <Button size='icon' active={prefs.surfaceSnap} onClick={() => editorPrefsStore.set({ surfaceSnap: !prefs.surfaceSnap })}
      title={prefs.surfaceSnap
        ? "Surface snap on: the Move gizmo's centre drops what it drags onto the surface under the pointer. Click to turn it off"
        : "Surface snap: the Move gizmo's centre drops what it drags onto the surface under the pointer"}>
      <SurfaceSnapIcon />
    </Button>}
  </>
}
