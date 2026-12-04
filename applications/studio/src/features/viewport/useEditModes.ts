import { useEffect, useRef } from 'react'
import { isTextEntryEvent } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useSelection } from '../SelectionContext'
import { usePlayback } from '../PlaybackContext'
import { useProject } from '../ProjectContext'
import { featureOfMode, useProjectFeatures } from '../projectFeatures/featureUi'
import { matchesKey } from '../keymap/studioKeymap'
import { editModeToggle, targetSelectedMap } from './editModes'

// Tab between Scene mode and the scene's painting mode, and the painting mode painting the selected map. The rules
// are editModes.ts's; this is where they meet the keyboard and the selection.

export function useEditModes(viewportRef: React.RefObject<HTMLDivElement>): void {
  const { editorMode, setEditorMode, activeTab, editorScene, terrainBrush, eventEmitter } = useCleoEngine()
  const { selectedNode } = useSelection()
  const { isPlayMode } = usePlayback()
  const { sceneDimension } = useProject()
  const features = useProjectFeatures()

  // The painting mode paints the selected map (on entry, and whenever the selection moves while it is open).
  useEffect(() => {
    if (editorMode !== 'tilemap' && editorMode !== 'landscape') return
    targetSelectedMap(editorScene, selectedNode, editorMode, terrainBrush, e => eventEmitter.emit(e))
  }, [editorMode, selectedNode, editorScene, terrainBrush, eventEmitter])

  const live = useRef({ editorMode, setEditorMode, tabKind: activeTab.kind, isPlayMode, sceneDimension, features })
  live.current = { editorMode, setEditorMode, tabKind: activeTab.kind, isPlayMode, sceneDimension, features }

  // Tab, while the viewport has the keys: the pointer is over it or the last click was in it, and nothing else (a
  // field, a tree, a menu) holds the keyboard. The same test as the viewport's other keys (useViewportKeys.ts).
  useEffect(() => {
    let over = false
    let lastDownInViewport = false
    const viewport = () => viewportRef.current
    const onEnter = () => { over = true }
    const onLeave = () => { over = false }
    const onDown = (e: MouseEvent) => {
      const v = viewport()
      lastDownInViewport = !!v && v.contains(e.target as globalThis.Node)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || isTextEntryEvent(e) || !matchesKey(e, 'toggleEditMode')) return
      const v = viewport()
      const active = document.activeElement
      const free = !active || active === document.body || (!!v && (v.contains(active) || active.contains(v)))
      if (!free || !(over || lastDownInViewport) || document.querySelector('[role="menu"]')) return
      const { editorMode: mode, setEditorMode: set, tabKind, isPlayMode: playing, sceneDimension: dimension, features: f } = live.current
      const next = editModeToggle({ mode, tabKind, isPlayMode: playing, dimension, featureOn: m => f.isOn(featureOfMode(m)) })
      if (!next) return
      // Tab would otherwise move the focus out of the view.
      e.preventDefault()
      set(next)
    }
    const v = viewport()
    v?.addEventListener('mouseenter', onEnter)
    v?.addEventListener('mousemove', onEnter)
    v?.addEventListener('mouseleave', onLeave)
    window.addEventListener('mousedown', onDown, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      v?.removeEventListener('mouseenter', onEnter)
      v?.removeEventListener('mousemove', onEnter)
      v?.removeEventListener('mouseleave', onLeave)
      window.removeEventListener('mousedown', onDown, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [viewportRef])
}
