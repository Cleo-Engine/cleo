import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { listCreatorAssets, isProjectLinked, updateCreatorLinks, type CreatorAssetMeta, type StudioProjectEntry } from '@cleo/app-kit/creatorLibrary';
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore';
import { DocScope } from '@cleo/app-kit/docs/DocScope';
import {
  ACTIVE_TINT, Button, Collapsable, Field, Hint, ImageIcon, Modal, ModalHeader, SearchIcon, Section, SegmentedControl, Toggle,
  cn, controlClass,
} from '@cleo/app-kit/ui';
import { OPTION_LABEL, OptionsPageBody } from '@cleo/app-kit/ui/OptionsShell';
import { useBackendChoice } from '../backendChoice';
import { libraryConnection } from '../editorLibrary';
import { openEditor } from '../openEditor';
import {
  SEARCH_FROM, initialOrder, linkSummary, projectMeta, unlinkAllPrompt, visibleProjects, type LinkFilter,
} from './projectList';
import { closeSettings, openAssetProjects, settingsUi, showSettingsSection, type SettingsSection } from './settingsStore';
import { setProjectLinked, useStudioLinks } from './studioLinks';
import { AssetProjectsDialog } from './AssetProjectsDialog';

// Cleo Creator's Settings (File ▸ Settings…, Ctrl+,, the gear at the top right): a window over any mode, with its
// sections down the left. Changes apply at once -- there is nothing to save. The explanations are in
// docs/creator/index.md › Settings, which the section and field labels' hover cards read.
//
//   Studio projects  which of Studio's projects receive what is saved here (app-kit creatorLibrary/links.ts), and
//                    the assets limited to some of them;
//   Graphics         WebGL 2 or WebGPU (as View ▸ has it).

const SECTIONS: { value: SettingsSection; label: string }[] = [
  { value: 'projects', label: 'Studio projects' },
  { value: 'graphics', label: 'Graphics' },
];

/** The Settings window and the per-asset Studio projects window, whichever is open. Mounted once, in the Shell. */
export function SettingsHost() {
  const ui = useSyncExternalStore(settingsUi.subscribe, settingsUi.getSnapshot);
  return <>
    {ui.settings && <SettingsDialog section={ui.settings} />}
    {ui.assetProjects && <AssetProjectsDialog assetId={ui.assetProjects} />}
  </>;
}

function SettingsDialog({ section }: { section: SettingsSection }) {
  // Escape closes, unless a window raised over this one has it (a confirmation's DialogHost stops it first).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || settingsUi.getSnapshot().assetProjects) return;
      closeSettings();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  return (
    <Modal onClose={closeSettings} className='w-[780px] max-w-[94vw] h-[600px] max-h-[88vh] flex flex-col overflow-hidden'>
      <DocScope page='creator/index' section='Settings'>
        <ModalHeader title='Settings' doc='creator/index#settings' />
        <div className='flex flex-1 min-h-0'>
          <nav className='w-[170px] shrink-0 border-r border-control p-2 flex flex-col gap-0.5' aria-label='Settings sections'>
            {SECTIONS.map(s => (
              <button key={s.value} type='button' onClick={() => showSettingsSection(s.value)}
                aria-current={s.value === section ? 'page' : undefined}
                className={cn('text-left text-ui px-2 py-1 rounded', s.value === section ? ACTIVE_TINT : 'text-fg hover:bg-control-hover')}>
                {s.label}
              </button>
            ))}
          </nav>
          <div className='flex-1 min-w-0 min-h-0'>
            {section === 'projects' ? <StudioProjectsSection /> : <GraphicsSection />}
          </div>
        </div>
      </DocScope>
    </Modal>
  );
}

// --- Studio projects ------------------------------------------------------------------------------------------

const FILTERS: { value: LinkFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'linked', label: 'Linked' },
  { value: 'unlinked', label: 'Not linked' },
];

