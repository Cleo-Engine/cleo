import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import type { DockviewApi, IDockviewPanelProps } from 'dockview-react';
import { isTextEntryEvent } from 'cleo';
import { DockShell, lockAnchorPanel } from '@cleo/app-kit/layout/DockShell';
import ConsolePanel from '@cleo/app-kit/feedback/ConsolePanel';
import { ViewportHost } from '@cleo/app-kit/engine/ViewportHost';
import { useEngineHost } from '@cleo/app-kit/engine/EngineHost';
import { useViewportDragCapture } from '@cleo/app-kit/engine/useViewportDragCapture';
import { ParamForm } from '@cleo/app-kit/params/ParamForm';
import type { GenericParamSpec } from '@cleo/app-kit/params/ParamField';
import {
  Button, Collapsable, DocHover, DocScope, EyeIcon, PauseIcon, PlayIcon, Popover, PresetMenu, RestartIcon, Slider, Toggle, cn, useDocEntry,
  type PresetMenuEntry, type VisibilityItem,
} from '@cleo/app-kit/ui';
import { AssetsPanel } from './AssetsPanel';
import { creatorMenu, type UndoSource } from './menuStore';
import { AssetStatus, type CreatorAssetState } from '../core/useCreatorAsset';
import { DocumentTabs } from './DocumentTabs';

// The one layout every Creator mode is built from, so World, FX and Foliage read the same:
//
//   toolbar      mode tools on the left · the saved asset's chip · status text (the asset's commands and the
//                primary output action are the menu bar's File menu, App.tsx)
//   left dock    what is being built (layers, scene, poses), 280 px; a mode with nothing to list has none
//   viewport     the live 3D preview: a stats readout top-left; the Stage menu, mode controls and Frame top-right;
//                a playback bar bottom-centre for a mode that simulates
//   right dock   Parameters first, then the mode's other tabs (Materials, LOD, Bake, Export), 340 px
//   bottom       Assets (the shared library, app/AssetsPanel.tsx) and Console, and any mode extras beside them
//
// A running job (a bake, an export, the preview being generated) shows in the progress popup, as in Studio
// (core/useGeneration.ts; the popup is mounted once, in index.tsx).
//
// Panels draw through `PanelHeader` (kind · preset name, Reset, Presets ▾), `SchemaSections` (one
// collapsable per schema group) and `PanelBody`, so headers, sections and padding match across modes.
// F frames the asset in every mode; a mode adds its own keys through `hotkeys`.

export interface WorkspacePanel {
  id: string;
  title: string;
  render: () => ReactNode;
  /** A bottom panel beside the first bottom group rather than a tab in it (the World's Map beside its Graph). */
  split?: 'right';
}

export interface PrimaryAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
}

export interface CreatorWorkspaceProps {
  /** Storage prefix: the dock layout is kept under `cleo_creator_<id>_layout`. */
  id: string;
  /** Docs page the workspace's titles resolve against. */
  page: string;
  toolbar: ReactNode;
  /**
   * The mode's saved asset (core/useCreatorAsset): its chip shows right of the mode's tools, and the menu
   * bar's File menu saves, renames and closes it.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  assetState?: CreatorAssetState<any>;
  /** Controls that go with the asset, beside its chip (the Bake button of a mode that bakes by hand). */
  asset?: ReactNode;
  /** Dim text before the primary action (what is running, which backend). */
  toolbarStatus?: ReactNode;
  /** The mode's output (Download .glb, Export flipbook...): File's last item in the menu bar. */
  primaryAction?: PrimaryAction;
  /** Further outputs, listed under the primary one in File. */
  moreActions?: PrimaryAction[];
  left?: WorkspacePanel;
  /** The first is active; the Parameters panel by convention. */
  right: WorkspacePanel[];
  /** Tabs beside the Console. */
  bottom?: WorkspacePanel[];
  /** Overlay drawn over the viewport (a `ViewportOverlay`, gizmos). */
  viewport: ReactNode;
  viewportRef?: RefObject<HTMLDivElement>;
  /** The viewport shared side by side with another view (Motion's Map mode: the figure beside its video). */
  viewportSplit?: ViewportSplit | null;
  /** F: frame the asset. */
  onFrame?: () => void;
  /** Extra single-key shortcuts (lower case), not while typing into a field. */
  hotkeys?: Record<string, () => void>;
  /** The bottom dock's starting height, px (default 300 with mode tabs, 220 without). */
  bottomHeight?: number;
  /** Bumped when this mode's default layout changes, so only its stored layout is rebuilt. */
  layoutVersion?: number;
  /** The mode's undo history: Edit ▸ Undo / Redo and Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y. */
  undo?: UndoSource;
  /** Filled with a function that brings one of the mode's panels (by id) to the front. */
  focusPanelRef?: { current: ((id: string) => void) | null };
}

