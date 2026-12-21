// The split viewport's chrome: the layout menu in the viewport's top-right cluster, and over each pane a
// frame (accented on the pane being edited) and a header strip with what the pane looks through, whether
// it redraws every frame, and what of the editing pane's culling it shows. Icons only, each with a
// tooltip that names it; buttons that belong together are one joined strip. The panes themselves are
// drawn by the renderer (useViewportPanes). The culling view is Studio's; an app without it leaves it out.

import type { ReactNode } from 'react';
import {
  EYE_TRIGGER_CLASS, JOINED_DIVIDER_CLASS, JOINED_GROUP_CLASS, Popover, SegmentedControl, VisibilityMenu, cn,
} from '../ui';
import {
  PANE_CULLING_KEYS, PANE_CULLING_LABELS, PANE_LAYOUTS, PANE_PRESETS, anyCulling,
  type PaneCullingKey, type PaneLayout, type PanePreset,
} from './paneState';
import { CullingIcon, LAYOUT_ICONS, PRESET_ICONS, PaneGlyph, RealtimeIcon, SceneCameraIcon } from './paneIcons';
import { usePaneView } from './paneView';
import type { ViewportPanes } from './useViewportPanes';

/** One item of a pane's header strip: the chrome's 26 x 25 icon button, framed by the strip. */
const ITEM = 'flex items-center justify-center w-[26px] h-[25px] text-fg hover:bg-surface-raised cursor-pointer disabled:cursor-default disabled:opacity-50';

const layoutLabel = (id: PaneLayout) => PANE_LAYOUTS.find(l => l.id === id)?.label ?? id;
const presetLabel = (id: PanePreset) => PANE_PRESETS.find(p => p.id === id)?.label ?? id;
const presetTitle = (id: PanePreset) => (id === 'perspective' ? 'Perspective' : `${presetLabel(id)} (orthographic)`);

/** How the viewport is divided: one view, two side by side, two stacked, or four. */
export function PaneLayoutSelect({ panes, what = 'the scene' }: { panes: ViewportPanes; what?: string }) {
  const current = panes.state.layout;
  return (
    <Popover
      align='right'
      title={`Split the viewport (${layoutLabel(current)}): the pane you click is the one you edit; the others preview ${what} from their own camera`}
      triggerClassName={EYE_TRIGGER_CLASS}
      trigger={<PaneGlyph icon={LAYOUT_ICONS[current]} />}
    >
      {close => (
        <div data-cleo-overlay>
          <SegmentedControl<PaneLayout>
            joined size='sm'
            options={PANE_LAYOUTS.map(l => ({ value: l.id, title: l.label, label: <PaneGlyph icon={LAYOUT_ICONS[l.id]} /> }))}
            value={current}
            onChange={layout => { panes.setLayout(layout); close(); }}
          />
        </div>
      )}
    </Popover>
  );
}

/** The ghosts' colours, as the culling menu's legend shows them (render/cullGhosts.ts tints, in sRGB). */
const GHOST_SWATCHES = [
  { color: 'rgb(255, 207, 109)', label: 'Outside its view' },
  { color: 'rgb(221, 180, 255)', label: 'Occluded' },
];

export interface PaneFramesProps {
  panes: ViewportPanes;
  /** Pane 0's tooltip: what its camera is. */
  pane0Title: string;
  /** The culling view's menu, with the docs entry each switch shows; absent: no culling menu. */
  culling?: { doc: (key: PaneCullingKey) => string };
  /** Something more in a pane's header strip, after the others (the Motion stage's mark on its main view). */
  extra?: (index: number) => ReactNode;
  /** Header strips start this far down in a pane at the top right, below the viewport's own controls (Tailwind top class). */
  clusterTop?: string;
  /** And in the pane at the top left, below what the viewport shows there (the Motion stage's readout). */
  cornerTop?: string;
}

