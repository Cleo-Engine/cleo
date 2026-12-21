import React, { useEffect, useState } from 'react'
import { Select } from '@cleo/app-kit/ui'
import { FLOATING_TOOLBAR_CLASS, ToolbarDivider, ToolbarIconButton } from '../../components/ToolGrid'
import { editorPrefsStore, useEditorPrefs } from '../options/editorPrefs'
import { useCleoEngine } from '../EngineContext'
import { subscribePanelSelection } from '../sceneInspector/panelSelection'
import { UI_FRAME_PRESETS, VIEWPORT_FRAME, hasSafeArea, type UIFramePreset } from './uiFrame'
import { uiFrameStore, useUIFrameView } from './uiFrameStore'
import { uiAuthoring, useUIAuthoring } from './uiAuthoring'
import { alignUI, arrangeTargets, distributeUI } from './uiArrange'
import type { AlignEdge } from './uiSelectionOps'
import {
  AlignBottomIcon, AlignCenterXIcon, AlignCenterYIcon, AlignLeftIcon, AlignRightIcon, AlignTopIcon, DistributeXIcon,
  DistributeYIcon, FitIcon, PreviewInteractIcon, SafeAreaIcon, ZoomInIcon, ZoomOutIcon,
} from './uiEditorIcons'

// UI mode's floating bar: the screen the UI is laid out for, its safe area and the frame's zoom; the pointer preview;
// and, with elements selected, align and distribute. Ctrl+wheel zooms about the cursor and the middle button pans,
// over the viewport; the arrows nudge, H hides in the editor only.

const ALIGN: { edge: AlignEdge; title: string; icon: (p: React.SVGProps<SVGSVGElement>) => React.ReactElement }[] = [
  { edge: 'left', title: 'Align left edges', icon: AlignLeftIcon },
  { edge: 'centerX', title: 'Align centres across', icon: AlignCenterXIcon },
  { edge: 'right', title: 'Align right edges', icon: AlignRightIcon },
  { edge: 'top', title: 'Align top edges', icon: AlignTopIcon },
  { edge: 'centerY', title: 'Align middles', icon: AlignCenterYIcon },
  { edge: 'bottom', title: 'Align bottom edges', icon: AlignBottomIcon },
]

export default function UIFrameToolbar({ frame }: { frame: UIFramePreset | null }) {
  const prefs = useEditorPrefs()
  const view = useUIFrameView()
  const authoring = useUIAuthoring()
  const { editorScene, selectedNode, editorMode, editingTemplate, eventEmitter, projectSettings } = useCleoEngine()
  const locales = projectSettings.strings?.locales ?? []
  const [, setTick] = useState(0)
  useEffect(() => subscribePanelSelection(() => setTick(t => t + 1)), [])
  const targets = arrangeTargets(editorScene, selectedNode, editorMode, editingTemplate)
  const zoomBy = (factor: number) => uiFrameStore.set({ ...view, zoom: view.zoom * factor })
  const alignTitle = (t: string) => `${t} ${targets.length > 1 ? 'of the selection' : 'to the parent'}`

  return (
    <div data-cleo-overlay className={`${FLOATING_TOOLBAR_CLASS} pointer-events-auto`} onMouseDown={e => e.stopPropagation()}>
      <Select className='w-56' value={prefs.uiFrame} title='The screen the UI is laid out for while you edit it'
        onChange={e => { editorPrefsStore.set({ uiFrame: e.target.value }); uiFrameStore.fit() }}>
        <option value={VIEWPORT_FRAME}>Viewport</option>
        {UI_FRAME_PRESETS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </Select>
      {frame && <>
        <ToolbarIconButton active={prefs.uiSafeArea} disabled={!hasSafeArea(frame)}
          title={hasSafeArea(frame) ? 'Safe area: what a notch, a home bar or a TV\'s overscan may cover' : 'This screen has no safe area'}
          onClick={() => editorPrefsStore.set({ uiSafeArea: !prefs.uiSafeArea })}><SafeAreaIcon /></ToolbarIconButton>
        <ToolbarDivider />
        <ToolbarIconButton active={false} title='Zoom out (Ctrl+wheel)' onClick={() => zoomBy(1 / 1.25)}><ZoomOutIcon /></ToolbarIconButton>
        <span className='min-w-[3rem] text-center text-ui-xs tabular-nums text-muted' title='Zoom, against the frame fitted in the view'>
          {Math.round(view.zoom * 100)}%
        </span>
        <ToolbarIconButton active={false} title='Zoom in (Ctrl+wheel)' onClick={() => zoomBy(1.25)}><ZoomInIcon /></ToolbarIconButton>
        <ToolbarIconButton active={false} title='Fit the frame in the view (middle-drag pans)' onClick={() => uiFrameStore.fit()}><FitIcon /></ToolbarIconButton>
      </>}
      <ToolbarDivider />
      <Select className='w-24' value={prefs.uiLocale} title='The language the UI is shown in while you edit it, and Play starts in (Options, Project, Text). Pseudo: every text accented and a third longer, to see what a longer language would cut off'
        onChange={e => editorPrefsStore.set({ uiLocale: e.target.value })}>
        <option value=''>{locales[0] ?? 'Default'}</option>
        {locales.slice(1).map(l => <option key={l} value={l}>{l}</option>)}
        <option value='pseudo'>Pseudo</option>
      </Select>
      <ToolbarIconButton active={authoring.preview}
        title='Preview the pointer: buttons light up and press as in the application, and a click selects nothing (no script runs)'
        onClick={() => uiAuthoring.setPreview(!authoring.preview)}><PreviewInteractIcon /></ToolbarIconButton>
      {authoring.hidden.size > 0 && (
        <button type='button' className='rounded border border-warning px-1.5 py-0.5 text-ui-xs text-warning hover:bg-warning/10'
          title='Elements hidden in the editor only (H): the application still shows them. Click, or Alt+H, to show them again.'
          onClick={() => uiAuthoring.showAll()}>{authoring.hidden.size} hidden</button>
      )}
      {targets.length > 0 && !authoring.preview && <>
        <ToolbarDivider />
        {ALIGN.map(a => (
          <ToolbarIconButton key={a.edge} active={false} title={alignTitle(a.title)}
            onClick={() => alignUI(eventEmitter, targets, a.edge)}><a.icon /></ToolbarIconButton>
        ))}
        {targets.length > 2 && <>
          <ToolbarIconButton active={false} title='Distribute across: equal gaps, the outer two staying'
            onClick={() => distributeUI(eventEmitter, targets, 'x')}><DistributeXIcon /></ToolbarIconButton>
          <ToolbarIconButton active={false} title='Distribute down: equal gaps, the outer two staying'
            onClick={() => distributeUI(eventEmitter, targets, 'y')}><DistributeYIcon /></ToolbarIconButton>
        </>}
      </>}
    </div>
  )
}
