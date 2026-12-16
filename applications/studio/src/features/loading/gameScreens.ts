import {
  Logger, addScriptModuleSources, resolveScriptModule, setBaseScreenStyle, setBaseStartCards, setGameIdentity,
  setImageResolver, setScreenAssets, type LoadingScreenStyle, type SplashCard,
} from 'cleo'
import type { TextureAsset } from '../../utils/textureAssets'
import type { ScriptAsset } from '../../utils/scripts'
import { splashOf, splashScreenSpec, type ProjectSettings } from '../options/projectSettings'
import { textureSourceBlob } from '../publish/gameIcons'
import { startupModule } from '../publish/buildMultiSceneGameData'

// The application's loading screens and startup script as Studio's Play runs them (the engine's src/core/screens): the
// application's name and version, the project's Splash and loading settings, Cleo's logo from Studio's own brand/, and
// texture ids read from the project. Play in the viewport has no start-up phase, so it plays no intro cards and
// shows no start-up splash; App.loadScene's screens and whatever the startup script sets are as in the application.

/** Object URLs made for the last session's images, revoked when the next one starts. */
let imageUrls = new Map<string, string>()

/** Studio's own copy of Cleo's logo and of the brand typeface, as the application's loading screens show them. */
export function studioLogoFiles(): { logo: string; logoPixels: string; font: string } {
  const base = import.meta.env.BASE_URL
  return { logo: `${base}brand/logo.png`, logoPixels: `${base}brand/logo-pixel.png`, font: `${base}brand/outfit.ttf` }
}

/** Point the engine's loading screens at this project for a Play session. Call after resetScriptModules. */
export function installGameScreens(
  settings: ProjectSettings, game: { name: string; version: string }, textures: readonly TextureAsset[],
): void {
  for (const url of imageUrls.values()) URL.revokeObjectURL(url)
  imageUrls = new Map()
  const urls = imageUrls
  setGameIdentity(game)
  setScreenAssets(studioLogoFiles())
  const spec = splashScreenSpec(splashOf(settings))
  setBaseScreenStyle(spec.style as LoadingScreenStyle)
  setBaseStartCards(spec.cards as SplashCard[], { madeWithCleo: spec.madeWithCleo })
  setImageResolver(async id => {
    const known = urls.get(id)
    if (known) return known
    const blob = await textureSourceBlob(id, textures)
    if (!blob || urls !== imageUrls) return null
    const url = URL.createObjectURL(blob)
    urls.set(id, url)
    return url
  })
}

/**
 * Run the project's startup script (Options ▸ Project ▸ Published application ▸ Splash and loading), as an application
 * does when it starts: its module and its imports registered, then evaluated. A script that throws is reported and
 * skipped, as the application skips it. Returns whether one ran.
 */
export function runStartupScript(
  settings: ProjectSettings, scriptAssets: readonly ScriptAsset[], scriptPaths: ReadonlyMap<string, string>,
): boolean {
  const assetId = splashOf(settings).startupScript
  if (!assetId) return false
  const startup = startupModule(assetId, scriptAssets, scriptPaths)
  if (!startup) {
    Logger.warn('The startup script (Options ▸ Project ▸ Published application ▸ Splash and loading) is not in the project any more: the application starts without it.', 'Script')
    return false
  }
  addScriptModuleSources(startup.modules)
  try {
    resolveScriptModule(startup.id)
    return true
  } catch (e) {
    Logger.error(`The startup script ${startup.id} failed, so the application starts without it: ${e instanceof Error ? e.message : String(e)}`, 'Script')
    return false
  }
}
