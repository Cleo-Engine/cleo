import type { ComponentType } from 'react'
import type { AssetSource } from '../assetSources/types'

// Studio's addon contract. An addon is a Studio extension a project turns on in Project ▸ Addons (stored
// in its Project Settings, so it travels with the project, as Godot's editor plugins do). It is loaded only
// while on: its module, and everything that module imports, stays out of Studio until then.
//
// Built-in addons only for now (registry.ts): the contract is what an addon from elsewhere would implement.

/** Where an addon's components go in Studio. */
export type AddonSlotName =
  /** Beside the dock, full height: a side panel (the Claude panel). */
  | 'editorAside'
  /** The top bar's right end, beside the mode selector: a toggle for the addon's panel. */
  | 'topbarRight'
  /** The top bar's status chips. */
  | 'topbarChips'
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
}

/** What an addon is handed when it is turned on. */
export interface AddonContext {
  /** The open project. */
  readonly projectId: string | null
  /** The addon's own settings in the project (Project Settings ▸ addons.settings[id]). */
  readonly settings: unknown
  saveSettings(next: unknown): void
}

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
   * (Claude Code in the agent host) may keep running for the next project. Its slots are unmounted after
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
   * The official mark of the service it is built on, unaltered (addons/logos.tsx): drawn beside its name in
   * Project ▸ Addons, the new-project list and its dock tabs. Sized by its container.
   */
  readonly logo?: ComponentType<{ className?: string }>
  load(): Promise<AddonModule>
}