/**
 * A view beside the 3D one, inside the viewport panel: the 3D view keeps `ratio` of the width on the left (it
 * stays the viewport: gizmos, picking and its overlays measure it), `beside` takes the rest, a divider between
 * them. `over` is laid across both (lines from one to the other).
 */
export interface ViewportSplit {
  beside: ReactNode;
  over?: ReactNode;
  ratio: number;
  onRatio: (ratio: number) => void;
}

/** Narrowest the 3D view and the view beside it get, px: room for the 3D view's top-right controls. */
const SPLIT_MIN_LEFT = 420;
const SPLIT_MIN_RIGHT = 280;

/** Bumped when the default layout changes, so stored layouts are rebuilt. */
const LAYOUT_VERSION = 13;
const LEFT_WIDTH = 280;
const RIGHT_WIDTH = 340;

const Renderers = createContext<Record<string, () => ReactNode>>({});

/**
 * The viewport, where a camera drag captures the mouse and a right-click opens no browser menu, as in Studio
 * (useViewportDragCapture). Uses the mode's own ref when it passes one (gizmos and picking read it).
 */
function CreatorViewport({ viewportRef, split, children }: { viewportRef?: RefObject<HTMLDivElement>; split?: ViewportSplit | null; children: ReactNode }) {
  const own = useRef<HTMLDivElement>(null);
  const ref = viewportRef ?? own;
  const box = useRef<HTMLDivElement>(null);
  useViewportDragCapture(ref, useEngineHost().eventEmitter);
  // The 3D view is always the first child, split or not, so nothing that holds its element ever loses it.
  const ratio = split ? Math.min(0.85, Math.max(0.15, split.ratio)) : 1;
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!split || !el || e.button !== 0) return;
    e.preventDefault();
    const bar = e.currentTarget;
    bar.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (r.width < 1) return;
      const lo = Math.min(0.5, SPLIT_MIN_LEFT / r.width), hi = Math.max(0.5, 1 - SPLIT_MIN_RIGHT / r.width);
      split.onRatio(Math.min(hi, Math.max(lo, (ev.clientX - r.left) / r.width)));
    };
    const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up); };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', up);
    bar.addEventListener('pointercancel', up);
  };
  return (
    <div ref={box} className='relative flex h-full w-full overflow-hidden'>
      <div className='relative h-full min-w-0' style={{ flex: split ? `0 0 ${(ratio * 100).toFixed(3)}%` : '1 1 auto' }}>
        <ViewportHost viewportRef={ref}>{children}</ViewportHost>
      </div>
      {split && (<>
        <div data-cleo-overlay className='relative z-30 w-1 shrink-0 cursor-col-resize bg-border hover:bg-primary/60' onPointerDown={drag}
             title='Drag to share the width between the two views' />
        <div className='relative h-full min-w-0 flex-1 overflow-hidden'>{split.beside}</div>
        {split.over}
      </>)}
    </div>
  );
}

function PanelSlot({ id }: { id: string }) {
  const render = useContext(Renderers)[id];
  return <>{render?.()}</>;
}

