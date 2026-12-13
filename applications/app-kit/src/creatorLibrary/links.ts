// Which Studio projects the Creator's assets go to.
//
// A project receives the library only while it is LINKED, and an asset can be limited to some of the linked
// projects ("only these"). A project that stops receiving an asset -- unlinked, or left out of the asset's list --
// keeps the copy it has, frozen: its sync neither updates nor removes it, and linking it again brings it up to date
// (the sync's own records say how far behind it is). Nothing is linked by default; a Studio meeting no stored
// settings links the projects that already hold Creator assets, so an install that synced everywhere keeps doing so
// where it mattered (studio features/creator/creatorProjects.ts).
//
// Both records live in the library's `settings` store (store.ts), beside the assets, so the Creator on its own site
// reaches them through the storage frame like everything else:
//   'links'      CreatorLinkSettings: written by the Creator's Settings and Studio's Options, one change at a time
//                (`updateLinks` reads and writes in one transaction, so two windows' changes both land);
//   'directory'  StudioProjectDirectory: Studio's projects, as Studio last listed them. The Creator cannot read
//                Studio's own database from its site, so Studio publishes this whenever its project list changes.

/** The link settings: the linked projects, and the assets limited to some of them. */
export interface CreatorLinkSettings {
  /** Studio project id -> true while linked. */
  projects: Record<string, true>;
  /** Creator asset id -> the projects it goes to (of the linked ones). Absent: every linked project. */
  only: Record<string, string[]>;
  updatedAt: number;
}

/** One Studio project, as Studio lists it for the Creator. */
export interface StudioProjectEntry {
  id: string;
  name: string;
  /** Last edited (ms). */
  updatedAt: number;
  /** A small data URL: the project's cover, else its main scene's thumbnail. */
  image?: string;
  /** A folder project (the desktop app's), rather than one kept in the browser's storage. */
  folder: boolean;
  /** How many Creator assets the project holds (removed ones not counted). */
  creatorAssets: number;
}

export interface StudioProjectDirectory {
  updatedAt: number;
  projects: StudioProjectEntry[];
}

/** A change to the link settings: projects linked or unlinked, and one asset's list set (null: every linked project). */
export interface LinkChange {
  link?: { project: string; on: boolean }[];
  only?: { asset: string; projects: string[] | null };
}

export type CreatorSettingKey = 'links' | 'directory';

export const emptyLinkSettings = (): CreatorLinkSettings => ({ projects: {}, only: {}, updatedAt: 0 });

/** `s` with `change` made (a new object; `s` is left alone). */
export function applyLinkChange(s: CreatorLinkSettings | null | undefined, change: LinkChange, now = Date.now()): CreatorLinkSettings {
  const base = s ?? emptyLinkSettings();
  const projects = { ...base.projects };
  for (const { project, on } of change.link ?? []) {
    if (on) projects[project] = true; else delete projects[project];
  }
  const only = { ...base.only };
  if (change.only) {
    const { asset, projects: list } = change.only;
    if (list === null) delete only[asset]; else only[asset] = [...new Set(list)];
  }
  return { projects, only, updatedAt: now };
}

/** Whether project `projectId` is linked. */
export function isProjectLinked(s: CreatorLinkSettings | null | undefined, projectId: string): boolean {
  return !!s?.projects[projectId];
}

/** Whether project `projectId` receives asset `assetId`: linked, and on the asset's list if it has one. */
export function receives(s: CreatorLinkSettings | null | undefined, projectId: string, assetId: string): boolean {
  if (!s?.projects[projectId]) return false;
  const only = s.only[assetId];
  return !only || only.includes(projectId);
}

/** The linked projects of `directory`, in its order. */
export function linkedProjects(s: CreatorLinkSettings | null | undefined, directory: readonly StudioProjectEntry[]): StudioProjectEntry[] {
  return directory.filter(p => isProjectLinked(s, p.id));
}

/** The confirmation before unlinking a project that holds `count` Creator assets (the Creator's Settings, Studio's Options). */
export function unlinkPrompt(projectName: string, count: number): { title: string; message: string } {
  const kept = count === 1
    ? 'It keeps its 1 Creator asset as it is; it stops following the changes made in Cleo Creator. Link it again to bring it up to date.'
    : `It keeps its ${count} Creator assets as they are; they stop following the changes made in Cleo Creator. Link it again to bring them up to date.`;
  return { title: `Unlink ${projectName}?`, message: kept };
}

/** The projects asset `assetId` goes to, of `directory`. */
export function projectsReceiving(s: CreatorLinkSettings | null | undefined, directory: readonly StudioProjectEntry[], assetId: string): StudioProjectEntry[] {
  return directory.filter(p => receives(s, p.id, assetId));
}
