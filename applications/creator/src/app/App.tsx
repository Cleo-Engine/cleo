import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentType } from 'react';
import Topbar from '@cleo/app-kit/ui/Topbar';
import LoadingScreen from '@cleo/app-kit/feedback/LoadingScreen';
import { beginLoad } from '@cleo/app-kit/feedback/loadingStore';
import { AboutDialog, AppMenuBar, BookIcon, LogoButton, SettingsIcon, ShortcutsDialog, WhatsThisIcon, type MenuSpec } from '@cleo/app-kit/ui';
import { openDocumentation } from '@cleo/app-kit/docs/viewer/DocsViewerHost';
import { startWhatsThis } from '@cleo/app-kit/docs/whatsThis';
import { CreatorEngineProvider, useCreatorEngine } from './CreatorEngine';
import { useBackendChoice } from './backendChoice';
import { openEditor } from './openEditor';
import { SettingsHost } from './settings/SettingsDialog';
import { openAssetProjects, openSettings } from './settings/settingsStore';
import { bootLoad, booting, finishIfSettled, LOGO, LOGO_PIXELS } from './bootLoad';

import { APPS, CreatorShellContext, appLabel, type AppId, type Tool } from './shell';
import { Home } from './Home';
import { creatorMenu } from './menuStore';
import { openNewTabMenu } from './DocumentTabs';
import CreatorStatusBar from './CreatorStatusBar';
import { APP_CHANGELOG, VERSION_LABEL } from '../version';
const TOOL_KEY = 'cleo_creator_tool';

// Each sub-application is its own code chunk, fetched the first time it is selected: World Creator's
// landform and erosion code never loads for someone who only makes FX, and the reverse.
const TOOLS: Record<AppId, () => Promise<ComponentType>> = {
  world: () => import('../world/ui/WorldWorkspace').then(m => m.WorldWorkspace),
  fx: () => import('../fx/ui/FxWorkspace').then(m => m.FxWorkspace),
  foliage: () => import('../foliage/ui/FoliageWorkspace').then(m => m.FoliageWorkspace),
  motion: () => import('../motion/ui/MotionWorkspace').then(m => m.MotionWorkspace),
};

/**
 * Where the Creator opens: the app it was showing when the page reloads (a backend switch reloads), the
 * home page otherwise. Kept per tab (sessionStorage), so a new window always starts at home.
 */
function storedTool(): Tool {
  const v = sessionStorage.getItem(TOOL_KEY);
  return v && v in TOOLS ? v as Tool : 'home';
}
const loaded = new Map<Tool, ComponentType>();
const pending = new Map<Tool, Promise<ComponentType>>();

/**
 * The selected tool's component, fetched on demand. At startup the fetch reports into the boot load
 * (it runs alongside the engine's own startup); afterwards it is a short overlay over the workspace.
 */
function useToolComponent(tool: Tool): { Component: ComponentType | null; error: string | null } {
  const [, rerender] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (tool === 'home') {
      // No app to fetch: the startup load has nothing more to wait for from the Shell.
      if (booting()) { const load = bootLoad(); load.step('workspace').skip('Home'); finishIfSettled(load); }
      return;
    }
    if (loaded.has(tool)) return;
    setError(null);
    const label = appLabel(tool);
    const atBoot = booting();
    const load = atBoot ? bootLoad() : beginLoad(`Opening ${label}`, [{ id: 'workspace', label }], 'overlay', { showAfterMs: 120 });
    const step = load.step('workspace').start(label);
    let promise = pending.get(tool);
    if (!promise) { promise = TOOLS[tool](); pending.set(tool, promise); }
    promise.then(C => {
      loaded.set(tool, C);
      step.done(label);
      if (atBoot) finishIfSettled(load); else load.finish();
      rerender(x => x + 1);
    }, e => {
      pending.delete(tool);
      const message = String((e as Error)?.message ?? e);
      step.fail(message);
      load.finish();
      setError(message);
    });
  }, [tool]);
  return { Component: tool === 'home' ? null : loaded.get(tool) ?? null, error };
}

const glyph = (d: string) => (
  <svg viewBox='0 0 24 24' width='14' height='14' fill='none' stroke='currentColor' strokeWidth='1.8' strokeLinecap='round'
       strokeLinejoin='round'><path d={d} /></svg>
);

/**
 * The Creator's menu bar, laid out like Studio's (File, Edit, View, Project, Help). Its own component,
 * subscribed to what the open app offers (menuStore), so the app re-publishing every render redraws only
 * this and never the app itself.
 */
