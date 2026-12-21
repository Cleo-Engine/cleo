import { useEffect, useState } from 'react';
import { Popover, cn } from '@cleo/app-kit/ui';
import { CloseIcon } from '@cleo/app-kit/ui/icons';
import { TAB_ACTIVE, TAB_BASE } from '@cleo/app-kit/ui/activeStyles';
import type { CreatorAssetState, TabStart } from '../core/useCreatorAsset';

// A mode's open projects as tabs (core/useCreatorAsset.tsx): each a saved asset (its dot green once the last change
// reached the library, amber while saving -- or, in a mode that bakes by hand, while it has unbaked changes) or a draft
// (no Studio project has it until File ▸ Save as Asset). Click
// to show one, double-click to rename, middle-click or × to close; + starts a new project from one of the mode's
// starts or a copy of the one shown. File ▸ New… opens the same menu (`openNewTabMenu`).

const listeners = new Set<() => void>();
/** Open the shown mode's New menu (File ▸ New…). */
export function openNewTabMenu(): void { for (const l of listeners) l(); }

export function DocumentTabs<D>({ state }: { state: CreatorAssetState<D> }) {
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    const open = () => setMenu(true);
    listeners.add(open);
    return () => { listeners.delete(open); };
  }, []);
  const groups = new Map<string, TabStart<D>[]>();
  for (const s of state.starts) {
    const g = s.group ?? '';
    groups.set(g, [...(groups.get(g) ?? []), s]);
  }

  return (
    <div className='flex h-7 shrink-0 items-stretch border-b border-border bg-surface' role='tablist' aria-label='Open projects'>
      <div className='flex min-w-0 items-stretch overflow-x-auto'>
        {state.tabs.map(t => {
          const shown = t.id === state.active?.id;
          const saving = shown && !t.draft && !state.syncedRevision;
          const unbaked = !t.draft && state.isUnbaked(t.id);
          return (
            <div key={t.id} role='tab' aria-selected={shown} tabIndex={0}
                 className={cn('group flex max-w-[220px] shrink-0 cursor-default items-center gap-1.5 border-r border-border pl-2.5 pr-1 text-ui-sm', TAB_BASE, shown && TAB_ACTIVE)}
                 title={t.draft ? `${t.name}: a draft, not in Studio until File ▸ Save as Asset`
                   : unbaked ? `${t.name}: unbaked changes. Studio keeps the last bake until Bake`
                   : `${t.name}: ${saving ? 'saving…' : state.manualBake ? 'baked, Studio has it' : 'saved, syncs to Studio'}`}
                 onClick={() => { if (!shown) void state.open(t.id); }}
                 onDoubleClick={() => void state.renameTab(t.id)}
                 onAuxClick={e => { if (e.button === 1) { e.preventDefault(); void state.closeTab(t.id); } }}
                 onKeyDown={e => { if (e.key === 'Enter' && !shown) void state.open(t.id); }}>
              {t.draft
                ? <span className='inline-block h-2 w-2 shrink-0 rounded-full border border-dim' />
                : <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', saving || unbaked ? 'bg-warning' : 'bg-success')}
                        aria-label={unbaked ? 'unbaked changes' : undefined} />}
              <span className={cn('truncate', t.draft && 'italic')}>{t.name}</span>
              {t.draft && state.isEdited(t.id) && <span className='shrink-0 text-dim' aria-label='edited'>•</span>}
              <button type='button' className='ml-0.5 grid h-4 w-4 shrink-0 place-items-center rounded text-muted opacity-0 hover:bg-control-hover hover:text-fg group-hover:opacity-100 focus:opacity-100'
                      title={t.draft ? 'Close (a draft is thrown away unless saved)' : 'Close (it stays in the library, in Assets)'}
                      onClick={e => { e.stopPropagation(); void state.closeTab(t.id); }}>
                <span className='block h-2.5 w-2.5'><CloseIcon /></span>
              </button>
            </div>
          );
        })}
      </div>
      <Popover open={menu} onOpenChange={setMenu} align='left'
               title='A new project in a tab: from a start, or a copy of this one'
               triggerClassName='h-full px-2 text-muted hover:bg-control/50 hover:text-fg text-ui'
               className='max-h-[60vh] w-64 overflow-y-auto py-1'
               trigger='+'>
        {close => [...groups].map(([group, starts]) => (
          <div key={group || 'starts'} className='py-0.5'>
            {group && <div className='px-2.5 pb-0.5 pt-1 text-ui-xs uppercase tracking-wide text-dim'>{group}</div>}
            {starts.map(s => (
              <button key={s.id} type='button' title={s.description}
                      className='block w-full truncate px-2.5 py-1 text-left text-ui-sm text-fg hover:bg-control-hover'
                      onClick={() => { close(); void state.newTab(s); }}>
                {s.label}
              </button>
            ))}
          </div>
        ))}
      </Popover>
    </div>
  );
}
