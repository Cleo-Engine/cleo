import { useEffect, useState } from 'react';
import { getCreatorAsset, isProjectLinked, updateCreatorLinks, type CreatorAssetMeta } from '@cleo/app-kit/creatorLibrary';
import { Button, Hint, Modal, ModalFooter, ModalHeader, cn } from '@cleo/app-kit/ui';
import { DocScope } from '@cleo/app-kit/docs/DocScope';
import { closeAssetProjects, openSettings } from './settingsStore';
import { useStudioLinks } from './studioLinks';

// The Studio projects one asset goes to (the Assets explorer's "Studio Projects…", File ▸ Studio Projects for This
// Asset…, Settings ▸ Limited assets): every linked project -- the default, which takes in projects linked later --
// or only the ones ticked. A project left out keeps the copy it has, as it is (app-kit creatorLibrary/links.ts).

type Scope = 'every' | 'only';

export function AssetProjectsDialog({ assetId }: { assetId: string }) {
  const { directory, links, ready } = useStudioLinks();
  const [asset, setAsset] = useState<CreatorAssetMeta | null>(null);
  const [scope, setScope] = useState<Scope | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  useEffect(() => { void getCreatorAsset(assetId).then(setAsset); }, [assetId]);
  // The asset's current choice, once the settings are read (and not again: the window holds the edit).
  useEffect(() => {
    if (!ready || scope !== null) return;
    const only = links?.only[assetId];
    setScope(only ? 'only' : 'every');
    setPicked(new Set(only ?? []));
  }, [ready, links, assetId, scope]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) closeAssetProjects(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const projects = directory?.projects ?? [];
  const linked = projects.filter(p => isProjectLinked(links, p.id));
  // Ticked once but unlinked since: still shown, so the choice is not lost without a word.
  const stale = projects.filter(p => picked.has(p.id) && !isProjectLinked(links, p.id));
  const listed = [...linked, ...stale];
  const toggle = (id: string) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const apply = async () => {
    await updateCreatorLinks({ only: { asset: assetId, projects: scope === 'only' ? [...picked] : null } });
    closeAssetProjects();
  };
  const name = asset?.name ?? 'this asset';

  return (
    <Modal onClose={closeAssetProjects} className='w-[460px] max-w-[94vw]' overlayClassName='z-[60]'>
      <DocScope page='creator/index' section='Studio projects'>
        <ModalHeader title='Studio projects' doc='creator/index#studio-projects' aside={name} />
        <div className='px-4 py-3 flex flex-col gap-2 text-ui'>
          {!ready ? <p className='text-ui-sm text-muted'>Reading Studio’s projects…</p> : !directory ? (
            <p className='text-ui-sm text-muted'>Studio has not listed its projects yet: open Cleo Studio once, then choose here.</p>
          ) : <>
            <p className='text-ui-sm text-muted'>Send <span className='text-fg'>{name}</span> to:</p>
            <label className='flex items-center gap-2 cursor-pointer'>
              <input type='radio' name='scope' checked={scope === 'every'} onChange={() => setScope('every')} className='accent-primary' />
              <span>Every linked project <span className='text-muted'>({linked.length})</span></span>
            </label>
            <label className='flex items-center gap-2 cursor-pointer'>
              <input type='radio' name='scope' checked={scope === 'only'} onChange={() => setScope('only')} className='accent-primary' />
              <span>Only these projects</span>
            </label>
            <ul className={cn('ml-6 flex flex-col gap-0.5 max-h-[240px] overflow-y-auto', scope !== 'only' && 'opacity-50 pointer-events-none')}
              aria-disabled={scope !== 'only'}>
              {listed.map(p => {
                const off = !isProjectLinked(links, p.id);
                return (
                  <li key={p.id}>
                    <label className='flex items-center gap-2 cursor-pointer'>
                      <input type='checkbox' checked={picked.has(p.id)} onChange={() => toggle(p.id)} className='accent-primary'
                        disabled={scope !== 'only'} />
                      <span className={cn('truncate', off && 'text-muted')}>{p.name}</span>
                      {off && <span className='text-ui-sm text-warning shrink-0'>not linked</span>}
                    </label>
                  </li>
                );
              })}
              {!listed.length && (
                <li className='text-ui-sm text-muted'>
                  No project is linked.{' '}
                  <button type='button' className='underline' onClick={() => { closeAssetProjects(); openSettings('projects'); }}>Link projects…</button>
                </li>
              )}
            </ul>
            <Hint>A project left out keeps the copy it has, as it is; put it back on the list to bring it up to date.</Hint>
          </>}
        </div>
        <ModalFooter>
          <Button onClick={closeAssetProjects}>Cancel</Button>
          <Button variant='primary' disabled={!ready || !directory || scope === null} onClick={() => void apply()}>Apply</Button>
        </ModalFooter>
      </DocScope>
    </Modal>
  );
}
