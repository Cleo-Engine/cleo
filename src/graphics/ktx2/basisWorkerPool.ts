// The Basis transcoder in workers, so transcoding a 2048² level (tens of milliseconds) never holds up a frame.
//
// The transcoder ships as an Emscripten script (basis/basis_transcoder.js, not an ES module) and its WebAssembly. Each
// worker is a CLASSIC worker made from a Blob: that script's text, then the worker body below. The wasm is fetched
// once here and handed to every worker, which compiles it from the bytes. three.js's KTX2Loader works the same way;
// it needs no bundler support, and a Blob worker loads under the player's origin with no extra file to serve.
//
// The host gives the URLs (Studio and the player import the two files with Vite's `?url`), so the engine itself
// never imports WebAssembly and a published application without compressed textures never fetches it.

import { basisTranscodeLevels, type Ktx2Transcoder, type TranscodeRequest, type TranscodedLevel } from './transcoder';

export interface BasisWorkerPoolOptions {
    /** basis_transcoder.js. */
    readonly jsUrl: string;
    /** basis_transcoder.wasm. */
    readonly wasmUrl: string;
    /** Workers to run; requests go to whichever has the fewest pending. 2 by default (1 where cores are scarce). */
    readonly workers?: number;
}

/** Runs inside each worker, after the transcoder script: `BASIS` and `basisTranscodeLevels` are its globals. */
function workerMain(): void {
    /* eslint-disable @typescript-eslint/no-explicit-any */
    const scope = self as any;
    let ready: Promise<any> | null = null;
    scope.onmessage = async (event: MessageEvent) => {
        const message = event.data;
        if (message.type === 'init') {
            ready = scope.BASIS({ wasmBinary: message.wasm }).then((m: any) => { m.initializeBasis(); return m; });
            ready!.catch((error: unknown) => scope.postMessage({ type: 'failed', message: String((error as Error)?.message ?? error) }));
            return;
        }
        try {
            const basis = await ready;
            const levels = scope.basisTranscodeLevels(basis, new Uint8Array(message.file), message.levels, message.target);
            scope.postMessage({ type: 'done', id: message.id, levels }, levels.map((l: { data: Uint8Array }) => l.data.buffer));
        } catch (error) {
            scope.postMessage({ type: 'error', id: message.id, message: String((error as Error)?.message ?? error) });
        }
    };
}

interface Pending {
    resolve(levels: TranscodedLevel[]): void;
    reject(error: Error): void;
}

interface PoolWorker {
    worker: Worker;
    pending: Map<number, Pending>;
}

/**
 * A transcoder that runs `workers` Basis workers. Starts fetching the transcoder at once; the first request waits
 * for it. Throws where there are no workers (call it only in a browser).
 */
export function createBasisWorkerPool(options: BasisWorkerPoolOptions): Ktx2Transcoder {
    if (typeof Worker === 'undefined') throw new Error('Web Workers are not available here');
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency ?? 2 : 2;
    const count = Math.max(1, options.workers ?? (cores > 2 ? 2 : 1));
    let nextId = 0;
    let disposed = false;
    let failure: Error | null = null;

    const assets = Promise.all([
        fetch(options.jsUrl).then(r => { if (!r.ok) throw new Error(`${options.jsUrl}: ${r.status}`); return r.text(); }),
        fetch(options.wasmUrl).then(r => { if (!r.ok) throw new Error(`${options.wasmUrl}: ${r.status}`); return r.arrayBuffer(); }),
    ]);

    const failAll = (error: Error) => {
        failure = error;
        for (const w of workers) for (const p of w.pending.values()) p.reject(error);
        for (const w of workers) w.pending.clear();
    };

    const workers: PoolWorker[] = [];
    const started = assets.then(([js, wasm]) => {
        if (disposed) return;
        const source = `${js}\n;self.basisTranscodeLevels = ${basisTranscodeLevels.toString()};\n(${workerMain.toString()})();`;
        const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
        try {
            for (let i = 0; i < count; i++) {
                const worker = new Worker(url, { name: `cleo-ktx2-transcode-${i}` });
                const entry: PoolWorker = { worker, pending: new Map() };
                worker.onmessage = (event: MessageEvent) => {
                    const message = event.data;
                    if (message.type === 'failed') { failAll(new Error(`The texture transcoder did not start: ${message.message}`)); return; }
                    const pending = entry.pending.get(message.id);
                    if (!pending) return;
                    entry.pending.delete(message.id);
                    if (message.type === 'done') pending.resolve(message.levels);
                    else pending.reject(new Error(message.message));
                };
                worker.onerror = event => failAll(new Error(`The texture transcoder failed: ${event.message}`));
                // Each worker compiles its own copy: a transferred buffer would leave the next worker none.
                worker.postMessage({ type: 'init', wasm: wasm.slice(0) });
                workers.push(entry);
            }
        } finally {
            URL.revokeObjectURL(url);
        }
    });
    started.catch(error => failAll(error instanceof Error ? error : new Error(String(error))));

    return {
        async transcode({ file, levels, target }: TranscodeRequest): Promise<TranscodedLevel[]> {
            await started.catch(() => undefined);
            if (failure) throw failure;
            if (disposed || !workers.length) throw new Error('The texture transcoder was stopped');
            const entry = workers.reduce((a, b) => (b.pending.size < a.pending.size ? b : a));
            const id = ++nextId;
            // A copy is transferred: the caller keeps its bytes (a streamer reads more levels into them later).
            const copy = file.slice();
            return new Promise<TranscodedLevel[]>((resolve, reject) => {
                entry.pending.set(id, { resolve, reject });
                entry.worker.postMessage({ type: 'transcode', id, file: copy.buffer, levels: [...levels], target }, [copy.buffer]);
            });
        },
        dispose(): void {
            if (disposed) return;
            disposed = true;
            const stopped = new Error('The texture transcoder was stopped');
            for (const w of workers) { for (const p of w.pending.values()) p.reject(stopped); w.worker.terminate(); }
            workers.length = 0;
        },
    };
}
