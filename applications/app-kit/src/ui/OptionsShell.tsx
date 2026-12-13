import React, { createContext, useContext, useSyncExternalStore } from 'react'
import { cn } from './'

// What every Options panel shares. Its sections are docked inside it (layout/OptionsDock.tsx); one store remembers
// each panel's current section for the session, which is also how something outside a panel brings a section up
// (setOptionsPage). A section page fills its dock panel with OptionsPageBody.

type Nav = Record<string, string>
let nav: Nav = {}
const listeners = new Set<() => void>()
const navStore = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } },
  get: () => nav,
  set(panel: string, page: string) {
    if (nav[panel] === page) return
    nav = { ...nav, [panel]: page }
    listeners.forEach(l => l())
  },
}

/** Turn a given Options panel to a page from outside it (Studio's Play layout opening Performance). */
export function setOptionsPage(panel: string, page: string): void { navStore.set(panel, page) }

/** The page a given Options panel is on, outside React. */
export function optionsPageOf(panel: string): string | undefined { return navStore.get()[panel] }

/** Hear every change of any panel's page (OptionsDock brings the asked-for section up). */
export function subscribeOptionsPages(listener: () => void): () => void { return navStore.subscribe(listener) }

/** The page a given Options panel shows. */
export function useOptionsPage<T extends string>(panel: string, fallback: T): [T, (page: T) => void] {
  const current = useSyncExternalStore(navStore.subscribe, navStore.get)
  return [(current[panel] as T) ?? fallback, (page: T) => navStore.set(panel, page)]
}

/** One page (a section tab). `doc` names its entry in docs/studio/options.md, which is the tab's hover card. */
export interface OptionsPage<T extends string> { value: T; label: string; title?: string; doc?: string }

/** A scrolling page of option sections, filling the panel's width like the project's Input page. */
export function OptionsPageBody({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('h-full overflow-y-auto p-3 text-ui text-fg', className)}>
      <div className='w-full'>{children}</div>
    </div>
  )
}

/** Label column wide enough for option names ("Max physics substeps") at the ui size. */
export const OPTION_LABEL = 'w-[150px]'

/**
 * Whether the section around a component is on screen: its tab is the one up in its group, and its Options panel is
 * the one up in Studio's dock. A section behind another tab stays MOUNTED (dockview detaches a hidden tab's DOM, not
 * its React tree), so anything that costs while shown (Performance's sampling) or that something else follows (the
 * Input page's touch-control preview) reads this. Outside an OptionsDock (the publish window) it is true.
 */
export const OptionSectionVisibleContext = createContext(true)

/** True while the calling component's Options section is on screen (OptionSectionVisibleContext). */
export function useOptionSectionVisible(): boolean { return useContext(OptionSectionVisibleContext) }

// Which option pages are on screen right now: a page marks itself while its section is on screen, so something
// outside the panel (the viewport's touch-control preview) can follow it.
let shown: ReadonlySet<string> = new Set()
const shownListeners = new Set<() => void>()
const shownStore = {
  subscribe(l: () => void) { shownListeners.add(l); return () => { shownListeners.delete(l) } },
  get: () => shown,
  set(id: string, on: boolean) {
    if (shown.has(id) === on) return
    const next = new Set(shown)
    if (on) next.add(id); else next.delete(id)
    shown = next
    shownListeners.forEach(l => l())
  },
}

/** Mark an option page as on screen while the calling component is mounted and its section is on screen. */
export function useMarkOptionPageShown(id: string): void {
  const visible = useOptionSectionVisible()
  React.useEffect(() => {
    if (!visible) return
    shownStore.set(id, true)
    return () => shownStore.set(id, false)
  }, [id, visible])
}

/** True while the given option page is on screen. */
export function useOptionPageShown(id: string): boolean {
  return useSyncExternalStore(shownStore.subscribe, () => shownStore.get().has(id))
}
