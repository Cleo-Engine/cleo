// The Settings ▸ Studio projects list, as data: what it shows, in what order, and the words around it. Pure, so the
// rules are tested without a page (tests/settingsModel.test.ts).
//
// The order is frozen while the page is open -- most recently edited first, as Studio's launcher has it, taken when
// the list first arrives -- so a row never jumps away from the pointer when it is switched. A project Studio adds
// meanwhile goes at the end.

import { isProjectLinked, type CreatorLinkSettings, type StudioProjectEntry } from '@cleo/app-kit/creatorLibrary';

export type LinkFilter = 'all' | 'linked' | 'unlinked';

/** Above this many projects the list gets a search field. */
export const SEARCH_FROM = 7;

/** The ids in the order the page shows them: most recently edited first (then by name). */
export function initialOrder(projects: readonly StudioProjectEntry[]): string[] {
  return [...projects].sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name)).map(p => p.id);
}

/** `projects` in the frozen `order`; any not in it (new since the page opened) after, newest first. */
export function inOrder(projects: readonly StudioProjectEntry[], order: readonly string[]): StudioProjectEntry[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const known = projects.filter(p => at.has(p.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  const fresh = projects.filter(p => !at.has(p.id));
  return [...known, ...initialOrder(fresh).map(id => fresh.find(p => p.id === id)!)];
}

/** The rows shown: in order, through the filter and the search (any word of the name, case ignored). */
export function visibleProjects(
  projects: readonly StudioProjectEntry[], order: readonly string[], links: CreatorLinkSettings | null,
  filter: LinkFilter, query: string,
): StudioProjectEntry[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return inOrder(projects, order).filter(p => {
    const linked = isProjectLinked(links, p.id);
    if (filter === 'linked' && !linked) return false;
    if (filter === 'unlinked' && linked) return false;
    const name = p.name.toLowerCase();
    return words.every(w => name.includes(w));
  });
}

/** How many of the projects are linked: "3 of 8 projects linked". */
export function linkSummary(projects: readonly StudioProjectEntry[], links: CreatorLinkSettings | null): string {
  const linked = projects.filter(p => isProjectLinked(links, p.id)).length;
  if (!projects.length) return 'No Studio projects';
  if (!linked) return projects.length === 1 ? 'The project is not linked' : `None of ${projects.length} projects linked`;
  if (linked === projects.length) return projects.length === 1 ? 'The project is linked' : `All ${projects.length} projects linked`;
  return `${linked} of ${projects.length} projects linked`;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", "3 weeks ago", else the date. */
export function timeAgo(ms: number, now = Date.now()): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const days = Math.floor(s / 86400);
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(ms).toLocaleDateString();
}

/** A row's second line: "Folder · edited 2 h ago · 14 Creator assets". */
export function projectMeta(p: StudioProjectEntry, now = Date.now()): string {
  const parts = [p.folder ? 'Folder' : 'Browser', `edited ${timeAgo(p.updatedAt, now)}`];
  if (p.creatorAssets) parts.push(p.creatorAssets === 1 ? '1 Creator asset' : `${p.creatorAssets} Creator assets`);
  return parts.join(' · ');
}

/**
 * Where a saved asset goes, in a sentence (the Home page, the Save as prompt). `manualBake`: the asking mode bakes by
 * hand (Foliage, FX, World), so Studio follows each Bake; false, every change; undefined (Home), both said.
 */
export function destinationLine(linked: number, manualBake?: boolean): string {
  if (linked === 0) return 'No Studio project is linked yet: what you save stays in the Creator until you link one.';
  const where = linked === 1 ? 'the 1 linked Studio project' : `the ${linked} linked Studio projects`;
  return `What you save goes to ${where}, under /Creator, and ${followsLine(manualBake)}.`;
}

/** What a saved asset follows: see {@link destinationLine}. */
export function followsLine(manualBake?: boolean): string {
  if (manualBake === undefined) return 'follows what you make here: a motion as you edit it, a plant, an effect or a world each time you Bake it';
  return manualBake ? 'follows each Bake you make here' : 'follows every change you make here';
}

/** The confirmation before unlinking every linked project, or null when none holds Creator assets. */
export function unlinkAllPrompt(projects: readonly StudioProjectEntry[], links: CreatorLinkSettings | null): { title: string; message: string } | null {
  const linked = projects.filter(p => isProjectLinked(links, p.id));
  const assets = linked.reduce((n, p) => n + p.creatorAssets, 0);
  if (!assets) return null;
  return {
    title: `Unlink ${linked.length === 1 ? linked[0].name : `all ${linked.length} projects`}?`,
    message: `${linked.length === 1 ? 'It keeps' : 'They keep'} the Creator assets ${linked.length === 1 ? 'it has' : 'they have'} (${assets}) as they are; they stop following the changes made here. Link them again to bring them up to date.`,
  };
}
