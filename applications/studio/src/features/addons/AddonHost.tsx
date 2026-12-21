import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type ReactNode } from 'react'
import { Logger } from 'cleo'
import { useCleoEngine } from '../EngineContext'
import { activeProjectId } from '../../utils/projectScope'
import { addonById } from './registry'
import { activeAddons } from './dependencies'
import { registerAssetSource } from '../assetSources/registry'
import { createAddonFetch } from './addonFetch'
import type { AddonContributions, AddonModule, AddonPanelProps, AddonSlotName, AgentViewProps } from './types'
import { AGENT_PROVIDER_IDS, type AgentProviderId } from '../agentChat/agentDock'

// Runs the project's addons (Project ▸ Addons): loads each one it turns on, activates it, and lays its
// components out in Studio's slots (AddonSlot). One turned off in a running session is deactivated and its
// components unmounted. Waits for the project's stored settings: activating on the defaults first would start
// an addon the project has off. Its dock panels (AddonManifest.panels) are the dock's to place (DockLayout);
// what goes inside them comes from here (useAddonPanel), and so do its asset sources (assetSources/registry). The
// agents the agent addons bring share one Agent window, which Studio docks (useAgents).

type Mounted = { id: string; Component: ComponentType }
const SlotsContext = createContext<Partial<Record<AddonSlotName, Mounted[]>>>({})
const PanelsContext = createContext<ReadonlyMap<string, ComponentType<AddonPanelProps>>>(new Map())

/** The agents of the agent addons that run, and the Agent window, top-bar button and bottom-bar item they hand over. */
export interface RunningAgents {
  /** In the selector's order. */
  readonly providers: readonly AgentProviderId[]
  readonly Panel: ComponentType<AgentViewProps> | null
  readonly Toggle: ComponentType<AgentViewProps> | null
  readonly Status: ComponentType<AgentViewProps> | null
}
const NO_AGENTS: RunningAgents = { providers: [], Panel: null, Toggle: null, Status: null }
const AgentsContext = createContext<RunningAgents>(NO_AGENTS)