function StudioProjectsSection() {
  const { directory, links, ready, error } = useStudioLinks();
  const projects = directory?.projects ?? [];
  // Frozen while the page is open (projectList.ts): a row does not jump away when it is switched.
  const orderRef = useRef<string[] | null>(null);
  if (!orderRef.current && directory) orderRef.current = initialOrder(directory.projects);
  const [filter, setFilter] = useState<LinkFilter>('all');
  const [query, setQuery] = useState('');
  const rows = visibleProjects(projects, orderRef.current ?? [], links, filter, query);
  const linkedCount = projects.filter(p => isProjectLinked(links, p.id)).length;
  const connection = libraryConnection();

  const linkAll = () => updateCreatorLinks({ link: projects.map(p => ({ project: p.id, on: true })) });
  const unlinkAll = async () => {
    const prompt = unlinkAllPrompt(projects, links);
    if (prompt && !await confirmDialog({ ...prompt, tone: 'warning', confirmLabel: 'Unlink' })) return;
    await updateCreatorLinks({ link: projects.map(p => ({ project: p.id, on: false })) });
  };

  let body: ReactNode;
  if (connection.kind === 'unreached') {
    body = <Notice title='Not connected to Cleo Studio'>
      The Creator could not reach Studio at {connection.origin} ({connection.reason}), so what you save stays in this browser.
      Reload to try again.
    </Notice>;
  } else if (error) {
    body = <Notice title='The Creator library could not be read'>{error}</Notice>;
  } else if (!ready) {
    body = <p className='text-ui-sm text-muted py-2'>Reading Studio’s projects…</p>;
  } else if (!directory) {
    body = <Notice title='Studio has not listed its projects yet' action={<Button size='sm' onClick={openEditor}>Open Cleo Studio</Button>}>
      Open Cleo Studio once, and its projects appear here to link.
    </Notice>;
  } else if (!projects.length) {
    body = <Notice title='Studio has no projects yet' action={<Button size='sm' onClick={openEditor}>Open Cleo Studio</Button>}>
      Create one in Cleo Studio, then link it here.
    </Notice>;
  } else {
    body = <>
      <div className='flex items-center gap-2 mb-2'>
        {projects.length >= SEARCH_FROM && (
          <label className='relative block flex-1 min-w-0'>
            <span className='absolute left-1.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-dim pointer-events-none'><SearchIcon /></span>
            <input value={query} onChange={e => setQuery(e.target.value)} placeholder='Search projects'
              aria-label='Search projects' className={cn(controlClass, 'w-full pl-6')} />
          </label>
        )}
        <SegmentedControl options={FILTERS} value={filter} onChange={setFilter} size='sm' />
        <span className='flex-1' />
        <Button size='sm' disabled={linkedCount === projects.length} onClick={() => void linkAll()}
          title='Link every project listed: each receives what you save here'>Link all</Button>
        <Button size='sm' disabled={linkedCount === 0} onClick={() => void unlinkAll()}
          title='Unlink every project: each keeps the Creator assets it has, as they are'>Unlink all</Button>
      </div>
      <ul className='flex flex-col border border-control rounded divide-y divide-border-subtle' aria-label='Studio projects'>
        {rows.map(p => <ProjectRow key={p.id} project={p} linked={isProjectLinked(links, p.id)} />)}
        {!rows.length && <li className='px-3 py-3 text-ui-sm text-muted'>No project matches.</li>}
      </ul>
      <Hint className='mt-2'>Linked projects update at once if they are open in Studio, otherwise the next time they open.</Hint>
      <Hint>New projects are not linked until you switch them on here, or in Studio’s Options ▸ Project ▸ General.</Hint>
    </>;
  }

  return (
    <OptionsPageBody>
      <Section title='Studio projects' right={directory && projects.length ? <span className='text-ui-sm text-muted'>{linkSummary(projects, links)}</span> : undefined}>
        <p className='text-ui-sm text-muted mb-2'>
          What you save here goes to the linked projects, in their /Creator folder, and follows every change you make.
          A project you unlink keeps the Creator assets it has, as they are; link it again to bring them up to date.
        </p>
        {body}
      </Section>
      {directory && projects.length > 0 && <LimitedAssets projects={projects} only={links?.only ?? {}} />}
    </OptionsPageBody>
  );
}

