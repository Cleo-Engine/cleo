import { useEffect, useMemo, useState } from 'react'
import { isControlName } from 'cleo'
import type { FaceNode, Node } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useFace } from './FaceEditorContext'
import { morphNamesOfJson } from '../../utils/faces'
import { faceLinkOf } from '../face/faceAssets'
import { faceBoneChoices, skeletonsUnder } from '../face/faceBones'
import { facePreviewCandidates } from '../face/facePreview'
import FaceProperties, { type FacePreview } from '../face/FaceProperties'
import { NameInput } from '@cleo/app-kit/ui'

// The face tab's Properties: the face's name and its editor (FaceProperties), over the preview character the tab
// tries it on (hooks/useFaceEditor.ts builds it: an editor-owned holder with the character and a Face node set to
// the face). The working copy is FaceEditorContext's; every edit is live on every character using the face.

/** The preview's holder and its Face node in the tab's scene. */
function previewOf(root: Node | null | undefined): { holder: Node; face: FaceNode } | null {
  for (const n of root?.children ?? []) {
    if (!n.isEditorOwned) continue
    const face = n.children.find(c => c.nodeType === 'face') as FaceNode | undefined
    if (face) return { holder: n, face }
  }
  return null
}

export default function FaceTabView() {
  const { editorMode, editorScene, activeTabId, models, rigs, setFacePreviewModel, facePreviewModelId, eventEmitter } = useCleoEngine()
  const { asset, patch } = useFace()
  const [version, setVersion] = useState(0)
  const [looking, setLooking] = useState(false)
  useEffect(() => {
    const bump = () => setVersion(v => v + 1)
    eventEmitter.on('SCENE_CHANGED', bump)
    return () => { eventEmitter.off('SCENE_CHANGED', bump) }
  }, [eventEmitter])

  const found = editorMode === 'face' ? previewOf(editorScene?.root) : null
  const holder = found?.holder ?? null
  const controller = found?.face.controller ?? null
  // The look at the camera stops when the character is swapped or the tab left.
  useEffect(() => { setLooking(false) }, [holder])
  useEffect(() => {
    if (!controller) return
    controller.lookAt(looking && editorScene?.activeCamera ? editorScene.activeCamera : null)
  }, [controller, looking, editorScene])

  const preview = useMemo((): FacePreview | null => {
    if (!asset || !holder) return null
    const candidates = facePreviewCandidates(asset.id, models, rigs, asset)
    // The preview's morphs (all of it Studio's own, so walked here rather than through morphModelsOf), and those of
    // every model that follows the face.
    const names = new Set<string>()
    const collect = (n: Node) => {
      for (const m of (n as { morphState?: { names: readonly string[] } | null }).morphState?.names ?? []) names.add(m)
      n.children.forEach(collect)
    }
    collect(holder)
    for (const m of models) if (faceLinkOf(m) === asset.id) for (const n of morphNamesOfJson(m.nodeJson)) names.add(n)
    const clips = new Set<string>()
    const walk = (n: Node) => {
      const anims = (n as { model?: { animations?: { name: string; curves?: { name: string }[] }[] } }).model?.animations
      for (const a of anims ?? []) if (a.curves?.some(c => isControlName(c.name))) clips.add(a.name)
      n.children.forEach(walk)
    }
    walk(holder)
    // The normal maps of the preview's parts with morphs: what a face's wrinkle maps can go over (the head's).
    const normals = new Set<string>()
    const maps = (n: Node) => {
      const m = n as { morphState?: unknown; model?: { materials?: { textures?: Map<string, string> }[] } }
      if (m.morphState) for (const mat of m.model?.materials ?? []) { const id = mat.textures?.get('normalMap'); if (id) normals.add(id) }
      n.children.forEach(maps)
    }
    maps(holder)
    return {
      controller,
      characters: candidates.map(m => ({ id: m.id, name: m.name })),
      character: facePreviewModelId(activeTabId) ?? null,
      choose: id => setFacePreviewModel(activeTabId, id),
      morphNames: [...names].sort((a, b) => a.localeCompare(b)),
      bones: faceBoneChoices(skeletonsUnder(holder), asset.look?.bones),
      clips: [...clips].sort(),
      normalMaps: [...normals],
      lookingAtCamera: looking,
      lookAtCamera: setLooking,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset, holder, controller, models, rigs, activeTabId, looking, version])

  if (editorMode !== 'face' || !asset) return null
  return (
    <div className='flex flex-col'>
      <div className='p-2'>
        <NameInput value={asset.name} title="The face's name" validate={n => (n.trim() ? null : 'A face needs a name')}
                   onCommit={name => patch(f => ({ ...f, name }), { label: 'Rename face' })} />
      </div>
      <FaceProperties face={asset} preview={preview} onEdit={(next, label) => patch(next, { label, coalesce: true })} />
    </div>
  )
}
