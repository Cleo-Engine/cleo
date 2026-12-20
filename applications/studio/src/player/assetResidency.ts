// Which of an application's assets are loaded, and for whom (a packed game.bin of version 3, features/publish/pack.ts).
// Each scene lists the textures, sounds and animation clips it needs (`deps`), and so does the boot set; a running
// application holds them for each owner that needs them (the boot set, a scene being played, a scene built ahead of
// time), loads what nobody had, and lets go of what nobody holds any more once a scene is left.
//
// Pure: what loading and letting go mean is the caller's (boot.tsx: TextureManager and AudioManager; gameContent.ts:
// the clips of the manifest), so this is unit-tested on its own.

export interface ResidencyHooks {
  /** Load `key`. Resolves once it is usable; a rejection leaves it unloaded (a later hold tries again). */
  load(key: string): Promise<void>;
  /** Let go of `key`, which nobody holds any more. */
  release(key: string): void;
}

export class Residency {
  private readonly _owners = new Map<string, Set<string>>();
  /** Each key's load, under way or done. */
  private readonly _loads = new Map<string, Promise<void>>();
  /** The keys whose load is done. */
  private readonly _loaded = new Set<string>();

  constructor(private readonly _hooks: ResidencyHooks) {}

  /**
   * Hold `keys` for `owner`, loading those no one holds yet (each once, however many ask at a time). Resolves once
   * every one of them is loaded or has failed: a failure is the caller's to report, through its `load`.
   */
  hold(owner: string, keys: Iterable<string>): Promise<void> {
    const waits: Promise<void>[] = [];
    for (const key of keys) {
      this._own(owner, key);
      waits.push(this._loadOnce(key));
    }
    return Promise.all(waits).then(() => {});
  }

  /**
   * Count `key` as held by `owner`, loaded by `loaded` rather than by the hooks: what was loaded another way (on
   * demand, when a script asked for it).
   */
  adopt(owner: string, key: string, loaded: Promise<void>): void {
    this._own(owner, key);
    if (!this._loads.has(key)) this._track(key, loaded);
  }

  /** Whether anyone holds `key`. */
  holds(key: string): boolean {
    return (this._owners.get(key)?.size ?? 0) > 0;
  }

  /** Who holds `key`. */
  ownersOf(key: string): ReadonlySet<string> {
    return this._owners.get(key) ?? new Set();
  }

  /** Every key `owner` holds. */
  heldBy(owner: string): string[] {
    const out: string[] = [];
    for (const [key, owners] of this._owners) if (owners.has(owner)) out.push(key);
    return out;
  }

  /**
   * Let `owner` go of everything it holds: what nobody else holds is released. Returns the keys let go. A load still
   * under way for one of them is released when it ends, unless someone holds the key again by then.
   */
  drop(owner: string): string[] {
    const released: string[] = [];
    for (const [key, owners] of [...this._owners]) {
      if (!owners.delete(owner) || owners.size) continue;
      this._owners.delete(key);
      released.push(key);
      if (this._loaded.has(key)) this._release(key);
    }
    return released;
  }

  /** Move everything `from` holds to `to` (a scene built ahead of time, entered): nothing is loaded or let go. */
  transfer(from: string, to: string): void {
    if (from === to) return;
    for (const owners of this._owners.values()) if (owners.delete(from)) owners.add(to);
  }

  private _own(owner: string, key: string): void {
    let owners = this._owners.get(key);
    if (!owners) this._owners.set(key, owners = new Set());
    owners.add(owner);
  }

  private _loadOnce(key: string): Promise<void> {
    return this._loads.get(key) ?? this._track(key, this._hooks.load(key));
  }

  private _track(key: string, loading: Promise<void>): Promise<void> {
    const tracked = loading.then(() => {
      if (this._loads.get(key) !== tracked) return;
      this._loaded.add(key);
      // Let go of while it loaded: released now.
      if (!this.holds(key)) this._release(key);
    }, () => {
      // Not loaded: the next hold asks again.
      if (this._loads.get(key) === tracked) this._loads.delete(key);
    });
    this._loads.set(key, tracked);
    return tracked;
  }

  private _release(key: string): void {
    this._loaded.delete(key);
    this._loads.delete(key);
    this._hooks.release(key);
  }
}
