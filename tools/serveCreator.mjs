// Cleo Creator's dev server for `npm run desktop:dev`, beside Studio's: Studio proxies /creator/ to it
// (applications/studio/vite.config.ts), so the desktop window opens the Creator from its menu as the release does.
//
// desktop:dev runs its servers with `concurrently --kill-others`: one that exits takes the session down. A Creator
// server already running on the port (`npm run creator:serve` in another terminal, an older habit) would make a
// second one fail its strict port and close the desktop window with it. So when the port answers, that server is
// used and this one just stays up, quietly; otherwise it runs the Creator's own `npm run dev` and lives as long.
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const port = Number(process.env.CLEO_CREATOR_PORT ?? 8081);

/** Whether something already listens on the port (either loopback family). */
function answers(host) {
    return new Promise(resolve => {
        const socket = net.connect({ host, port });
        socket.setTimeout(500);
        socket.once('connect', () => { socket.destroy(); resolve(true); });
        socket.once('timeout', () => { socket.destroy(); resolve(false); });
        socket.once('error', () => resolve(false));
    });
}

if ((await answers('127.0.0.1')) || (await answers('::1'))) {
    console.log(`[creator] A Cleo Creator server already runs on port ${port}: using it.`);
    // Stay up, so --kill-others does not read this as the Creator stopping.
    setInterval(() => {}, 1 << 30);
} else {
    // The port Studio's proxy looks for (CLEO_CREATOR_PORT, else the Creator's own 8081).
    const command = process.env.CLEO_CREATOR_PORT ? `npm run dev -- --port ${port}` : 'npm run dev';
    const child = spawn(command, { cwd: path.join(root, 'applications', 'creator'), stdio: 'inherit', shell: true });
    const stop = () => { if (!child.killed) child.kill(); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    child.on('exit', code => process.exit(code ?? 0));
}
