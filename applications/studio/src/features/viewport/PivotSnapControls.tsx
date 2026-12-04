import { useEffect, useState } from 'react'
import { Button, SegmentedControl } from '@cleo/app-kit/ui'
import { editorPrefsStore, useEditorPrefs } from '../options/editorPrefs'
import { useSelection } from '../SelectionContext'
import { actionTargets, subscribePanelSelection } from '../sceneInspector/panelSelection'

// Beside the gizmo modes: where the gizmo stands over several selected nodes (on the last one clicked, or at the middle
// of them all), and surface snap (the Move gizmo's centre drops what it drags onto the surface under the pointer).
// Studio preferences, so they hold in every project. The pivot choice only matters to several nodes, so it shows only
// while two or more are selected.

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

export function PivotSnapControls() {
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
    <Button size='icon' active={prefs.surfaceSnap} onClick={() => editorPrefsStore.set({ surfaceSnap: !prefs.surfaceSnap })}
      title={prefs.surfaceSnap
        ? "Surface snap on: the Move gizmo's centre drops what it drags onto the surface under the pointer. Click to turn it off"
        : "Surface snap: the Move gizmo's centre drops what it drags onto the surface under the pointer"}>
      <SurfaceSnapIcon />
    </Button>
  </>
}
