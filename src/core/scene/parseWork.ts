// Work a node's parse can leave for later in the same scene load: filling a large landscape's chunks, say. Scene.parse
// runs it once the tree is built, all at once; Scene.parseSliced a few milliseconds a frame, so a scene built while
// another plays (Game.preloadScene) never holds a frame up for long. Outside a scene's parse (an edit in Studio, a
// node a script instantiates) it runs at once, exactly where it was asked for.
//
// A job may only touch what its own node owns, and nothing may read that before the parse is over: a job left for
// later must not be something the rest of the parse depends on.

/** One deferred piece of a parse. */
export type ParseJob = () => void;

/** Where jobs go while a scene's parse is building nodes; null outside one. */
let collector: ParseJob[] | null = null;

/** Run `job` once the scene being parsed is built; at once when no scene's parse is under way. */
export function deferParseWork(job: ParseJob): void {
    if (collector) collector.push(job);
    else job();
}

/**
 * Run `build` (part of a scene's parse) with the jobs it defers collected into `into` instead of run. Set and
 * restored around a synchronous call only, so a parse paused between frames never catches another's jobs.
 */
export function collectParseWork<T>(into: ParseJob[], build: () => T): T {
    const previous = collector;
    collector = into;
    try { return build(); }
    finally { collector = previous; }
}

/** The next animation frame (at once where there are none: tests, a headless host). */
export function nextParseFrame(): Promise<void> {
    if (typeof requestAnimationFrame === 'undefined') return Promise.resolve();
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
}
