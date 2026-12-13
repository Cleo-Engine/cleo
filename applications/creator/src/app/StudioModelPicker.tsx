import { useEffect, useState } from 'react';
import { Button, DocScope, Modal, ModalFooter, ModalHeader, cn, hintClass } from '@cleo/app-kit/ui';
import { ACTIVE_TINT } from '@cleo/app-kit/ui/activeStyles';
import {
  getCreatorLinks, getStudioDirectory, studioProjectModels, type StudioModelSummary, type StudioProjectEntry,
} from '@cleo/app-kit/creatorLibrary';
import { usePickRequest } from './studioModelPickStore';

// Assets ▸ + Add ▸ From a Studio project…: a model already in a linked Studio project (downloaded from an asset
// source, imported there) picked to become a Character, without its files being imported again. The linked projects
// on the left, the picked one's models on the right; Use goes on to the review (core/studioModelImport.ts).
// Mounted once (index.tsx); asked through studioModelPickStore.ts.

export function StudioModelPicker() {
  const request = usePickRequest();
  const [projects, setProjects] = useState<StudioProjectEntry[] | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [models, setModels] = useState<StudioModelSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  // The linked projects, as Studio last listed them.
  useEffect(() => {
    if (!request) return;
    let live = true;
    setProjects(null); setProject(null); setModels(null); setPicked(null); setError(null);
    void (async () => {
      const [dir, links] = await Promise.all([getStudioDirectory(), getCreatorLinks()]);
      if (!live) return;
      const linked = (dir?.projects ?? []).filter(p => links.projects[p.id]);
      setProjects(linked);
      if (linked.length) setProject(linked[0].id);
    })();
    return () => { live = false; };
  }, [request]);

  // The picked project's models.
  useEffect(() => {
    if (!project) return;
    let live = true;
    setModels(null); setPicked(null); setError(null);
    studioProjectModels(project)
      .then(list => { if (live) setModels(list); })
      .catch(e => { if (live) { setModels([]); setError(String((e as Error)?.message ?? e)); } });
    return () => { live = false; };
  }, [project]);

  if (!request) return null;
  const projectEntry = projects?.find(p => p.id === project) ?? null;
  const use = (modelId = picked) => {
    if (!modelId || !projectEntry) return;
    request.settle({ projectId: projectEntry.id, projectName: projectEntry.name, modelId });
  };

  return (
    <Modal onClose={() => request.settle(null)} className='w-[780px]'>
     <DocScope page='creator/motion' section='from-a-studio-project'>
      <ModalHeader title='From a Studio project' doc='creator/motion#from-a-studio-project' />
      <div className='flex h-[420px] text-ui'>
        <div className='w-52 shrink-0 overflow-y-auto border-r border-border p-2 space-y-1'>
          {projects === null && <p className='text-muted'>Reading the projects…</p>}
          {projects?.length === 0 && (
            <p className={hintClass}>No Studio project is linked. Link one in <b>Settings ▸ Studio projects</b> (or in Studio's Options), then its models show here.</p>
          )}
          {projects?.map(p => (
            <button key={p.id} type='button' onClick={() => setProject(p.id)}
                    className={cn('flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-control-hover', p.id === project && ACTIVE_TINT)}
                    title={p.folder ? 'A folder project (the desktop app’s): its models as Studio last opened it' : undefined}>
              {p.image ? <img src={p.image} alt='' className='h-7 w-7 shrink-0 rounded object-cover' /> : <span className='h-7 w-7 shrink-0 rounded bg-control' />}
              <span className='min-w-0 truncate'>{p.name}</span>
            </button>
          ))}
        </div>
        <div className='min-w-0 flex-1 overflow-y-auto p-2'>
          {project && models === null && <p className='text-muted'>Reading its models…</p>}
          {error && <p className='text-danger-fg'>Could not read the project’s models: {error}</p>}
          {models?.length === 0 && !error && <p className={hintClass}>This project has no models yet.</p>}
          <div className='grid grid-cols-3 gap-2'>
            {models?.map(m => (
              <button key={m.id} type='button' onClick={() => setPicked(m.id)} onDoubleClick={() => use(m.id)}
                      className={cn('flex flex-col overflow-hidden rounded border border-control bg-surface text-left hover:border-fg/20', m.id === picked && ACTIVE_TINT)}>
                {m.thumbnail
                  ? <img src={m.thumbnail} alt='' className='aspect-square w-full bg-surface-sunken object-contain' />
                  : <span className='aspect-square w-full bg-surface-sunken' />}
                <span className='px-2 pt-1 truncate font-medium' title={m.name}>{m.name}</span>
                <span className={cn(hintClass, 'px-2 pb-1.5')}>
                  {m.rigged ? 'Rigged' : 'Static: rigged here'}
                  {m.morphs ? ` · ${m.morphs} face shape${m.morphs === 1 ? '' : 's'}` : ''}
                  {m.clips ? ` · ${m.clips} clip${m.clips === 1 ? '' : 's'}` : ''}
                  {m.source ? <><br />{m.source}</> : null}
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
      <ModalFooter>
        <span className={cn(hintClass, 'mr-auto')}>It stays linked: when the model changes in Studio, the character offers to update.</span>
        <Button onClick={() => request.settle(null)}>Cancel</Button>
        <Button variant='primary' disabled={!picked} onClick={() => use()}>Use</Button>
      </ModalFooter>
     </DocScope>
    </Modal>
  );
}
