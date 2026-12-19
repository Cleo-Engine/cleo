import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { panelDocPage, panelTitle, MODE_PANEL_TITLES } from '../src/features/layout/panelTitles'
import { folderOfAsset, registerVfsView } from '../src/utils/vfsPlacements'

// The model tab's Parts (the user's ask, 2026-12-10: picking sub-meshes and making models of them easier): the Scene
// panel's place holds the Parts tree, the viewport picks parts and hands its keys to them, a sub-mesh has no gizmo,
// and the old Parts card in Properties is gone.

const read = (...p: string[]) => readFileSync(join(__dirname, '..', 'src', ...p), 'utf8')

describe('the Parts panel', () => {
  const DOCK = read('features', 'layout', 'DockLayout.tsx')

  it('is the Scene panel in a model tab, titled Parts and documented with models', () => {
    expect(panelTitle('scene', 'model')).toBe('Parts')
    expect(panelTitle('scene', 'scene')).toBe('Scene')
    expect(MODE_PANEL_TITLES).toContain('Parts')
    expect(panelDocPage('scene', 'model')).toBe('studio/models-and-materials')
    expect(read('features', 'layout', 'panels.tsx')).toContain("if (editorMode === 'model') return <SidePanel scroll={false}><ModelPartsTree /></SidePanel>;")
  })

  it('is no longer hidden in model mode, and only the stored Model tree is rebuilt', () => {
    expect(DOCK).toMatch(/case 'model':\s+hide\(\.\.\.ADD_PANELS, 'scripts'\);/)
    expect(Number(/const LAYOUT_VERSION = (\d+)/.exec(DOCK)?.[1])).toBeGreaterThanOrEqual(37)
    expect(DOCK).toContain('if (version >= 32 && version < 37) delete saved.layouts.model;')
    expect(DOCK).toContain('if (version === 36 || version === 37) return saved.layouts;')
  })

  it('replaces the Parts card of the model inspector', () => {
    expect(read('features', 'models', 'ModelInspector.tsx')).not.toContain('ModelPartsSection')
    expect(() => read('features', 'models', 'ModelPartsSection.tsx')).toThrow()
  })
})

describe('the viewport in a model tab', () => {
  const VIEW = read('features', 'EngineViewport.tsx')

  it('hands its click, right-click and keys to the parts', () => {
    expect(VIEW).toContain("if (editorMode === 'model') { modelPartsRef.current?.click(event); return; }")
    expect(VIEW).toContain("if (editorMode === 'model') { modelPartsRef.current?.contextMenu(event); return; }")
    expect(VIEW).toContain("parts: editorMode === 'model' ? modelPartKeys : undefined,")
    expect(VIEW).toContain('<ModelPartsViewport viewportRef={viewportRef} handlers={modelPartsRef} />')
  })

  it('boxes parts with Ctrl+drag, as the scene boxes nodes', () => {
    expect(VIEW).toContain("(editorMode === 'scene' || editorMode === 'template' || editorMode === 'model') && (!isPlayMode || isSimulating)) {")
    expect(VIEW).toContain("if (editorMode === 'model') { modelPartsRef.current?.boxSelect(viewProj, rect.width, rect.height, screenBox); setDragStartPos(null); return; }")
  })

  it('shows no gizmo while a sub-mesh is selected', () => {
    // (and none while an Instanced Model's placing tool is on, nor on a locked part of a placed template selected by a
    // second click into it; on selected instances it hangs on their proxy)
    expect(VIEW).toContain('selectedNodeId={editingShape || partGizmoOff || instanceToolNode || lockedPart ? null : (instanceGizmo.proxyId ?? pivotProxyId ?? selectedNode)}')
  })

  it('reads a selection made elsewhere back into parts, letting its own through', () => {
    const CTX = read('features', 'EngineContext.tsx')
    expect(CTX).toMatch(/if \(pinned && !isApplyingParts\(\)\) \{/)
    expect(CTX).toContain('renderer.setSelectedParts(outline.parts, outline.primary);')
    expect(CTX).toContain('renderer.setHoveredPart(')
  })
})

describe('a model saved from parts', () => {
  it('is filed beside the model it came from, when the explorer has indexed that one', () => {
    registerVfsView({ folders: () => [], landing: () => '/', folderOf: (kind, id) => (kind === 'model' && id === 'car' ? '/Models/Car' : undefined) })
    expect(folderOfAsset('model', 'car')).toBe('/Models/Car')
    expect(folderOfAsset('model', 'other')).toBeUndefined()
    registerVfsView(null)
    expect(folderOfAsset('model', 'car')).toBeUndefined()
  })
})
