import { useMemo } from 'react'
import { assetGraph, assetKey } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { useAssetLibrary } from '../AssetLibraryContext'
import { useAssetGraph } from '../assets/AssetGraphContext'
import { excludedScenesOf } from '../options/projectSettings'
import { publishedStartScene, shipsScene } from '../publish/publishChoices'
import { shippedIdsFromGraph, sourceCredits, type SourceCredit } from './credits'

// The project's credits as Studio shows them before a publish (the Publish window's checks, Project ▸ Credits):
// every downloaded asset, marked by whether the application would ship it, read from the asset graph over the scenes
// that ship (Options ▸ Project ▸ Published application) and every template (a publish bakes them all). The publish
// itself writes CREDITS.txt from the built application's data (credits.ts collectPublishedAssetIds), which is exact.

export function useSourceCredits(): SourceCredit[] {
  const { models, materials, textures, sceneList, mainSceneId, projectSettings } = useCleoEngine()
  const { templates } = useAssetLibrary()
  const { version } = useAssetGraph()
  return useMemo(() => {
    const libs = { models, materials, textures }
    const startId = publishedStartScene(sceneList.map(s => s.id), mainSceneId)
    const excluded = new Set(excludedScenesOf(projectSettings.publish))
    const roots = [
      ...sceneList.filter(s => shipsScene(s.id, startId, excluded)).map(s => assetKey('scene', s.id)),
      ...templates.map(t => assetKey('template', t.id)),
    ]
    return sourceCredits(libs, shippedIdsFromGraph(roots, key => assetGraph.dependencies(key)))
    // `version` moves whenever the graph's edges do.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [models, materials, textures, sceneList, mainSceneId, projectSettings.publish, templates, version])
}
