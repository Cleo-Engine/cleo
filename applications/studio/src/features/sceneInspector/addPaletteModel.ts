import type React from 'react';
import {
  ADD_ITEMS, addItemCategory, addMenuCategories, findAddItem, offeredIn,
  type AddCategory, type AddDimension, type AddItem,
} from './addCatalog';
import { CameraIcon, ClothIcon, ControllerAddIcon, DataBindingIcon, LightIcon, ParticlesIcon, SkyAtmosphereIcon, SoundIcon, SpriteIcon } from './nodeIcons';
import { CubeIcon, TorusKnotIcon } from './primitiveIcons';
import { SliderIcon, StackIcon, TextIcon } from './uiIcons';
import { GroupIcon } from './menuIcons';

// What the Add palettes (AddNew.tsx) list, as data: the sections in their order, what a search finds and in what
// order, which section the list is scrolled to, and where the arrow keys go. Pure, so it is tested without React.

/** Which half of the catalog a palette shows. Two panels, one component. */
export type AddScope = 'scene' | 'ui';

/** A section of the palette's list: a catalog category, or what the person added lately or pinned. */
export type PaletteSectionId = AddCategory | 'recent' | 'favourites';

export interface PaletteSection {
  id: PaletteSectionId;
  label: string;
  /** Its docs entry, the rail button's hover card. */
  doc: string;
  items: AddItem[];
}

/** How many of the recently added elements Recent lists. */
export const RECENT_SHOWN = 8;

// Literal keys: the docs coverage test reads `doc: '…'` strings out of the source and checks each resolves.
export const PALETTE_DOCS = {
  recent: { doc: 'studio/scene-authoring#the-add-catalog::Recent' },
  favourites: { doc: 'studio/scene-authoring#the-add-catalog::Favourites' },
} as const;

/** The rail's glyph for each category: one of its own nodes' icons. A Record, so a new category needs one. */
export const ADD_CATEGORY_GLYPH: Record<AddCategory, React.ComponentType> = {
  gameplay: ControllerAddIcon,
  cameras: CameraIcon,
  lights: LightIcon,
  audio: SoundIcon,
  sprites: SpriteIcon,
  primitives: CubeIcon,
  complex: TorusKnotIcon,
  environment: SkyAtmosphereIcon,
  effects: ParticlesIcon,
  simulation: ClothIcon,
  data: DataBindingIcon,
  uiLayout: StackIcon,
  uiCore: TextIcon,
  uiWidgets: SliderIcon,
  uiPresets: GroupIcon,
};

export const isCategorySection = (id: PaletteSectionId): id is AddCategory => id !== 'recent' && id !== 'favourites';

export interface PaletteInput {
  scope: AddScope;
  dimension: AddDimension;
  /** False for an item of a feature the project leaves out. */
  allowed: (item: AddItem) => boolean;
  /** Item ids, most recent first (addPrefs). */
  recent: readonly string[];
  /** Item ids, in pinning order (addPrefs). */
  favourites: readonly string[];
  /** What is typed in the search field; blank lists everything. */
  query: string;
}

const CATALOG_ORDER = new Map(ADD_ITEMS.map((item, i) => [item.id, i]));

/** The items of `ids` this palette offers (its half of the catalog, its view, the project's features), in order. */
function offered(ids: readonly string[], input: PaletteInput, categories: ReadonlySet<AddCategory>): AddItem[] {
  const out: AddItem[] = [];
  for (const id of ids) {
    const item = findAddItem(id);
    if (item && offeredIn(item, input.dimension) && input.allowed(item) && categories.has(addItemCategory(item, input.dimension)))
      out.push(item);
  }
  return out;
}

/**
 * How well `item` answers a search, lower first, or null when it does not: 0 its whole label, 1 its label's start,
 * 2 a word of its label starting with every word typed, 3 its label holding them, 4 its category's name holding the
 * rest (so "lights" lists every light). Every word typed must be found somewhere.
 */
export function matchTier(item: AddItem, query: string, categoryLabel: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const label = item.label.toLowerCase();
  if (label === q) return 0;
  if (label.startsWith(q)) return 1;
  const labelWords = label.split(/[^a-z0-9]+/).filter(Boolean);
  const category = categoryLabel.toLowerCase();
  const categoryWords = category.split(/[^a-z0-9]+/).filter(Boolean);
  let tier = 2;
  for (const word of q.split(/\s+/).filter(Boolean)) {
    if (labelWords.some(w => w.startsWith(word))) continue;
    if (label.includes(word)) { tier = Math.max(tier, 3); continue; }
    if (categoryWords.some(w => w.startsWith(word))) { tier = 4; continue; }
    return null;
  }
  return tier;
}

type RankKey = readonly number[];

const compareKeys = (a: RankKey, b: RankKey): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

