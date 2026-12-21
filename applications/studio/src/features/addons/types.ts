import type { ComponentType } from 'react'
import type { AssetSource } from '../assetSources/types'
import type { AgentProviderId } from '../agentChat/agentDock'

// Studio's addon contract. An addon is a Studio extension a project turns on in Project ▸ Addons (stored
// in its Project Settings, so it travels with the project). It is loaded only while on: its module, and
// everything that module imports, stays out of Studio until then.
//
// Studio's own addons (the MCP server, Claude Code, Codex) are listed in registry.ts; every other addon is a folder of
// src/addons, found there by its manifest (src/addons/index.ts) and written against src/addons/api only (see
// docs/studio/writing-addons.md). All of them ship with Studio.

/** Where an addon's components go in Studio. */
export type AddonSlotName =
  /** The bottom bar's items (StudioStatusBar), before Studio's own on its right: the MCP server addon's agent link. */
  | 'statusbar'
  /** Mounted once, rendering nothing: a background service with access to Studio's contexts. */
  | 'background'

/** What an addon's dock panel is handed: whether its tab is the one showing in its group. */
export interface AddonPanelProps {
  readonly active: boolean
}

/** What an activated addon puts into Studio. */
export interface AddonContributions {
  slots?: Partial<Record<AddonSlotName, ComponentType>>
  /**
   * The components of the dock panels its manifest declares (AddonManifest.panels), by panel id. A declared
   * panel without one shows a placeholder.
   */
  panels?: Record<string, ComponentType<AddonPanelProps>>
  /** Online asset libraries it brings (features/assetSources): their browser, drops and downloads. */
  assetSources?: readonly AssetSource[]
  /** The AI agent it brings to the Agent window (AddonManifest.agent). */
  agent?: AgentContribution
}

/** What the Agent window and its top-bar button are handed: the agents whose addons run, in the selector's order. */
export interface AgentViewProps {
  readonly providers: readonly AgentProviderId[]
}

/**
 * An agent for the Agent window, a dock panel Studio keeps (layout/DockLayout.tsx): the agent itself, and the window
 * and top-bar button that show it. Every agent addon hands over the same window and button (agentChat/AgentPanel.tsx),
 * which list all the agents that run; they come from the addon so that they, and the terminals in them, load only
 * while an agent addon is on.
 */
export interface AgentContribution {
  readonly provider: AgentProviderId
  readonly Panel: ComponentType<AgentViewProps>
  readonly Toggle: ComponentType<AgentViewProps>
  /** Its item in the bottom bar: whether it runs, and is working (agentChat/AgentStatus.tsx). */
  readonly Status: ComponentType<AgentViewProps>
}

/** What an addon is handed when it is turned on. */
export interface AddonContext {
  /** The open project. */
  readonly projectId: string | null
  /** The addon's own settings in the project (Project Settings ▸ addons.settings[id]). */
  readonly settings: unknown
  saveSettings(next: unknown): void
  /**
   * `fetch`, except that a URL on one of the hosts its manifest declares (AddonManifest.network) goes through the
   * desktop app, which can reach a server that sends no CORS headers; in a browser such a URL rejects with
   * `SourceUnavailableError`. Any other URL is plain `fetch`.
   */
  fetch(url: string, init?: AddonFetchInit): Promise<Response>
}

/** What `AddonContext.fetch` takes: a GET, cancellable, with headers (as `fetch` takes them). */
export type AddonFetchInit = Pick<RequestInit, 'signal' | 'headers'>

/**
 * Why an addon is stopped:
 * - `off`: turned off in Project ▸ Addons (or an addon it requires was);
 * - `unload`: the project is closing (another one opening in this window), or Studio's own code was
 *   reloaded under it (a dev-server hot update). It is activated again when the next project has it on.
 */
export type AddonStopReason = 'off' | 'unload'

/** An addon's module: what turning it on and off does. */
export interface AddonModule {
  activate(context: AddonContext): AddonContributions | Promise<AddonContributions>
  /**
   * Stopping it: end what it started (a session, a connection). On `unload`, something that outlives the page
   * (an agent in the agent host) may keep running for the next project. Its slots are unmounted after
   * this returns.
   */
  deactivate?(reason: AddonStopReason): void | Promise<void>
}

/** The groups Project ▸ Addons lists addons under (registry.ts ADDON_CATEGORIES). */
export type AddonCategory = 'editor' | 'ai'

/**
 * A dock panel an addon brings. Declared on the manifest, not by the module, so the dock can keep the panel's
 * place (and its tab title) in a stored layout without loading an addon that is off.
 */
export interface AddonPanelSpec {
  /** Unique within the addon. The dock panel's id is `addon:<addon id>:<id>` (layout/addonPanels.ts). */
  readonly id: string
  /** Its tab title, which also names its docs entry in docs/studio/interface.md's panel table. */
  readonly title: string
  /** The docs page its contents are scoped to (docs/<page>.md). */
  readonly docPage: string
  /** Where it opens the first time: tabbed with the Logger (bottom), the Scene tree (left) or the Inspector (right). */
  readonly dock: 'bottom' | 'left' | 'right'
  /** `always` keeps it mounted while another tab shows (its state, and a drag that starts in it). */
  readonly renderer?: 'always'
}

/** An addon as Studio lists it, before it is loaded. */
export interface AddonManifest {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly version: string
  readonly author: string
  /** Which group Project ▸ Addons lists it under. */
  readonly category: AddonCategory
  /** Its docs page (docs/<page>.md). */
  readonly docPage: string
  /** On in a new project unless the new-project dialog says otherwise. */
  readonly defaultOn: boolean
  /** Experimental: it works, but its behaviour may still change between versions. Only a label in Project ▸ Addons. */
  readonly experimental?: boolean
  /** Asked before turning it off while it runs, when that ends something the user would notice. */
  readonly confirmDisable?: string
  /**
   * The addons it runs on (their ids). It is off while any of them is off, and turning one of them off turns it
   * off too (dependencies.ts).
   */
  readonly requires?: readonly string[]
  /** The dock panels it brings while it runs. */
  readonly panels?: readonly AddonPanelSpec[]
  /**
   * The AI agent it brings (AddonContributions.agent): while it runs, the Agent window can be opened and lists it.
   * Declared here so the dock keeps the window's place while the addon's code loads.
   */
  readonly agent?: AgentProviderId
  /**
   * The official mark of the service it is built on, unaltered (its folder's logo, `imageLogo` in addons/api): drawn
   * beside its name in Project ▸ Addons, the new-project list, its dock tabs and its asset browser's credit. Sized by
   * its container.
   */
  readonly logo?: ComponentType<{ className?: string }>
  /** What it reaches over the network that a page cannot (AddonNetwork). */
  readonly network?: AddonNetwork
  load(): Promise<AddonModule>
}

/**
 * Servers an addon reads that send no CORS headers, so a page cannot fetch from them (ambientCG's API). In the
 * desktop app `AddonContext.fetch` reaches them through the app itself (app-kit/desktop/sourceFetch.js): https only,
 * these hosts (and their subdomains) only, never a private address. In a browser they cannot be reached at all.
 */
export interface AddonNetwork {
  /** Host names, e.g. `ambientcg.com`. A subdomain of one is allowed too. */
  readonly hosts: readonly string[]
  /** It cannot work without them: in a browser its panels say it needs the desktop app, and Addons tags it so. */
  readonly desktopOnly?: boolean
}