export function CreatorWorkspace(props: CreatorWorkspaceProps) {
  const { id, page, toolbar, assetState, asset, toolbarStatus, primaryAction, left, right, bottom = [], viewport, viewportRef } = props;

  const renderers: Record<string, () => ReactNode> = {
    viewport: () => <CreatorViewport viewportRef={viewportRef} split={props.viewportSplit}>{viewport}</CreatorViewport>,
    console: () => <ConsolePanel />,
    assets: () => <AssetsPanel />,
  };
  const lefts = left ? [left] : [];
  for (const p of [...lefts, ...right, ...bottom]) renderers[p.id] = p.render;

  // Dockview wants a stable component map and layout builder; both follow only the panel ids and titles.
  const shape = JSON.stringify([lefts, right, bottom].map(g => g.map(p => [p.id, p.title])));
  const components = useMemo(() => {
    const ids = ['viewport', 'console', 'assets', ...lefts.map(p => p.id), ...right.map(p => p.id), ...bottom.map(p => p.id)];
    return Object.fromEntries(ids.map(pid => [pid, (_: IDockviewPanelProps) => <PanelSlot id={pid} />]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);
  const buildDefault = useMemo(() => (api: DockviewApi) => {
    api.addPanel({ id: 'viewport', component: 'viewport', title: 'Viewport' });
    if (left) api.addPanel({ id: left.id, component: left.id, title: left.title, position: { referencePanel: 'viewport', direction: 'left' }, initialWidth: LEFT_WIDTH });
    right.forEach((p, i) => api.addPanel({
      id: p.id, component: p.id, title: p.title, initialWidth: RIGHT_WIDTH,
      position: i === 0 ? { referencePanel: 'viewport', direction: 'right' } : { referencePanel: right[0].id, direction: 'within' },
    }));
    const below = [...bottom.filter(p => !p.split), { id: 'assets', title: 'Assets' }, { id: 'console', title: 'Console' }];
    below.forEach((p, i) => api.addPanel({
      id: p.id, component: p.id, title: p.title, initialHeight: props.bottomHeight ?? (bottom.length ? 300 : 220),
      position: i === 0 ? { referencePanel: 'viewport', direction: 'below' } : { referencePanel: below[0].id, direction: 'within' },
    }));
    for (const p of bottom.filter(b => b.split === 'right')) {
      api.addPanel({ id: p.id, component: p.id, title: p.title, position: { referencePanel: below[0].id, direction: 'right' } });
    }
    if (right[0]) api.getPanel(right[0].id)?.api.setActive();
    if (below[0]) api.getPanel(below[0].id)?.api.setActive();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape]);

  // View ▸ Reset Layout: the default arrangement again (the change saves itself, like any other).
  const dockApi = useRef<DockviewApi | null>(null);
  const focusPanelRef = props.focusPanelRef;
  const onDockReady = useCallback((api: DockviewApi) => {
    dockApi.current = api;
    if (focusPanelRef) focusPanelRef.current = (pid: string) => api.getPanel(pid)?.api.setActive();
  }, [focusPanelRef]);
  const resetLayout = useCallback(() => {
    const api = dockApi.current;
    if (!api) return;
    api.clear();
    buildDefault(api);
    lockAnchorPanel(api, 'viewport');
  }, [buildDefault]);
  // A panel brought to the front of its group (the bottom bar's errors and warnings show the Console).
  const showPanel = useCallback((pid: string) => { dockApi.current?.getPanel(pid)?.api.setActive(); }, []);

  // What the menu bar and the bottom bar offer for this mode (App.tsx): re-published every render, so it always
  // holds the asset's and the action's current state; cleared when the mode closes.
  useLayoutEffect(() => {
    creatorMenu.set({ asset: assetState, primaryAction, moreActions: props.moreActions, onFrame: props.onFrame, resetLayout, undo: props.undo, showPanel });
  });
  useEffect(() => () => creatorMenu.set(null), []);

  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y, when the mode keeps a history. Not while typing into a field (the
  // field's own undo wins there).
  const undoRef = useRef(props.undo);
  undoRef.current = props.undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const u = undoRef.current;
      if (!u || !(e.ctrlKey || e.metaKey) || e.altKey || isTextEntryEvent(e)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { u.undo(); e.preventDefault(); }
      else if ((k === 'z' && e.shiftKey) || k === 'y') { u.redo(); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // F frames, plus the mode's own keys. Not while typing into a field.
  const keys = useRef<Record<string, () => void>>({});
  keys.current = { ...(props.hotkeys ?? {}), ...(props.onFrame ? { f: props.onFrame } : {}) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTextEntryEvent(e)) return;
      const run = keys.current[e.key.toLowerCase()];
      if (!run) return;
      run();
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <Renderers.Provider value={renderers}>
      <DocScope page={page}>
        <div className='flex flex-col h-full'>
          {assetState?.tabbed && <DocumentTabs state={assetState} />}
          <div className='toolbar'>
            {toolbar}
            {((assetState && !assetState.tabbed) || asset) && (
              <div className='flex items-center gap-2 border-l border-border pl-2 ml-1'>
                {assetState && !assetState.tabbed && <AssetStatus state={assetState} />}
                {asset}
              </div>
            )}
            <div className='flex-1' />
            {toolbarStatus && <span className='text-dim'>{toolbarStatus}</span>}
          </div>
          <div className='flex-1 min-h-0'>
            <DockShell components={components} storageKey={`cleo_creator_${id}_layout`} version={LAYOUT_VERSION + (props.layoutVersion ?? 0) * 1000} buildDefault={buildDefault} anchorPanel='viewport' onReady={onDockReady} />
          </div>
        </div>
      </DocScope>
    </Renderers.Provider>
  );
}

/** A dock panel's scrolling body, the same padding in every mode. */
export function PanelBody({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('p-2 overflow-auto h-full flex flex-col gap-1', className)}>{children}</div>;
}

export interface PanelHeaderProps<P extends PresetMenuEntry> {
  /** What is being edited ("Tree", "Effect", "World"). */
  kind: string;
  /** Its preset or file name, shown brighter. */
  name?: string;
  onReset?: () => void;
  presets?: readonly P[];
  onPreset?: (preset: P) => void;
  presetLabel?: string;
  /** Anything else for the right side. */
  right?: ReactNode;
}

/** The row at the top of a panel: kind · name on the left, Reset and Presets ▾ on the right. */
export function PanelHeader<P extends PresetMenuEntry>({ kind, name, onReset, presets, onPreset, presetLabel, right }: PanelHeaderProps<P>) {
  return (
    <div className='flex items-center gap-2 pb-1'>
      <span className='flex-1 min-w-0 truncate text-ui-sm text-muted'>
        {kind}{name !== undefined && <> · <span className='text-fg'>{name}</span></>}
      </span>
      {right}
      {onReset && <Button size='sm' variant='ghost' onClick={onReset}>Reset</Button>}
      {presets && onPreset && <PresetMenu label={presetLabel ?? 'Presets'} presets={presets} onApply={onPreset} />}
    </div>
  );
}

export interface SchemaGroup { title: string; specs: GenericParamSpec[] }

/** The groups with at least one field showing for these values: a group whose every field is hidden
 *  (Twigs on a two-level tree) is left out rather than drawn as an empty header. */
export function visibleGroups<G extends SchemaGroup>(groups: readonly G[], values: Record<string, unknown>): G[] {
  return groups.filter(g => g.specs.some(spec => !spec.when || spec.when(values)));
}

/** One collapsable per schema group, each a ParamForm over the same values. */
export function SchemaSections({ groups, values, onChange, persist, right }: {
  groups: readonly SchemaGroup[];
  values: Record<string, unknown>;
  onChange: (patch: Record<string, unknown>) => void;
  /** Persist-key prefix, unique per panel. */
  persist: string;
  /** A section's header extra (a section Presets ▾). */
  right?: (title: string) => ReactNode;
}) {
  return (<>
    {visibleGroups(groups, values).map(group => (
      <Collapsable key={group.title} title={group.title} persistKey={`${persist}_${group.title}`} right={right?.(group.title)}>
        <ParamForm schema={group.specs} values={values} onChange={onChange} />
      </Collapsable>
    ))}
  </>);
}

/** What the viewport's Stage menu holds (see `ViewportOverlay`). */
export interface StageMenuProps {
  /** Show / hide switches: the grid, the floor, and the mode's own (the skeleton, wind, wireframe). */
  toggles?: VisibilityItem[];
  /** The sun over the stage, in degrees. */
  sun?: { yaw: number; elevation: number; onChange: (yaw: number, elevation: number) => void };
  /** The mode's own sections below (`StageSection`s: light, wind, weather). */
  extra?: ReactNode;
  /** Whole-stage presets (a `PresetMenu`), at the top of the menu. */
  presets?: ReactNode;
}

/** A titled section of the Stage menu; the title has its docs card. `right`: beside it (the section's presets). */
export function StageSection({ title, right, children }: { title: string; right?: ReactNode; children: ReactNode }) {
  const entry = useDocEntry(title);
  return (
    <div className='flex flex-col'>
      <div className='flex items-center justify-between gap-2'>
        <DocHover as='div' entry={entry} className='pb-0.5 text-ui-xs font-semibold uppercase tracking-wide text-muted'>{title}</DocHover>
        {right}
      </div>
      {children}
    </div>
  );
}

/** A Show row: the label (with its docs card) and its switch. */
function StageToggle({ item }: { item: VisibilityItem }) {
  const entry = useDocEntry(item.label, item.doc);
  return (<>
    <DocHover as='div' entry={entry} className='py-0.5 text-ui text-fg'>{item.label}</DocHover>
    <div className='flex justify-center'><Toggle checked={item.checked} onChange={item.onChange} /></div>
  </>);
}

const STAGE_TRIGGER = 'flex items-center gap-1 h-[25px] px-2 rounded border border-control-hover bg-surface-raised/80 hover:bg-surface-raised text-fg text-ui-sm cursor-pointer';

/** The viewport's Stage menu: what the preview shows, the sun over it, and the mode's own stage settings. */
function StageMenu({ toggles = [], sun, extra, presets }: StageMenuProps) {
  return (
    <Popover align='right' title='The preview stage: what it shows, and the light on it' triggerClassName={STAGE_TRIGGER}
             trigger={<><EyeIcon /><span>Stage</span></>} className='w-[290px]'>
      <div data-cleo-overlay className='flex max-h-[70vh] flex-col gap-3 overflow-auto p-2'>
        {presets && <div className='flex justify-end'>{presets}</div>}
        {toggles.length > 0 && (
          <StageSection title='Show'>
            <div className='grid grid-cols-[1fr_auto] items-center gap-x-3'>
              {toggles.map(item => <StageToggle key={item.key} item={item} />)}
            </div>
          </StageSection>
        )}
        {sun && (
          <StageSection title='Sun'>
            <Slider label='Direction (°)' min={-180} max={180} step={1} readout value={sun.yaw} onChange={v => sun.onChange(v, sun.elevation)} />
            <Slider label='Elevation (°)' min={-10} max={90} step={1} readout value={sun.elevation} onChange={v => sun.onChange(sun.yaw, v)} />
          </StageSection>
        )}
        {extra}
      </div>
    </Popover>
  );
}

/** What the viewport's playback bar drives: a live simulation that plays through and, a one-shot, replays. */
export interface PlaybackBarProps {
  playing: boolean;
  onPlayPause: () => void;
  onRestart: () => void;
  speed: number;
  onSpeed: (speed: number) => void;
  /**
   * Where the play-through is, read every frame: simulated seconds since it started, and how long one
   * play-through lasts before it replays (Infinity for one that never ends). Null before it starts.
   */
  clock: () => { time: number; cycle: number } | null;
}

const PLAYBACK_SPEEDS = [0.25, 0.5, 1, 2];
const BAR_BUTTON = 'flex h-[22px] w-[22px] items-center justify-center rounded text-fg hover:bg-surface cursor-pointer';

/**
 * The viewport's playback bar: play / pause, start over, the play-through's progress (it wraps as a
 * one-shot replays; a steady effect shows a dimmed full track) with its time, and the speed.
 */
export function PlaybackBar({ playing, onPlayPause, onRestart, speed, onSpeed, clock }: PlaybackBarProps) {
  const fill = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const read = useRef(clock);
  read.current = clock;
  // Drawn straight into the DOM every frame: the simulation runs at its own rate, and a React render per
  // frame would re-render nothing but this.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const c = read.current();
      const f = fill.current, t = time.current;
      if (!f || !t) return;
      if (!c) { f.style.width = '0%'; t.textContent = '–'; return; }
      const once = Number.isFinite(c.cycle) && c.cycle > 0;
      f.style.width = once ? `${Math.min(100, (c.time / c.cycle) * 100).toFixed(2)}%` : '100%';
      f.style.opacity = once ? '1' : '0.3';
      t.textContent = once ? `${c.time.toFixed(1)} / ${c.cycle.toFixed(1)} s` : `${c.time.toFixed(1)} s · steady`;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div data-cleo-overlay onMouseDown={e => e.stopPropagation()}
         className='absolute bottom-3 left-1/2 z-20 flex w-[min(460px,calc(100%-24px))] -translate-x-1/2 items-center gap-2 rounded border border-control-hover bg-surface-raised/90 px-2 py-1 shadow-lg'>
      <button type='button' className={BAR_BUTTON} title={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={onPlayPause}>
        <span className='h-3.5 w-3.5'>{playing ? <PauseIcon /> : <PlayIcon />}</span>
      </button>
      <button type='button' className={BAR_BUTTON} title='Start over' onClick={onRestart}>
        <span className='h-3.5 w-3.5'><RestartIcon /></span>
      </button>
      <div className='relative h-1.5 flex-1 overflow-hidden rounded bg-surface' title='The play-through: a one-shot replays from the start once it has played out'>
        <div ref={fill} className='absolute inset-y-0 left-0 bg-primary' style={{ width: '0%' }} />
      </div>
      <span ref={time} className='min-w-[86px] text-right text-ui-xs text-muted tabular-nums' />
      <Popover align='right' side='above' title='Simulation speed' triggerClassName='h-[22px] rounded px-1.5 text-ui-xs text-fg hover:bg-surface cursor-pointer tabular-nums'
               trigger={<span>{speed}×</span>} className='w-[96px]'>
        {close => (
          <div data-cleo-overlay className='flex flex-col p-1'>
            {PLAYBACK_SPEEDS.map(s => (
              <button key={s} type='button' onClick={() => { onSpeed(s); close(); }}
                      className={cn('rounded px-2 py-0.5 text-left text-ui-sm hover:bg-surface', s === speed ? 'text-highlight' : 'text-fg')}>
                {s}× speed
              </button>
            ))}
          </div>
        )}
      </Popover>
    </div>
  );
}

/** The viewport's floating chrome, the same in every mode. */
export function ViewportOverlay({ readout, stage, controls, onFrame, frameTitle = 'Frame the asset (F)', playback }: {
  /** Top-left numbers. */
  readout?: ReactNode;
  /** The Stage menu (top-right): what the preview shows and the light on it. */
  stage?: StageMenuProps;
  /** Mode controls between the Stage menu and Frame (gizmo modes, a LOD picker). */
  controls?: ReactNode;
  onFrame?: () => void;
  frameTitle?: string;
  /** The playback bar (bottom-centre), for a mode whose preview is a running simulation. */
  playback?: PlaybackBarProps;
}) {
  return (<>
    {readout && (
      <div data-cleo-overlay className='absolute left-2 top-2 rounded bg-surface/80 px-2 py-1 text-ui-xs text-muted tabular-nums pointer-events-none'>
        {readout}
      </div>
    )}
    <div data-cleo-overlay className='absolute top-2 right-2 z-20 flex items-center gap-2'>
      {stage && <StageMenu {...stage} />}
      {controls}
      {onFrame && <Button size='sm' variant='ghost' className='bg-surface-raised/80' title={frameTitle} onClick={onFrame}>Frame</Button>}
    </div>
    {playback && <PlaybackBar {...playback} />}
  </>);
}

/** A selectable row in a left-dock list (layers, scene outliner, presets, variants). */
export function ListRow({ selected, onClick, children, leading, actions, title, caption }: {
  selected?: boolean;
  /** Before the label (a toggle); clicks there do not select the row. */
  leading?: ReactNode;
  onClick?: () => void;
  children: ReactNode;
  /** Shown at the right; clicks there do not select the row. */
  actions?: ReactNode;
  title?: string;
  /** A second, dimmer line. */
  caption?: ReactNode;
}) {
  return (
    <div title={title} onClick={onClick}
         className={cn('group flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer text-ui-sm',
                       selected ? 'bg-primary/25 text-fg' : 'text-muted hover:bg-surface-raised hover:text-fg')}>
      {leading && <span className='flex items-center' onClick={e => e.stopPropagation()}>{leading}</span>}
      <div className='flex-1 min-w-0'>
        <div className='truncate'>{children}</div>
        {caption && <div className='text-ui-xs text-dim truncate'>{caption}</div>}
      </div>
      {actions && <span className='flex items-center' onClick={e => e.stopPropagation()}>{actions}</span>}
    </div>
  );
}
