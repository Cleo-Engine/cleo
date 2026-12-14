import { useEffect, useState } from 'react';
import {
  creatorChannel, getCreatorLinks, getStudioDirectory, linkedProjects, unlinkPrompt, updateCreatorLinks,
  type CreatorLinkSettings, type StudioProjectDirectory, type StudioProjectEntry,
} from '@cleo/app-kit/creatorLibrary';
import { confirmDialog } from '@cleo/app-kit/feedback/dialogStore';
import { destinationLine, followsLine } from './projectList';

// Studio's projects and which of them are linked, as the Creator sees them (app-kit creatorLibrary/links.ts): the
// list Studio publishes and the link settings, kept live from the library's channel -- a project switched in
// Studio's Options, or another Creator window, shows here at once.

export interface StudioLinks {
  /** Studio's projects; null until any Studio has listed them (Studio has not run since the Creator learnt to ask). */
  directory: StudioProjectDirectory | null;
  links: CreatorLinkSettings | null;
  /** False until the first read answers. */
  ready: boolean;
  /** Why the library could not be read. */
  error: string | null;
}

export function useStudioLinks(): StudioLinks {
  const [state, setState] = useState<StudioLinks>({ directory: null, links: null, ready: false, error: null });
  useEffect(() => {
    let alive = true;
    const read = () => {
      Promise.all([getStudioDirectory(), getCreatorLinks()]).then(
        ([directory, links]) => { if (alive) setState({ directory, links, ready: true, error: null }); },
        (e: unknown) => { if (alive) setState(s => ({ ...s, ready: true, error: String((e as Error)?.message ?? e) })); },
      );
    };
    read();
    const off = creatorChannel().subscribe(msg => { if (msg?.type === 'links' || msg?.type === 'directory') read(); });
    return () => { alive = false; off(); };
  }, []);
  return state;
}

/** The linked projects, of what Studio listed. */
export function useLinkedProjects(): { linked: StudioProjectEntry[]; known: boolean } {
  const { directory, links } = useStudioLinks();
  return { linked: linkedProjects(links, directory?.projects ?? []), known: !!directory };
}

/** Link or unlink one project; unlinking one that holds Creator assets asks first. */
export async function setProjectLinked(project: StudioProjectEntry, on: boolean): Promise<void> {
  if (!on && project.creatorAssets > 0) {
    const { title, message } = unlinkPrompt(project.name, project.creatorAssets);
    if (!await confirmDialog({ title, message, tone: 'warning', confirmLabel: 'Unlink' })) return;
  }
  await updateCreatorLinks({ link: [{ project: project.id, on }] });
}

/** How many projects are linked, of what Studio listed; null when Studio has not listed them (or the library is unreadable). */
export async function linkedCount(): Promise<number | null> {
  try {
    const [directory, links] = await Promise.all([getStudioDirectory(), getCreatorLinks()]);
    return directory ? linkedProjects(links, directory.projects).length : null;
  } catch { return null; }
}

/** Where a saved asset goes, in a sentence: the Save as prompt's (`manualBake`: the mode bakes by hand). */
export async function whereSavedAssetsGo(manualBake?: boolean): Promise<string> {
  const n = await linkedCount();
  return n === null
    ? `Saved assets appear in Cleo Studio under /Creator, in each linked project, and ${followsLine(manualBake).replace(/^follows/, 'follow')}.`
    : destinationLine(n, manualBake);
}
