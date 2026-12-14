// @ts-check
// Environment hygiene for the processes the agent host starts.
//
// A Claude Code session marks the processes it launches: CLAUDECODE=1, its session id, a messaging socket
// back to itself, its pid. The agent host is often started by one of them (the stdio MCP server a session
// runs calls ensureHost), yet it outlives that session and serves others. Those markers must not leak into
// the host, and above all not into an agent it hosts, which would take itself for a child of a session
// that may be long gone. A Codex session marks what it runs the same way.

/** Variables a Claude Code session sets for its children. */
const SESSION_VAR = /^(CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|CLAUDE_CODE_.*|CLAUDE_AGENT_SDK.*)$/;

/**
 * `env` without the variables of the Claude Code session it came from, if any. An environment from a plain
 * shell (no CLAUDECODE) is returned as is, so a user's own CLAUDE_CODE_* settings survive.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
export function withoutClaudeSession(env) {
    const fromSession = Object.keys(env).some(k => k.toUpperCase() === 'CLAUDECODE');
    /** @type {Record<string, string>} */
    const out = {};
    for (const [k, v] of Object.entries(env)) {
        if (v === undefined) continue;
        if (fromSession && SESSION_VAR.test(k.toUpperCase())) continue;
        out[k] = v;
    }
    return out;
}

/**
 * Variables a Codex session sets for the commands it runs: the thread and tool call they belong to, and the
 * sandbox and network proxy it runs them in.
 */
const CODEX_SESSION_VAR = /^(CODEX_THREAD_ID|CODEX_SESSION_ID|CODEX_TOOL_CALL_ID|CODEX_SANDBOX.*|CODEX_NETWORK_PROXY.*)$/;

/**
 * `env` without the variables of an agent session it came from: a Claude Code session's (withoutClaudeSession) and
 * a Codex session's. An agent the host runs must not take itself for a child of a session that may be long gone,
 * nor run inside its sandbox. A user's own settings (CODEX_HOME, CLAUDE_CODE_USE_BEDROCK) survive.
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @returns {Record<string, string>}
 */
export function withoutAgentSession(env) {
    const out = withoutClaudeSession(env);
    if (!Object.keys(out).some(k => k.toUpperCase() === 'CODEX_THREAD_ID')) return out;
    for (const k of Object.keys(out)) if (CODEX_SESSION_VAR.test(k.toUpperCase())) delete out[k];
    return out;
}

/**
 * Is version `a` older than `b`? Dotted numbers; anything unparsable counts as 0.
 * @param {string | undefined} a @param {string | undefined} b
 */
export function olderThan(a, b) {
    const pa = String(a ?? '0').split('.').map(n => parseInt(n, 10) || 0);
    const pb = String(b ?? '0').split('.').map(n => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0) return d < 0;
    }
    return false;
}