function CreatorMenus({ tool }: { tool: Tool }) {
  const source = useSyncExternalStore(creatorMenu.subscribe, creatorMenu.getSnapshot);
  const backend = useBackendChoice();
  const [dialog, setDialog] = useState<'shortcuts' | 'about' | null>(null);
  const asset = tool === 'home' ? undefined : source?.asset;
  const action = tool === 'home' ? undefined : source?.primaryAction;
  const noApp = tool === 'home' || !source;

  const menus: MenuSpec[] = [
    {
      id: 'file', label: 'File', items: [
        ...(asset?.tabbed ? [{ kind: 'item' as const, label: 'New…', icon: glyph('M12 5v14 M5 12h14'),
          title: 'A new project in a tab of its own: from a start, or a copy of this one', onSelect: () => openNewTabMenu() }] : []),
        asset?.shared || (asset?.active && !asset.tabbed)
          ? { kind: 'item', label: 'Rename Asset…', icon: glyph('M4 20h4L19 9l-4-4L4 16Z M13.5 6.5l4 4'),
              title: 'The files it writes, and its copy in Studio, take the new name', onSelect: () => void asset!.rename() }
          : { kind: 'item', label: 'Save as Asset…', icon: glyph('M4 4h11l5 5v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z M8 4v5h7'),
              disabled: !asset, title: 'Name this as an asset: it appears in Studio under /Creator and follows every change',
              onSelect: () => void asset?.saveAs() },
        asset?.tabbed
          ? { kind: 'item', label: 'Close Tab', icon: glyph('M6 6l12 12M18 6 6 18'), disabled: !asset.active,
              title: 'Close this project’s tab: a saved asset stays in the library (Assets); a draft is thrown away unless saved',
              onSelect: () => void asset.open(null) }
          : { kind: 'item', label: 'Close Asset', icon: glyph('M6 6l12 12M18 6 6 18'), disabled: !asset?.active,
              title: 'Back to Scratch: stop editing this asset (it stays in the library, in Assets)', onSelect: () => void asset?.open(null) },
        { kind: 'item', label: 'Studio Projects for This Asset…', icon: glyph('M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z M9 13h6'),
          disabled: !asset?.shared, title: 'Choose which Studio projects this asset goes to: every linked project, or only some',
          onSelect: () => { if (asset?.active) openAssetProjects(asset.active.id); } },
        { kind: 'separator' },
        { kind: 'item', label: action?.label ?? 'Export', icon: glyph('M12 14V4 M8 7.5l4-4 4 4 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3'),
          disabled: !action || action.disabled, title: action?.title, onSelect: () => action?.onClick() },
        ...(tool === 'home' ? [] : source?.moreActions ?? []).map(more => ({
          kind: 'item' as const, label: more.label, icon: glyph('M12 14V4 M8 7.5l4-4 4 4 M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3'),
          disabled: more.disabled, title: more.title, onSelect: () => more.onClick(),
        })),
        { kind: 'separator' },
        { kind: 'item', label: 'Settings…', icon: <span className='inline-block w-3.5 h-3.5'><SettingsIcon /></span>, shortcut: 'Ctrl+,',
          title: 'Which Studio projects receive what you save here, and the graphics API', onSelect: () => openSettings() },
      ],
    },
    {
      id: 'edit', label: 'Edit', items: [
        { kind: 'item', label: 'Undo', icon: glyph('M9 14 4 9l5-5 M4 9h9a7 7 0 0 1 0 14h-3'), shortcut: 'Ctrl+Z', disabled: !source?.undo?.canUndo,
          title: source?.undo ? (source.undo.undoLabel ? `Undo ${source.undo.undoLabel}` : 'Nothing to undo') : 'This app keeps no undo history yet',
          onSelect: () => source?.undo?.undo() },
        { kind: 'item', label: 'Redo', icon: glyph('m15 14 5-5-5-5 M20 9h-9a7 7 0 0 0 0 14h3'), shortcut: 'Ctrl+Shift+Z', disabled: !source?.undo?.canRedo,
          title: source?.undo ? (source.undo.redoLabel ? `Redo ${source.undo.redoLabel}` : 'Nothing to redo') : 'This app keeps no undo history yet',
          onSelect: () => source?.undo?.redo() },
      ],
    },
    {
      id: 'view', label: 'View', items: [
        { kind: 'item', label: 'Frame', icon: glyph('M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4'),
          shortcut: 'F', disabled: noApp || !source?.onFrame, title: 'Frame what this app is building', onSelect: () => source?.onFrame?.() },
        { kind: 'item', label: 'Reset Layout', icon: glyph('M3 4h18v16H3Z M9 4v16 M9 12h12'), disabled: noApp || !source?.resetLayout,
          title: "Restore this app's default panel layout", onSelect: () => source?.resetLayout?.() },
        { kind: 'separator' },
        { kind: 'item', label: 'WebGL 2', checked: backend.preference === 'webgl2',
          title: 'Render with WebGL 2. No compute: erosion and fluid run on the CPU. Reloads.', onSelect: () => backend.choose('webgl2') },
        { kind: 'item', label: 'WebGPU', checked: backend.preference === 'webgpu', disabled: !!backend.gpuReason,
          title: backend.gpuReason ?? 'Render with WebGPU. Enables GPU compute for pipe erosion and the fluid solver. Reloads.',
          onSelect: () => backend.choose('webgpu') },
      ],
    },
    {
      id: 'project', label: 'Project', items: [
        { kind: 'item', label: 'Open Cleo Studio', icon: glyph('M14 4h6v6 M20 4l-9 9 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'),
          title: 'Switch to the Cleo Studio. Assets saved here appear there under /Creator, in each linked project.', onSelect: openEditor },
        { kind: 'item', label: 'Linked Studio Projects…', icon: glyph('M10 13.5a4.5 4.5 0 0 0 6.4.4l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.7 1.7 M14 10.5a4.5 4.5 0 0 0-6.4-.4l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.7-1.7'),
          title: 'Choose which Studio projects receive what you save here (Settings ▸ Studio projects)', onSelect: () => openSettings('projects') },
      ],
    },
    {
      id: 'help', label: 'Help', items: [
        { kind: 'item', label: 'Documentation', icon: <span className='inline-block w-3.5 h-3.5'><BookIcon /></span>, shortcut: 'F1',
          onSelect: openDocumentation },
        { kind: 'item', label: "What's This?", icon: <span className='inline-block w-3.5 h-3.5'><WhatsThisIcon /></span>, shortcut: 'Shift+F1',
          onSelect: startWhatsThis },
        { kind: 'separator' },
        { kind: 'item', label: 'Keyboard Shortcuts…', icon: glyph('M2.5 6h19v12h-19Z M6 10h.01M9.5 10h.01M13 10h.01M16.5 10h.01M7.5 14h9'),
          onSelect: () => setDialog('shortcuts') },
        { kind: 'item', label: 'About Cleo Creator…', icon: glyph('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z M12 11v5 M12 8h.01'),
          onSelect: () => setDialog('about') },
      ],
    },
  ];

  return <>
    <AppMenuBar menus={menus} />
    <span className='px-2 text-ui-xs text-muted' title={backend.fallback ?? undefined}>{backend.status}</span>
    {dialog === 'shortcuts' && <ShortcutsDialog page='creator/index' anchor='keyboard-shortcuts' onClose={() => setDialog(null)} />}
    {dialog === 'about' && (
      <AboutDialog appName='Cleo Creator' version={VERSION_LABEL} logo={LOGO}
                   lines={['World, FX, foliage and motion assets for the Cleo Engine.']} changelog={APP_CHANGELOG}
                   onClose={() => setDialog(null)} />
    )}
  </>;
}

