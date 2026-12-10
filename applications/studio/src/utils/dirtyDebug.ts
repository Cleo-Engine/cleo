import { Logger } from 'cleo';
import type { SceneChange } from 'cleo';

/**
 * Debug channel for unsaved-changes (dirty) tracking: logs what dirtied a tab, and verbosely which guard
 * rejected a mark, so a false positive can be pinned to a change kind, node or code path.
 * Output goes to Studio Console panel under the `Dirty` scope, which has its own filter checkbox.
 *
 * Off on every start. Turn it on for this session from devtools, no rebuild needed:
 *   cleoDirtyDebug.on()
 *   cleoDirtyDebug.verbose(true)  // also report rejected marks
 *   cleoDirtyDebug.off()
 *   cleoDirtyDebug.status()
 *
 * Never remembered: it used to be kept in localStorage, so a session that turned it on to chase one bug left every
 * later Studio filling its Console with Dirty rows. The keys it kept are removed on load.
 */

for (const key of ['cleo_debug_dirty', 'cleo_debug_dirty_verbose']) {
  try { localStorage.removeItem(key); } catch { /* no storage */ }
}

// Module state: logDirtySkip runs on EVERY change event, which during a camera orbit is every frame.
let enabled = false;
let verbose = false;

/** Running totals per rejection key, so a repeated skip updates one row instead of appending. */
const skipCounts = new Map<string, number>();

/** Human-readable cause from the payload the dirty bridge already receives. */
export function describeChange(e?: SceneChange): string {
  if (!e) return 'direct';
  const node = e.node ? ` on "${e.node.name}" #${e.node.id.slice(0, 6)}` : '';
  const prop = e.prop ? ` prop=${e.prop}` : '';
  return `${e.kind}${node}${prop}`;
}

/** A tab just went clean -> dirty. `reason` is the change description or a call-site label. */
export function logDirtyMark(tabLabel: string, reason: string): void {
  if (!enabled) return;
  Logger.info(`dirty  ${tabLabel}  <- ${reason}${verbose ? `  @ ${callSite()}` : ''}`, 'Dirty');
}

/**
 * Where a mark came from, for verbose mode: the nearest few frames outside this module and the marking itself, so a
 * "direct" or payload-less reason still names its caller.
 */
function callSite(): string {
  const lines = (new Error().stack ?? '').split('\n').slice(1).map(l => l.trim());
  const ours = /dirtyDebug|logDirtyMark|markTabDirty|EventEmitter|eventemitter|\bemit\b/;
  return lines.filter(l => !ours.test(l)).slice(0, 4)
    .map(l => l.replace(/^at\s+/, '').replace(/\(?(https?|app):\/\/[^/]+\//, '(').replace(/\?[^:)]*/, ''))
    .join(' < ') || 'unknown';
}

/** A tab was saved or reset. Logged so the panel reads as a timeline. */
export function logDirtyClear(tabLabel: string): void {
  if (!enabled) return;
  Logger.info(`clean  ${tabLabel}`, 'Dirty');
}

/**
 * A mark was rejected by one of the guards. Verbose-only, and the hot path — it takes the raw
 * {@link SceneChange} rather than a formatted string so nothing is built when verbose is off.
 * Logger's named flush rewrites one self-updating row rather than appending thousands.
 */
export function logDirtySkip(reason: string, e?: SceneChange): void {
  if (!enabled || !verbose) return;
  const key = e?.node ? `${reason}:${e.node.name}` : reason;
  const n = (skipCounts.get(key) ?? 0) + 1;
  skipCounts.set(key, n);
  const what = e?.node ? ` "${e.node.name}"` : '';
  const kind = e?.kind ? ` (${e.kind})` : '';
  Logger.info(`skip   ${reason}${what}${kind} x${n}`, 'Dirty', { flush: `dirty-skip:${key}` });
}

export const dirtyDebug = {
  on() { enabled = true; Logger.info('dirty logging ON', 'Dirty'); },
  // Logged before disabling, so the confirmation itself still reaches the panel.
  off() { Logger.info('dirty logging OFF', 'Dirty'); enabled = false; },
  verbose(on: boolean = true) {
    verbose = on;
    skipCounts.clear();
    Logger.info(`dirty verbose ${on ? 'ON' : 'OFF'}`, 'Dirty');
  },
  status() { return { enabled, verbose }; },
  /** Forget the per-reason skip tallies (starts the x-counts over). */
  reset() { skipCounts.clear(); },
};

// Reachable from the browser console without a rebuild.
if (typeof window !== 'undefined') (window as any).cleoDirtyDebug = dirtyDebug;
