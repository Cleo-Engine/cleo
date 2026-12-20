import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DockviewApi, IDockviewPanelHeaderProps, IDockviewPanelProps } from 'dockview-react';
import { DockShell } from './DockShell';
import {
  OptionSectionVisibleContext, optionsPageOf, setOptionsPage, subscribeOptionsPages, type OptionsPage,
} from '../ui/OptionsShell';
import { DocHover } from '../ui/DocTooltip';
import { useDocEntry } from '../docs/DocScope';
import { useDocTargetRef } from '../docs/docTargets';
import {
  OPTIONS_DOCK_VERSION, clearOptionsDockKeys, optionsDockKey, sectionDiff, sectionPanelId, sectionValueOf,
} from './optionsDockModel';

export { OPTIONS_DOCK_VERSION, optionsDockKey, sectionDiff, sectionPanelId, sectionValueOf };

// An Options panel's sections (General, Publishing, NetSync, …) as a dock of their own inside the panel:
// tabs the user can stack, split side by side or one above the other, or float, but only within this panel. Its
// arrangement is kept per panel on this machine. The dock and the panel's page store (ui/OptionsShell.tsx) follow each
// other: bringing a section up sets the panel's page, and setOptionsPage from outside (the command palette, Play's
// Performance pin) brings that section up.
//
// dockview refuses a drag from one dock into another (a drag names the dock it came from), and DockShell refuses any
// such drop again, so a section never leaves its panel and Studio's panels never land among the sections.

/** One section: a page of the panel and what it shows. */
export interface OptionsSection<T extends string = string> extends OptionsPage<T> {
  render: () => ReactNode;
}

const resetListeners = new Set<() => void>();

/**
 * Forget every Options panel's arrangement, and lay the open ones out again from their defaults: part of Studio's
 * Reset Layout.
 */
export function resetOptionsDocks(): void {
  try { clearOptionsDockKeys(localStorage); } catch { /* storage unavailable: the open docks still rebuild */ }
  resetListeners.forEach(l => l());
}

interface DockState { sections: ReadonlyMap<string, OptionsSection>; visible: boolean }
const DockStateContext = createContext<DockState | null>(null);

type SectionParams = { value: string; doc?: string };

/** Whether this panel is the tab up in its group (as Studio's useIsSelectedTab reads it, for the same reasons). */
function useSelectedTab(api: IDockviewPanelProps['api']): boolean {
  const [selected, setSelected] = useState(() => api.group?.activePanel?.id === api.id);
  useEffect(() => {
    const sync = () => setSelected(api.group?.activePanel?.id === api.id);
    sync();
    const subscriptions = [api.onDidActiveChange(sync), api.onDidVisibilityChange(sync), api.onDidGroupChange(sync)];
    return () => subscriptions.forEach(s => s.dispose());
  }, [api]);
  return selected;
}

function SectionPanel(props: IDockviewPanelProps<SectionParams>) {
  const state = useContext(DockStateContext);
  const selected = useSelectedTab(props.api);
  const section = state?.sections.get(props.params?.value ?? '');
  if (!state || !section) return null;
  return (
    <OptionSectionVisibleContext.Provider value={state.visible && selected}>
      <div className='h-full w-full overflow-hidden bg-surface-raised'>{section.render()}</div>
    </OptionSectionVisibleContext.Provider>
  );
}

// A section's tab: its name, as every dock tab shows its panel's, with the section's docs entry as its card.
function SectionTab(props: IDockviewPanelHeaderProps<SectionParams>) {
  const title = props.api.title ?? '';
  const entry = useDocEntry(title, props.params?.doc);
  // The whole tab answers What's This? / F1, its padding included, not only the title text.
  const targetRef = useDocTargetRef<HTMLDivElement>(entry);
  return (
    <div ref={targetRef} className='flex items-center h-full px-2 text-ui-sm whitespace-nowrap select-none'>
      <DocHover entry={entry}>{title}</DocHover>
    </div>
  );
}

const COMPONENTS = { section: SectionPanel };

