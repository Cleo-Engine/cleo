// @ts-check
// The agent host's line to the Cleo Companion (applications/companion), when the companion runs it as an Electron
// utility process: `process.parentPort`. The companion's main process owns everything the host cannot do itself --
// asking the user whether a web editor may connect (a native dialog), remembering the answers, the tray -- and the
// host owns the editor link. Messages (structured-clone objects):
//
//   host -> companion   {type:'ready', port, version}
//                       {type:'approve', id, origin, client:{app, version, project}, want, ask:'connect'|'terminal'}
//                       {type:'approve-cancel', id}          (the editor gave up waiting: drop the dialog)
//                       {type:'status', editor:{origin, project, via, terminal}|null, peers, terminal:{...}}
//                       {type:'fatal', code:'port-in-use'|'host-running', message, pid?}
//   companion -> host   {type:'answer', id, allow:true|false|null, terminal?}
//                       {type:'grant', origin, grant:{terminal}|null}   (changed in the tray: the live link follows)
//                       {type:'shutdown'}

/**
 * @typedef {{ postMessage: (msg: any) => void, on: (event: 'message', cb: (e: any) => void) => void }} ParentPort
 * @typedef {{
 *   authorize: import('./bridge.mjs').Authorize,
 *   post: (msg: any) => void,
 *   onGrant: (cb: (origin: string, grant: { terminal: boolean } | null) => void) => void,
 *   onShutdown: (cb: () => void) => void,
 * }} CompanionLink
 */

/**
 * The link over `port` (Electron's `process.parentPort`), or null when the host does not run in the companion.
 * @param {ParentPort | undefined | null} port
 * @returns {CompanionLink | null}
 */
export function companionLink(port) {
    if (!port || typeof port.postMessage !== 'function') return null;
    let nextId = 1;
    /** @type {Map<number, (answer: import('./bridge.mjs').Answer) => void>} */
    const waiting = new Map();
    /** @type {((origin: string, grant: { terminal: boolean } | null) => void)[]} */
    const grantListeners = [];
    /** @type {(() => void)[]} */
    const shutdownListeners = [];
    const post = (/** @type {any} */ msg) => { try { port.postMessage(msg); } catch { /* the companion is going */ } };

    port.on('message', e => {
        const msg = e?.data ?? e;
        if (msg?.type === 'answer' && typeof msg.id === 'number') {
            const resolve = waiting.get(msg.id);
            if (!resolve) return;
            waiting.delete(msg.id);
            resolve({ allow: msg.allow === true ? true : msg.allow === false ? false : null, terminal: !!msg.terminal });
        } else if (msg?.type === 'grant' && typeof msg.origin === 'string') {
            const grant = msg.grant ? { terminal: !!msg.grant.terminal } : null;
            for (const cb of grantListeners) cb(msg.origin, grant);
        } else if (msg?.type === 'shutdown') {
            for (const cb of shutdownListeners) cb();
        }
    });

    return {
        post,
        authorize({ origin, client, want, ask, signal }) {
            const id = nextId++;
            return new Promise(resolve => {
                waiting.set(id, resolve);
                signal.addEventListener('abort', () => {
                    if (!waiting.delete(id)) return;
                    post({ type: 'approve-cancel', id });
                    resolve({ allow: null, reason: 'unanswered' });
                }, { once: true });
                // Only what the dialog shows: never the token, never the whole hello.
                const shown = { app: client?.app, version: client?.version, project: client?.project ?? null };
                post({ type: 'approve', id, origin, client: shown, want, ask });
            });
        },
        onGrant(cb) { grantListeners.push(cb); },
        onShutdown(cb) { shutdownListeners.push(cb); },
    };
}