/** A frame and a header strip over every pane while the viewport is split. */
export function PaneFrames({ panes, pane0Title, culling: cullingMenu, extra, clusterTop = 'top-11', cornerTop = 'top-2' }: PaneFramesProps) {
  const view = usePaneView();
  if (!view.active) return null;
  return <>
    {view.boxes.map((box, i) => {
      const editing = i === view.focused;
      const settings = panes.state.panes[i];
      // The viewport's own controls sit in its top-right corner: a pane there takes its header below them.
      const underCluster = box.top === 0 && box.left > 0;
      const culling = settings.culling;
      const cullingOn = anyCulling(culling);
      // A pane looking through a camera of the scene's own (PaneSettings.camera), when that camera is there.
      const sceneCamera = i > 0 && settings.camera ? panes.sceneCameras().find(c => c.id === settings.camera) ?? null : null;
      return (
        <div key={i} className='pointer-events-none absolute z-10'
             style={{ left: box.left, top: box.top, width: box.width, height: box.height }}>
          <div className={`absolute inset-0 border ${editing ? 'border-primary' : 'border-border-subtle'}`} />
          <div data-cleo-overlay className={cn('pointer-events-auto absolute left-2', underCluster ? clusterTop : box.top === 0 && box.left === 0 ? cornerTop : 'top-2', JOINED_GROUP_CLASS)}
               onMouseDown={e => e.stopPropagation()}>
            {i === 0
              ? <span className={cn(ITEM, 'cursor-default hover:bg-transparent')} title={pane0Title}>
                  <PaneGlyph icon={PRESET_ICONS.perspective} />
                </span>
              : <Popover
                  align='left'
                  title={sceneCamera
                    ? `${sceneCamera.name}: this pane looks through the scene's camera, with what it renders and is lit by. Click to change it`
                    : `${presetTitle(settings.preset)}: click to change what this pane looks through`}
                  triggerClassName={cn(ITEM, sceneCamera && 'bg-primary/20')}
                  trigger={<PaneGlyph icon={sceneCamera ? SceneCameraIcon : PRESET_ICONS[settings.preset]} />}
                >
                  {close => {
                    const cameras = panes.sceneCameras();
                    return (
                      <div data-cleo-overlay className='flex flex-col gap-1'>
                        <SegmentedControl<PanePreset>
                          joined size='sm'
                          options={PANE_PRESETS.map(p => ({ value: p.id, title: presetTitle(p.id), label: <PaneGlyph icon={PRESET_ICONS[p.id]} /> }))}
                          value={sceneCamera ? (undefined as unknown as PanePreset) : settings.preset}
                          onChange={preset => { panes.setSceneCamera(i, null); panes.setPreset(i, preset); close(); }}
                        />
                        {cameras.length > 0 && <div className='flex flex-col border-t border-border-subtle pt-1'>
                          {cameras.map(c => (
                            <button key={c.id} type='button' data-cleo-overlay
                                    title={`Look through ${c.name}: what it renders and is lit by, its sun and its post chain. A preview only: you edit in another pane`}
                                    onClick={() => { panes.setSceneCamera(i, c.id); close(); }}
                                    className={cn('flex items-center gap-1.5 rounded px-1.5 py-1 text-left text-ui-xs hover:bg-surface-raised',
                                                  sceneCamera?.id === c.id && 'bg-primary/20')}>
                              <PaneGlyph icon={SceneCameraIcon} />
                              <span className='truncate'>{c.name}</span>
                            </button>
                          ))}
                        </div>}
                      </div>
                    );
                  }}
                </Popover>}
            <button
              type='button'
              data-cleo-overlay
              aria-pressed={settings.realtime}
              onClick={() => panes.setRealtime(i, !settings.realtime)}
              title={settings.realtime
                ? 'Realtime: this pane redraws every frame, even while another pane is being edited'
                : 'Realtime is off: this pane redraws when the scene or its camera changes; click to redraw it every frame'}
              className={cn(ITEM, JOINED_DIVIDER_CLASS, settings.realtime ? 'bg-primary/20' : 'text-muted')}
            >
              <PaneGlyph icon={RealtimeIcon} />
            </button>
            {cullingMenu && <div className={cn('flex', JOINED_DIVIDER_CLASS)}>
              <VisibilityMenu
                align='left'
                title={editing
                  ? 'Culling view: the pane being edited is the one the other panes show the culling of'
                  : 'Culling view: show what the pane being edited culls. It is left out here and drawn as a tinted wireframe'}
                trigger={<PaneGlyph icon={CullingIcon} />}
                triggerClassName={cn(ITEM, cullingOn && !editing ? 'bg-primary/20' : !cullingOn && 'text-muted')}
                disabled={editing}
                items={PANE_CULLING_KEYS.map(key => ({
                  key,
                  label: PANE_CULLING_LABELS[key],
                  checked: culling[key],
                  onChange: (on: boolean) => panes.setCulling(i, key, on),
                  doc: cullingMenu.doc(key),
                }))}
                footer={
                  <div className='mt-1.5 flex flex-col gap-0.5 border-t border-border-subtle px-1 pt-1.5'>
                    {GHOST_SWATCHES.map(s => (
                      <div key={s.label} className='flex items-center gap-1.5 text-ui-xs text-muted'>
                        <span className='inline-block h-2 w-2 rounded-sm' style={{ background: s.color }} />
                        {s.label}
                      </div>
                    ))}
                  </div>
                }
              />
            </div>}
            {extra?.(i)}
          </div>
        </div>
      );
    })}
  </>;
}