function addSection(api: DockviewApi, panel: string, section: OptionsSection, reference: string | undefined) {
  api.addPanel<SectionParams>({
    id: sectionPanelId(panel, section.value), component: 'section', title: section.label,
    params: { value: section.value, doc: section.doc },
    ...(reference ? { position: { referencePanel: reference, direction: 'within' as const } } : {}),
    inactive: true,
  });
}

export interface OptionsDockProps {
  /** The panel's page-store key ('engine', 'editor', 'project'), and its sections' id prefix. */
  panel: string;
  /** Its sections, in the order a fresh panel tabs them. */
  sections: OptionsSection[];
  /** Whether the panel itself is on screen (its tab is the one up in Studio's dock). */
  visible?: boolean;
}

/** An Options panel's sections, docked inside it. */
export function OptionsDock({ panel, sections, visible = true }: OptionsDockProps) {
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const rebuild = () => setGeneration(g => g + 1);
    resetListeners.add(rebuild);
    return () => { resetListeners.delete(rebuild); };
  }, []);

  const byValue = useMemo(() => new Map(sections.map(s => [s.value, s])), [sections]);
  const state = useMemo<DockState>(() => ({ sections: byValue, visible }), [byValue, visible]);
  // The latest sections, for the dock callbacks that outlive this render.
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;
  const subscriptionsRef = useRef<(() => void)[]>([]);
  const unsubscribe = () => { subscriptionsRef.current.forEach(off => off()); subscriptionsRef.current = []; };
  useEffect(() => unsubscribe, []);

  const buildDefault = useCallback((api: DockviewApi) => {
    const [first, ...rest] = sectionsRef.current;
    if (!first) return;
    addSection(api, panel, first, undefined);
    for (const section of rest) addSection(api, panel, section, sectionPanelId(panel, first.value));
    api.getPanel(sectionPanelId(panel, first.value))?.api.setActive();
  }, [panel]);

  const onReady = useCallback((api: DockviewApi) => {
    // A stored arrangement from before a section was added gains it beside the first one; a retired one goes.
    const wanted = sectionsRef.current.map(s => sectionPanelId(panel, s.value));
    const { add, remove } = sectionDiff(api.panels.map(p => p.id), wanted);
    for (const id of remove) api.getPanel(id)?.api.close();
    for (const id of add) {
      const section = sectionsRef.current.find(s => sectionPanelId(panel, s.value) === id)!;
      addSection(api, panel, section, api.panels[0]?.id);
    }
    // Renamed sections keep their place under their new name, and their help follows the docs' new heading.
    for (const section of sectionsRef.current) {
      const p = api.getPanel(sectionPanelId(panel, section.value));
      if (!p) continue;
      if (p.title !== section.label) p.api.setTitle(section.label);
      if ((p.params as SectionParams | undefined)?.doc !== section.doc) p.api.updateParameters({ value: section.value, doc: section.doc });
    }

    // The page asked for before the panel opened (setOptionsPage, then Options mode) comes up; with none asked for,
    // the page store learns the one the arrangement left up.
    const bringUp = () => {
      const value = optionsPageOf(panel);
      const p = value ? api.getPanel(sectionPanelId(panel, value)) : undefined;
      if (p && p.group?.activePanel?.id !== p.id) p.api.setActive();
    };
    if (optionsPageOf(panel)) bringUp();
    else {
      const value = sectionValueOf(panel, api.activePanel?.id);
      if (value) setOptionsPage(panel, value);
    }

    unsubscribe();
    const active = api.onDidActivePanelChange(e => {
      const value = sectionValueOf(panel, e.panel?.id);
      if (value) setOptionsPage(panel, value);
    });
    const offStore = subscribeOptionsPages(bringUp);
    subscriptionsRef.current = [() => active.dispose(), offStore];
  }, [panel]);

  return (
    <DockStateContext.Provider value={state}>
      <div className='h-full w-full'>
        <DockShell
          key={generation}
          components={COMPONENTS}
          tabComponent={SectionTab}
          storageKey={optionsDockKey(panel)}
          version={OPTIONS_DOCK_VERSION}
          buildDefault={buildDefault}
          anchorPanel={null}
          onReady={onReady}
          className='cleo-options-dock'
          floatingGroupBounds='boundedWithinViewport'
        />
      </div>
    </DockStateContext.Provider>
  );
}