function ProjectRow({ project, linked }: { project: StudioProjectEntry; linked: boolean }) {
  const now = useMemo(() => Date.now(), []);
  return (
    <li className='flex items-center gap-3 px-2 py-1.5'>
      <div className='w-16 h-9 shrink-0 rounded-sm overflow-hidden bg-surface-sunken border border-border-subtle flex items-center justify-center text-dim'>
        {project.image
          ? <img src={project.image} alt='' className='w-full h-full object-cover' draggable={false} />
          : <span className='w-4 h-4'><ImageIcon /></span>}
      </div>
      <div className='flex-1 min-w-0'>
        <div className='text-ui text-fg truncate' title={project.name}>{project.name}</div>
        <div className='text-ui-sm text-muted truncate'>{projectMeta(project, now)}</div>
      </div>
      <Toggle checked={linked} doc={false} onChange={on => void setProjectLinked(project, on)}
        title={linked ? `${project.name} receives what you save here. Switch off to unlink it.` : `Link ${project.name}: it receives what you save here`}
        label={<span className={cn('w-[64px] text-ui-sm', linked ? 'text-fg' : 'text-muted')}>{linked ? 'Linked' : 'Not linked'}</span>} />
    </li>
  );
}

/** The assets set to "only these projects", each with the projects it goes to and a way to change them. */
function LimitedAssets({ projects, only }: { projects: StudioProjectEntry[]; only: Record<string, string[]> }) {
  const [assets, setAssets] = useState<CreatorAssetMeta[]>([]);
  const ids = Object.keys(only).sort().join(',');
  useEffect(() => {
    let alive = true;
    listCreatorAssets().then(all => { if (alive) setAssets(all.filter(a => !a.deleted && only[a.id])); }, () => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  if (!assets.length) return null;
  const nameOf = (id: string) => projects.find(p => p.id === id)?.name;
  return (
    <Collapsable title='Limited assets' badge={<span className='text-ui-sm text-muted'>{assets.length}</span>} persistKey='creator.settings.limited'>
      <p className='text-ui-sm text-muted mb-1'>These go only to the projects listed (of the linked ones), not to every linked project.</p>
      <ul className='flex flex-col gap-0.5'>
        {assets.map(a => {
          const names = (only[a.id] ?? []).map(nameOf).filter(Boolean).join(', ') || 'no project';
          return (
            <li key={a.id} className='flex items-center gap-2 px-1 py-0.5'>
              <span className='text-ui truncate min-w-0'>{a.name}</span>
              <span className='text-ui-sm text-muted truncate flex-1 min-w-0' title={names}>only {names}</span>
              <Button size='sm' onClick={() => openAssetProjects(a.id)}>Change…</Button>
            </li>
          );
        })}
      </ul>
    </Collapsable>
  );
}

function Notice({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className='rounded border border-control bg-surface-sunken px-3 py-2 flex items-start gap-3'>
      <div className='flex-1 min-w-0'>
        <div className='text-ui text-fg'>{title}</div>
        <div className='text-ui-sm text-muted'>{children}</div>
      </div>
      {action}
    </div>
  );
}

// --- Graphics --------------------------------------------------------------------------------------------------

function GraphicsSection() {
  const backend = useBackendChoice();
  return (
    <OptionsPageBody>
      <Section title='Graphics'>
        <Field label='Renderer' labelClassName={OPTION_LABEL}>
          <SegmentedControl size='sm' value={backend.preference} onChange={b => backend.choose(b)} options={[
            { value: 'webgl2', label: 'WebGL 2', title: 'Render with WebGL 2. No compute: erosion and fluid run on the CPU. Reloads.' },
            { value: 'webgpu', label: 'WebGPU', disabled: !!backend.gpuReason,
              title: backend.gpuReason ?? 'Render with WebGPU. Enables GPU compute for pipe erosion and the fluid solver. Reloads.' },
          ]} />
        </Field>
        <Hint className='ml-[158px]'>Running: {backend.status}. Switching reloads the Creator; your work is kept.</Hint>
      </Section>
    </OptionsPageBody>
  );
}
