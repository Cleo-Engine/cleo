import { lazy, Suspense, useMemo, type ReactNode } from 'react'
import type { ModelNode } from 'cleo'
import { MaterialEditorHost, type MaterialEditorBus, type MaterialEditorVideo } from '@cleo/app-kit/materials/editor/MaterialEditorHost'
import { importAtlasImage } from '../tileset/importAtlas'

// The shader editor brings the code editor with it: loaded when a custom material is first edited, not with Studio.
const CustomMaterialEditor = lazy(() => import('../nodeInspector/propertyEditors/CustomMaterialEditor'))

// Studio's side of the shared material editor (app-kit materials/editor): its UI bus, its texture upload (an image
// registered as Studio registers an atlas, so the texture store keeps its bytes), its custom-shader editor and the
// project's videos, which a texture slot can show (`video:<id>`). Mounted once, under the bus's provider (EngineContext).

export default function StudioMaterialEditorHost({ bus, videos, children }: { bus: MaterialEditorBus; videos?: readonly MaterialEditorVideo[]; children: ReactNode }) {
  const value = useMemo(() => ({
    bus,
    videos,
    upload: async (file: File) => (await importAtlasImage(file, event => bus.emit(event)))?.textureId ?? null,
    renderCustom: (node: ModelNode, submesh: number) => (
      <Suspense fallback={null}><CustomMaterialEditor node={node} submesh={submesh} /></Suspense>
    ),
  }), [bus, videos])
  return <MaterialEditorHost value={value}>{children}</MaterialEditorHost>
}
