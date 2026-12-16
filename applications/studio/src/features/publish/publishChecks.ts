// What the publish window (PublishSettingsModal) says about the project's published-application settings before a
// publish: an error stops it, a warning or a note is for the developer to read. Pure, so the tests read the same rules
// the window shows. Each line says what the application will do, the way the build decides it (publishChoices.ts,
// MenuBar's runPublish, the desktop shell's fallbacks), not only what is wrong.

import { licenseChecks, type SourceCredit } from '../assetSources/credits'
import { iconWarnings } from './gameIcons'
import { publishedStartScene } from './publishChoices'
import {
  cleanGameVersion, excludedScenesOf, publishGraphicsOf, resolveAppId, resolveGameName, type ProjectSettings,
} from '../options/projectSettings'

/** Where a publish goes: Project ▸ Publish ▸ Web (HTML), Desktop (Electron) or Desktop installer. */
export type PublishTarget = 'web' | 'desktop' | 'installer'

export type PublishCheckSeverity = 'error' | 'warning' | 'info'

export interface PublishCheck {
  severity: PublishCheckSeverity
  message: string
}

/** The icon image as the window has read it: none chosen, gone from the project, still decoding, or its size. */
export type PublishIconState =
  | { state: 'none' }
  | { state: 'missing' }
  | { state: 'loading' }
  | { state: 'ready'; width: number; height: number }

export interface PublishCheckInput {
  target: PublishTarget
  /** The project's scenes. */
  scenes: readonly { id: string; name: string }[]
  /** Whether a scene is open in Studio: a publish starts from it (runPublish's "No scene to publish"). */
  hasOpenScene: boolean
  mainSceneId: string
  settings: ProjectSettings
  projectName: string
  scripts: readonly { name: string; source: string }[]
  templates: readonly { id: string; name: string }[]
  /** The graphics API this Studio runs on, which "Same as Studio" publishes with. */
  editorBackend: 'webgpu' | 'webgl2'
  icon: PublishIconState
  /**
   * The downloaded assets of the project (features/assetSources/credits.ts), marked by whether the application ships
   * them: their licenses' limits, and the CREDITS.txt the publish writes.
   */
  sourceCredits?: readonly SourceCredit[]
}

/** The version a desktop build is given when the project's is not one (app-kit/desktop/main.js). */
export const FALLBACK_GAME_VERSION = '1.0.0'

const isDesktop = (target: PublishTarget) => target !== 'web'

/**
 * The scene names and ids a script loads by a literal: `App.loadScene('Crypt')`, with any quotes. A name built at
 * runtime is not found, so this is a hint, never a guarantee.
 */
export function scenesLoadedBy(source: string): string[] {
  const out = new Set<string>()
  const re = /loadScene\(\s*(['"`])([^'"`$\\]+)\1/g
  for (let m = re.exec(source); m; m = re.exec(source)) out.add(m[2].trim())
  return [...out]
}

/** Every check, errors first, then warnings, then notes. */
export function checkPublishSettings(input: PublishCheckInput): PublishCheck[] {
  const { target, scenes, settings } = input
  const out: PublishCheck[] = []
  const error = (message: string) => out.push({ severity: 'error', message })
  const warning = (message: string) => out.push({ severity: 'warning', message })
  const info = (message: string) => out.push({ severity: 'info', message })

  // Start: the application needs a scene, and starts in the main one or else the first.
  if (scenes.length === 0 || !input.hasOpenScene) error('The project has no scene open to publish.')
  const startId = publishedStartScene(scenes.map(s => s.id), input.mainSceneId)
  if (scenes.length > 0 && !scenes.some(s => s.id === input.mainSceneId)) {
    const first = scenes.find(s => s.id === startId)
    warning(`No start scene is set: the application starts in "${first?.name ?? 'the first scene'}".`)
  }

  // Scenes left out that a script still loads by name or id.
  const excluded = new Set(excludedScenesOf(settings.publish))
  const leftOut = scenes.filter(s => s.id !== startId && excluded.has(s.id))
  if (leftOut.length > 0) {
    for (const script of input.scripts) {
      for (const wanted of scenesLoadedBy(script.source)) {
        const scene = leftOut.find(s => s.name === wanted || s.id === wanted)
        if (scene) warning(`The script "${script.name}" loads "${scene.name}", which is left out of the published application.`)
      }
    }
  }

  // Autoloads whose template is gone: the application skips them.
  const missingAutoloads = (settings.autoloads ?? []).filter(id => !input.templates.some(t => t.id === id)).length
  if (missingAutoloads > 0)
    warning(missingAutoloads === 1 ? 'An autoload\'s template is gone: the application skips it.' : `${missingAutoloads} autoloads' templates are gone: the application skips them.`)

  // What it runs on.
  const chosen = publishGraphicsOf(settings.publish)
  const runsOn = chosen === 'editor' ? input.editorBackend : chosen
  if (target === 'web' && runsOn === 'webgpu' && settings.publish.webgl2Fallback === false)
    warning('The application runs on WebGPU with no WebGL 2 fallback: a player whose browser or graphics card has no WebGPU cannot run it.')

  // Who it is.
  if (isDesktop(target) && !cleanGameVersion(settings.identity.version))
    warning(`"${settings.identity.version}" is not a version: the application ships as ${FALLBACK_GAME_VERSION}.`)
  const icon = input.icon
  if (icon.state === 'missing') warning('The icon image has no data in this project: the application keeps the default icon.')
  else if (icon.state === 'ready') for (const message of iconWarnings(icon.width, icon.height)) warning(message)
  else if (icon.state === 'none' && isDesktop(target)) info('No icon is set: the application uses the default icon.')

  // Online play.
  const net = settings.netsync
  if (net.enabled && net.playerTemplate && !input.templates.some(t => t.name === net.playerTemplate))
    warning(`Online play's player template "${net.playerTemplate}" is gone: joining players get the level's own player characters.`)
  if (net.enabled && !net.allocator.trim())
    info('Online play has no allocator: the published page joins only a host named in its address (?join=…).')

  // Downloaded assets: licenses that limit what the application may be, and the credits it carries.
  if (input.sourceCredits) out.push(...licenseChecks(input.sourceCredits))

  // Notes on what a publish fills in.
  const name = resolveGameName(settings, input.projectName)
  if (!settings.publish.title.trim()) info(`No title is set: the application is called "${name || 'Cleo Game'}".`)
  if (isDesktop(target) && !settings.identity.appId.trim())
    info(`No app id is set: this publish fixes it as ${resolveAppId(settings, input.projectName)}.`)

  const rank: Record<PublishCheckSeverity, number> = { error: 0, warning: 1, info: 2 }
  return out.sort((a, b) => rank[a.severity] - rank[b.severity])
}

/** Whether the checks let a publish go ahead: no error among them. */
export const publishAllowed = (checks: readonly PublishCheck[]): boolean => !checks.some(c => c.severity === 'error')