export function AddonHost({ children }: { children: ReactNode }) {
  const { projectSettings, projectSettingsReady, setProjectSettings } = useCleoEngine()
  const enabled = projectSettings.addons.enabled
  const [active, setActive] = useState<Record<string, AddonContributions>>({})
  const modules = useRef(new Map<string, AddonModule>())
  // What each running addon registered outside React (its asset sources), taken away when it stops.
  const registrations = useRef(new Map<string, (() => void)[]>())
  const unregister = (id: string) => {
    for (const off of registrations.current.get(id) ?? []) off()
    registrations.current.delete(id)
  }
  const loading = useRef(new Set<string>())
  const settingsRef = useRef(projectSettings.addons.settings)
  settingsRef.current = projectSettings.addons.settings
  // What should be on at this moment: a load that finishes after its addon was turned off again stays off.
  const wanted = useRef(new Set<string>())

  useEffect(() => {
    if (!projectSettingsReady) return
    // Only the addons that can run: one whose requirement is off stays off with it (dependencies.ts).
    const want = new Set(activeAddons(enabled).map(a => a.id))
    wanted.current = want
    for (const id of want) {
      if (modules.current.has(id) || loading.current.has(id)) continue
      const manifest = addonById(id)!
      loading.current.add(id)
      manifest.load()
        .then(async mod => {
          if (!wanted.current.has(id)) return
          const contributions = await mod.activate({
            projectId: activeProjectId(),
            get settings() { return settingsRef.current[id] },
            saveSettings: next => setProjectSettings(prev => ({ ...prev, addons: { ...prev.addons, settings: { ...prev.addons.settings, [id]: next } } })),
            // Its declared hosts through the desktop app (AddonManifest.network), anything else as plain fetch.
            fetch: createAddonFetch(manifest),
          })
          // Turned off (or the project closed) while it was activating: stop it again at once.
          if (!wanted.current.has(id)) {
            Promise.resolve(mod.deactivate?.('off')).catch(() => {})
            return
          }
          modules.current.set(id, mod)
          registrations.current.set(id, (contributions?.assetSources ?? []).map(registerAssetSource))
          setActive(prev => ({ ...prev, [id]: contributions ?? {} }))
        })
        .catch(e => Logger.error(`The ${manifest.name} addon could not start: ${e?.message ?? e}`, 'Addons'))
        .finally(() => loading.current.delete(id))
    }
    for (const [id, mod] of [...modules.current]) {
      if (want.has(id)) continue
      modules.current.delete(id)
      unregister(id)
      Promise.resolve(mod.deactivate?.('off')).catch(e => Logger.warn(`The ${id} addon did not stop cleanly: ${e?.message ?? e}`, 'Addons'))
      setActive(prev => { const { [id]: _gone, ...rest } = prev; return rest })
    }
  }, [enabled, projectSettingsReady, setProjectSettings])

  // The project closing (another one opening in this window, features/projects/projectSwitch.ts), or this
  // module hot-updated in a dev server: every addon it started stops, and one still loading stays off when it
  // lands.
  useEffect(() => () => {
    wanted.current = new Set()
    for (const [id, mod] of [...modules.current]) {
      modules.current.delete(id)
      unregister(id)
      Promise.resolve(mod.deactivate?.('unload')).catch(e => Logger.warn(`The ${id} addon did not stop cleanly: ${e?.message ?? e}`, 'Addons'))
    }
  }, [])

  const slots = useMemo(() => {
    const out: Partial<Record<AddonSlotName, Mounted[]>> = {}
    for (const [id, c] of Object.entries(active))
      for (const [slot, Component] of Object.entries(c.slots ?? {}) as [AddonSlotName, ComponentType][])
        (out[slot] ??= []).push({ id, Component })
    return out
  }, [active])

  const panels = useMemo(() => {
    const out = new Map<string, ComponentType<AddonPanelProps>>()
    for (const [id, c] of Object.entries(active))
      for (const [panelId, Component] of Object.entries(c.panels ?? {})) out.set(`${id}:${panelId}`, Component)
    return out
  }, [active])

  const agents = useMemo((): RunningAgents => {
    const contributed = Object.values(active).flatMap(c => c.agent ? [c.agent] : [])
    if (!contributed.length) return NO_AGENTS
    const providers = AGENT_PROVIDER_IDS.filter(id => contributed.some(a => a.provider === id))
    // Every agent addon hands over the same window, button and bar item; the first one's are taken.
    return { providers, Panel: contributed[0].Panel, Toggle: contributed[0].Toggle, Status: contributed[0].Status }
  }, [active])

  return (
    <SlotsContext.Provider value={slots}>
      <PanelsContext.Provider value={panels}>
        <AgentsContext.Provider value={agents}>{children}</AgentsContext.Provider>
      </PanelsContext.Provider>
    </SlotsContext.Provider>
  )
}

/** The agents that run (their addons are on and loaded), with the Agent window and its top-bar button. */
export function useAgents(): RunningAgents {
  return useContext(AgentsContext)
}

/** The top bar's Agent button, while an agent addon runs. */
export function AgentToggleSlot() {
  const { providers, Toggle } = useAgents()
  return Toggle ? <Toggle providers={providers} /> : null
}

/** The bottom bar's agents (whether each runs, and is working), while an agent addon runs. */
export function AgentStatusSlot() {
  const { providers, Status } = useAgents()
  return Status ? <Status providers={providers} /> : null
}

/** What a running addon renders in its dock panel `panelId`, or undefined while it is off or still loading. */
export function useAddonPanel(addonId: string | undefined, panelId: string | undefined): ComponentType<AddonPanelProps> | undefined {
  const panels = useContext(PanelsContext)
  return addonId && panelId ? panels.get(`${addonId}:${panelId}`) : undefined
}

/** Where the active addons' components for `name` go. */
export function AddonSlot({ name }: { name: AddonSlotName }) {
  const mounted = useContext(SlotsContext)[name] ?? []
  return <>{mounted.map(({ id, Component }) => <Component key={id} />)}</>
}
