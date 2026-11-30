import { engineEventBus } from "./eventBus";
import type { ScriptSourceLocation } from "./scripting/scriptUrls";

/** Console methods the Studio console can render (console-feed's method names). */
export type LogMethod = 'log' | 'info' | 'warn' | 'error' | 'debug';

export interface LogOptions {
  /**
   * Log in place instead of appending a new row.
   * `true`  — overwrite the previous entry, but only while it is still the newest one from this scope.
   * string  — name the row, so it can be updated later even if other logs arrived in between.
   */
  flush?: boolean | string;
  /** The user-script line this entry is about (a script error, a logpoint): the Console links to it. */
  source?: ScriptSourceLocation;
}

export interface LogEntry {
  /** Fresh on every emit, including flushes — consumers key rows by it. */
  id: string;
  method: LogMethod;
  /** Raw arguments — objects stay inspectable in the Studio console. */
  data: any[];
  scope: string;
  /** Epoch ms; formatted by the consumer. */
  timestamp: number;
  flushKey?: string;
  /** See {@link LogOptions.source}. */
  source?: ScriptSourceLocation;
}

/** Oldest entries are dropped past this; logs are never persisted. */
const MAX_LOGS = 500;

export class Logger {
  private static _instance: Logger | null = null;
  private _logs: LogEntry[] = [];
  private _nextId = 0;
  private _enabled = true;

  private constructor() {}

  public static get Instance(): Logger {
    if (!Logger._instance) Logger._instance = new Logger();
    return Logger._instance;
  }

  public static get logs(): readonly LogEntry[] {
    return Logger.Instance._logs;
  }

  /** Whether logging is active. When false, every emit is a no-op (see {@link setEnabled}). */
  public static get enabled(): boolean {
    return Logger.Instance._enabled;
  }

  /**
   * Master on/off switch. When off, {@link print} — and therefore every log/info/warn/error/debug call
   * — is a complete no-op: no native-console mirror, no ring-buffer entry, no event emitted.
   */
  public static setEnabled(on: boolean) {
    Logger.Instance._enabled = on;
  }

  /** Varargs entry point — used by the script sandboxes so console args reach the panel unflattened. */
  public static print(method: LogMethod, data: any[], scope: string = 'Runtime', options?: LogOptions) {
    const self = Logger.Instance;
    if (!self._enabled) return;
    const logs = self._logs;
    const flush = options?.flush;
    const source = options?.source;

    // Flush lines are redrawn repeatedly, so they never mirror to the native console. A source is
    // appended as `url:line`, which devtools turns into a link to the script.
    if (flush === undefined || flush === false) {
      const args = source ? [...data, `(${source.url}:${source.line})`] : data;
      console[method === 'debug' ? 'log' : method](`[${scope}]`, ...args);
    }

    const timestamp = Date.now();

    if (flush) {
      const flushKey = flush === true ? `\u0000last:${scope}` : flush;
      // Anonymous flushes only overwrite while they are still the newest row; named ones are found anywhere.
      const index = flush === true
        ? (logs.length && logs[logs.length - 1].flushKey === flushKey ? logs.length - 1 : -1)
        : lastIndexOfKey(logs, flushKey);

      if (index !== -1) {
        // Keeps its slot but takes a fresh id: consumers key rows by id, so this forces a repaint.
        const updated: LogEntry = { ...logs[index], id: `${self._nextId++}`, method, data, timestamp };
        if (source) updated.source = source; else delete updated.source;
        logs[index] = updated;
        engineEventBus.emit('LOG_UPDATE', updated);
        return;
      }

      const entry: LogEntry = { id: `${self._nextId++}`, method, data, scope, timestamp, flushKey, ...(source ? { source } : {}) };
      push(logs, entry);
      engineEventBus.emit('LOG', entry);
      return;
    }

    const entry: LogEntry = { id: `${self._nextId++}`, method, data, scope, timestamp, ...(source ? { source } : {}) };
    push(logs, entry);
    engineEventBus.emit('LOG', entry);
  }

  public static log(message: any, scope: string = 'Runtime', options?: LogOptions) {
    Logger.print('log', [message], scope, options);
  }

  public static info(message: any, scope: string = 'Runtime', options?: LogOptions) {
    Logger.print('info', [message], scope, options);
  }

  public static warn(message: any, scope: string = 'Runtime', options?: LogOptions) {
    Logger.print('warn', [message], scope, options);
  }

  public static error(message: any, scope: string = 'Runtime', options?: LogOptions) {
    Logger.print('error', [message], scope, options);
  }

  public static debug(message: any, scope: string = 'Runtime', options?: LogOptions) {
    Logger.print('debug', [message], scope, options);
  }

  public static clear() {
    Logger.Instance._logs = [];
    engineEventBus.emit('LOG_CLEAR');
  }
}

function push(logs: LogEntry[], entry: LogEntry) {
  logs.push(entry);
  if (logs.length > MAX_LOGS) logs.splice(0, logs.length - MAX_LOGS);
}

function lastIndexOfKey(logs: LogEntry[], flushKey: string): number {
  for (let i = logs.length - 1; i >= 0; i--) if (logs[i].flushKey === flushKey) return i;
  return -1;
}