function Shell() {
  const { instance, error } = useCreatorEngine();
  const [tool, setTool] = useState<Tool>(storedTool);
  const { Component, error: toolError } = useToolComponent(tool);
  const choose = (t: Tool) => { setTool(t); sessionStorage.setItem(TOOL_KEY, t); };
  const shell = useMemo(() => ({ tool, choose }), [tool]);  // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl+, opens Settings from any mode, Home included (the convention: VS Code, most desktop apps).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== ',' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      e.preventDefault();
      openSettings();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <CreatorShellContext.Provider value={shell}>
    <div className='flex flex-col h-screen w-screen overflow-hidden'>
      <Topbar>
        <div className='flex items-center gap-1 h-full px-1.5 min-w-0'>
          {/* The Creator's home: the apps to choose from. */}
          <LogoButton src={LOGO} title='Cleo Creator: home, to open another app' onClick={() => choose('home')} />
          <CreatorMenus tool={tool} />
        </div>
        {tool !== 'home' && (
          <span className='px-2 text-ui text-fg' title={APPS.find(a => a.id === tool)?.description}>{appLabel(tool)}</span>
        )}
        <div className='w-[120px] h-full flex items-center justify-end pr-1.5'>
          <button type='button' onClick={() => openSettings()} title='Settings (Ctrl+,): the Studio projects that receive what you save, and the graphics API'
            aria-label='Settings' className='flex items-center justify-center w-[24px] h-[22px] rounded text-fg hover:bg-control-hover'>
            <span className='w-3.5 h-3.5'><SettingsIcon /></span>
          </button>
        </div>
      </Topbar>
      <div className='relative flex-1 min-h-0'>
        {error && <div className='p-4 text-danger-fg'>The engine could not start: {error}</div>}
        {toolError && <div className='p-4 text-danger-fg'>{appLabel(tool)} could not load: {toolError}</div>}
        {tool === 'home' ? <Home /> : instance && Component && <Component key={tool} />}
        <LoadingScreen variant='overlay' subtitle='Creator' logo={LOGO} logoPixels={LOGO_PIXELS} clearGlass logoBuild />
      </div>
      {/* Errors and warnings, the open asset's state, the progress cards minimized into it and the notices raised lately. */}
      <CreatorStatusBar />
      <SettingsHost />
    </div>
    </CreatorShellContext.Provider>
  );
}

export default function App() {
  return (
    <CreatorEngineProvider>
      <Shell />
    </CreatorEngineProvider>
  );
}
