/**
 * One JSON object per line on stdout/stderr, so `podman logs` and journald stay greppable.
 * Callers must never pass secrets, tokens or full payloads in `extra`.
 */
type Extra = Record<string, unknown>;

function write(level: 'info' | 'warn' | 'error', msg: string, extra?: Extra): void {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra });
  (level === 'info' ? process.stdout : process.stderr).write(`${line}\n`);
}

export const log = {
  info: (msg: string, extra?: Extra) => write('info', msg, extra),
  warn: (msg: string, extra?: Extra) => write('warn', msg, extra),
  error: (msg: string, extra?: Extra) => write('error', msg, extra),
};
