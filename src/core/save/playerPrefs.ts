/**
 * The player's own preferences, kept between sessions in the application's save storage (IndexedDB on the web, the save
 * folder on the desktop): captions on or off and how they look, today. A document of its own in a reserved slot, which
 * the save menus never list (SaveGame leaves it out), read once at boot into memory and written back a moment after a
 * change.
 */

import { SAVE_FORMAT, SAVE_FORMAT_VERSION, type SaveDocument } from './doc';
import { getSaveStore, PLAYER_PREFS_SLOT } from './saveGame';

export { PLAYER_PREFS_SLOT };

let prefs: Record<string, unknown> = {};
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

/** Read the preferences from the save storage (the player calls it once, at boot). Missing or unreadable: none. */
export async function loadPlayerPrefs(): Promise<void> {
    const store = getSaveStore();
    if (!store) return;
    try {
        const doc = await store.read(PLAYER_PREFS_SLOT);
        prefs = doc && doc.globals && typeof doc.globals === 'object' ? { ...doc.globals } : {};
    } catch { prefs = {}; }
    for (const fn of [...listeners]) fn();
}

/** A preference, or `fallback` when the player has not set it. */
export function playerPref<T>(key: string, fallback: T): T {
    return key in prefs ? prefs[key] as T : fallback;
}

/** Whether the player has set it. */
export function hasPlayerPref(key: string): boolean { return key in prefs; }

/** Set a preference: kept now, written to the save storage a moment later (one write for a burst of changes). */
export function setPlayerPref(key: string, value: unknown): void {
    if (value === undefined) delete prefs[key]; else prefs[key] = value;
    for (const fn of [...listeners]) fn();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void writePlayerPrefs(); }, 300);
}

/** Hear about a change (a load, or a set). Returns the function that stops listening. */
export function onPlayerPrefs(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

/** Forget them all (a test, or a new application session in Studio). */
export function resetPlayerPrefs(): void { prefs = {}; if (timer) { clearTimeout(timer); timer = null; } }

async function writePlayerPrefs(): Promise<void> {
    const store = getSaveStore();
    if (!store) return;
    const doc: SaveDocument = {
        format: SAVE_FORMAT, formatVersion: SAVE_FORMAT_VERSION, gameVersion: 0, slot: PLAYER_PREFS_SLOT,
        label: 'Player preferences', savedAt: new Date().toISOString(), playTime: 0, scene: { id: '', name: '' },
        globals: { ...prefs }, scenes: {},
    };
    try { await store.write(doc); } catch { /* storage full or gone: kept in memory for this session */ }
}
