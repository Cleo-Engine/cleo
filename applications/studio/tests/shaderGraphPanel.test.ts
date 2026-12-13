import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'

// The Shader Graph is up only while a material tab shows a custom material: a built-in shading model has no graph.
// Source-text checks, as debuggerPanelVisibility.test.ts: importing DockLayout pulls in Monaco.

const dock = readFileSync(join(__dirname, '../src/features/layout/DockLayout.tsx'), 'utf-8').replace(/\r\n/g, '\n')

describe('the Shader Graph panel', () => {
  it('follows whether the preview wears a custom material, live', () => {
    expect(dock).toContain("(node as ModelNode).model?.material instanceof CustomMaterial)")
    expect(dock).toContain("eventEmitter.on('SCENE_CHANGED', update);")
    expect(dock).toContain("const previewIsCustom = usePreviewIsCustom(editorMode === 'material');")
  })

  it('closes for a built-in material and comes back beside the preview for a custom one, alone', () => {
    const effect = dock.slice(dock.indexOf('// The Shader Graph only for a custom material'), dock.indexOf('// Remember which bottom tab'))
    expect(effect).toContain("if (!api || editorMode !== 'material' || isPlayMode || previewIsCustom === null) return;")
    expect(effect).toContain("if (!previewIsCustom) panel?.api.close();")
    expect(effect).toContain("position: { referencePanel: 'viewport', direction: 'right' },")
  })
})