/**
 * What the palette lists. Browsing: Recent (when anything was added), Favourites (when anything is pinned), then
 * every category with something to offer, in the catalog's order (the 2D one first in a 2D view). Searching: only the
 * categories with a match, each holding only its matches, best first, and the categories ordered by their best match,
 * so the first item is what Enter adds. The whole label typed comes first, then what was added lately, then how well
 * the label matches, then the favourites; a match on the category's name alone comes after every label match.
 * Recent and Favourites are not listed while searching: their items show in their categories.
 */
export function paletteSections(input: PaletteInput): PaletteSection[] {
  const categories = addMenuCategories(input.scope, input.allowed, input.dimension);
  const offeredCategories = new Set(categories.map(c => c.category.value));
  const query = input.query.trim();

  if (!query) {
    const out: PaletteSection[] = [];
    const recent = offered(input.recent, input, offeredCategories).slice(0, RECENT_SHOWN);
    if (recent.length) out.push({ id: 'recent', label: 'Recent', doc: PALETTE_DOCS.recent.doc, items: recent });
    const favourites = offered(input.favourites, input, offeredCategories);
    if (favourites.length) out.push({ id: 'favourites', label: 'Favourites', doc: PALETTE_DOCS.favourites.doc, items: favourites });
    for (const { category, items } of categories) out.push({ id: category.value, label: category.label, doc: category.doc, items });
    return out;
  }

  const recentRank = new Map(input.recent.map((id, i) => [id, i]));
  const favourite = new Set(input.favourites);
  const ranked: { section: PaletteSection; best: RankKey }[] = [];
  for (const { category, items } of categories) {
    const hits: { item: AddItem; key: RankKey }[] = [];
    for (const item of items) {
      const tier = matchTier(item, query, category.label);
      if (tier === null) continue;
      const group = tier === 0 ? 0 : tier < 4 ? 1 : 2;
      hits.push({
        item,
        key: [group, recentRank.get(item.id) ?? Number.MAX_SAFE_INTEGER, tier, favourite.has(item.id) ? 0 : 1,
              CATALOG_ORDER.get(item.id) ?? 0],
      });
    }
    if (!hits.length) continue;
    hits.sort((a, b) => compareKeys(a.key, b.key));
    ranked.push({ section: { id: category.value, label: category.label, doc: category.doc, items: hits.map(h => h.item) }, best: hits[0].key });
  }
  ranked.sort((a, b) => compareKeys(a.best, b.best));
  return ranked.map(r => r.section);
}

/**
 * The section the list is in at `scrollTop`: the last whose top has reached the top of the view (`tops` are the
 * sections' offsets in the scroller, in order). At the very bottom it is the last one, which may be too short to
 * ever reach the top.
 */
export function activeSectionAt(tops: readonly number[], scrollTop: number, atBottom: boolean): number {
  if (!tops.length) return -1;
  if (atBottom) return tops.length - 1;
  let at = 0;
  for (let i = 0; i < tops.length; i++) if (tops[i] <= scrollTop + 1) at = i;
  return at;
}

export type HighlightMove = 'up' | 'down' | 'left' | 'right';

/**
 * Where the keyboard highlight goes from item `at` (counted through every section in order), the sections holding
 * `counts` items each, laid out `cols` to a row. Up and down keep the column, across sections too (clamped to a
 * shorter row); left and right step through the items in order. It stays put at either end.
 */
export function moveHighlight(counts: readonly number[], at: number, move: HighlightMove, cols: number): number {
  const total = counts.reduce((a, b) => a + b, 0);
  if (!total) return 0;
  const here = Math.min(Math.max(at, 0), total - 1);
  if (move === 'left') return Math.max(0, here - 1);
  if (move === 'right') return Math.min(total - 1, here + 1);

  const columns = Math.max(1, cols);
  let section = 0, start = 0;
  while (here >= start + counts[section]) { start += counts[section]; section++; }
  const index = here - start;
  const col = index % columns;

  if (move === 'down') {
    if (Math.floor(index / columns) < Math.floor((counts[section] - 1) / columns))
      return start + Math.min(index + columns, counts[section] - 1);
    let next = section + 1, nextStart = start + counts[section];
    while (next < counts.length && counts[next] === 0) { nextStart += counts[next]; next++; }
    return next < counts.length ? nextStart + Math.min(col, counts[next] - 1) : here;
  }

  if (index >= columns) return here - columns;
  let prev = section - 1, prevStart = start;
  while (prev >= 0 && counts[prev] === 0) prev--;
  if (prev < 0) return here;
  for (let s = section - 1; s >= prev; s--) prevStart -= counts[s];
  const lastRow = Math.floor((counts[prev] - 1) / columns);
  return prevStart + Math.min(lastRow * columns + col, counts[prev] - 1);
}

/** The category a palette opens at: the one remembered, if this palette still offers it, else its first. */
export function rememberedCategory(stored: string | null, offeredCategories: readonly AddCategory[]): AddCategory | null {
  if (stored && offeredCategories.includes(stored as AddCategory)) return stored as AddCategory;
  return offeredCategories[0] ?? null;
}
