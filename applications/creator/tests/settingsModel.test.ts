import { describe, expect, it } from 'vitest';
import { applyLinkChange, unlinkPrompt, type StudioProjectEntry } from '@cleo/app-kit/creatorLibrary';
import {
  destinationLine, initialOrder, inOrder, linkSummary, projectMeta, timeAgo, unlinkAllPrompt, visibleProjects,
} from '../src/app/settings/projectList';

// Settings ▸ Studio projects, as data (src/app/settings/projectList.ts): the order rows keep while the page is open,
// the filter and search, and the words around them.

const H = 3600_000, D = 24 * H;
const NOW = Date.UTC(2026, 11, 11, 12);
const p = (id: string, name: string, ago: number, creatorAssets = 0, folder = true): StudioProjectEntry =>
  ({ id, name, updatedAt: NOW - ago, folder, creatorAssets });
const projects = [p('a', 'Sandbox', 3 * D, 2), p('b', 'Valley Tour', 2 * H, 14), p('c', 'Dungeon', 20 * D, 0, false), p('d', 'Valley Test', 2 * H)];
const links = applyLinkChange(null, { link: [{ project: 'b', on: true }, { project: 'a', on: true }] });

describe('the Studio projects list', () => {
  it('starts most recently edited first, ties by name, and keeps that order while open', () => {
    const order = initialOrder(projects);
    expect(order).toEqual(['d', 'b', 'a', 'c']);
    // Sandbox edited since (Studio republished its list): it stays where it was.
    const later = projects.map(x => x.id === 'a' ? { ...x, updatedAt: NOW } : x);
    expect(inOrder(later, order).map(x => x.id)).toEqual(['d', 'b', 'a', 'c']);
    // A project made meanwhile goes at the end.
    expect(inOrder([...later, p('e', 'New', 0)], order).map(x => x.id)).toEqual(['d', 'b', 'a', 'c', 'e']);
  });

  it('filters by linked or not, and searches every word of the name', () => {
    const order = initialOrder(projects);
    expect(visibleProjects(projects, order, links, 'linked', '').map(x => x.id)).toEqual(['b', 'a']);
    expect(visibleProjects(projects, order, links, 'unlinked', '').map(x => x.id)).toEqual(['d', 'c']);
    expect(visibleProjects(projects, order, links, 'all', 'valley').map(x => x.id)).toEqual(['d', 'b']);
    expect(visibleProjects(projects, order, links, 'all', '  TOUR valley ').map(x => x.id)).toEqual(['b']);
    expect(visibleProjects(projects, order, links, 'linked', 'test')).toEqual([]);
  });

  it('sums up how many are linked', () => {
    expect(linkSummary(projects, links)).toBe('2 of 4 projects linked');
    expect(linkSummary(projects, null)).toBe('None of 4 projects linked');
    expect(linkSummary(projects.slice(1, 2), links)).toBe('The project is linked');
    expect(linkSummary(projects.slice(0, 2), links)).toBe('All 2 projects linked');
    expect(linkSummary([], links)).toBe('No Studio projects');
  });

  it('describes each project in a line', () => {
    expect(projectMeta(projects[1], NOW)).toBe('Folder · edited 2 h ago · 14 Creator assets');
    expect(projectMeta(projects[2], NOW)).toBe('Browser · edited 2 weeks ago');
    expect(projectMeta(p('x', 'One', D, 1), NOW)).toBe('Folder · edited yesterday · 1 Creator asset');
    expect(timeAgo(NOW - 30_000, NOW)).toBe('just now');
    expect(timeAgo(NOW - 5 * 60_000, NOW)).toBe('5 min ago');
    expect(timeAgo(NOW - 4 * D, NOW)).toBe('4 days ago');
  });

  it('says where a save goes, nudging when nothing is linked', () => {
    expect(destinationLine(0)).toMatch(/^No Studio project is linked yet/);
    expect(destinationLine(1)).toMatch(/the 1 linked Studio project,/);
    expect(destinationLine(3)).toMatch(/the 3 linked Studio projects/);
    // A mode that bakes by hand: Studio follows each Bake, not every change.
    expect(destinationLine(2, true)).toMatch(/follows each Bake you make here\.$/);
    expect(destinationLine(2, false)).toMatch(/follows every change you make here\.$/);
    expect(destinationLine(2)).toMatch(/each time you Bake it\.$/);
  });

  it('asks before unlinking only when something would be left frozen, and says what is kept', () => {
    expect(unlinkPrompt('Valley Tour', 14)).toEqual({
      title: 'Unlink Valley Tour?',
      message: 'It keeps its 14 Creator assets as they are; they stop following the changes made in Cleo Creator. Link it again to bring them up to date.',
    });
    expect(unlinkPrompt('Sandbox', 1).message).toMatch(/its 1 Creator asset as it is; it stops/);
    expect(unlinkAllPrompt(projects, links)!.title).toBe('Unlink all 2 projects?');
    expect(unlinkAllPrompt(projects, links)!.message).toMatch(/\(16\)/);
    expect(unlinkAllPrompt(projects, applyLinkChange(null, { link: [{ project: 'd', on: true }] }))).toBeNull();
  });
});
